// Audit: finds Drizzle query-builder statements that are built but never executed
// (e.g. `db.update(t).set(...).where(...)` without a terminal `.run()` / `.get()` / `.all()`).
// Such a statement compiles and type-checks, but silently does nothing.
//
//   bun run db:audit
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import ts from 'typescript';

const root = resolve(import.meta.dir, '..');
const TERMINAL = new Set(['run', 'get', 'all', 'values']);
const BUILDERS = new Set(['insert', 'update', 'delete', 'select']);

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : /\.ts$/.test(name) ? [full] : [];
  });
}

/** Leftmost meaningful node of a call chain: `ctx.db` or a bare `db`. */
function rootOf(node: ts.Expression): ts.Expression {
  let current: ts.Expression = node;
  for (;;) {
    if (ts.isPropertyAccessExpression(current) && current.name.text === 'db') return current;
    if (ts.isIdentifier(current)) return current;
    const inner = (current as { expression?: ts.Expression }).expression;
    if (inner === undefined) return current;
    current = inner;
  }
}

function callsIn(node: ts.Expression, names: Set<string>): string[] {
  const found: string[] = [];
  let current: ts.Expression = node;
  for (;;) {
    if (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression) &&
      names.has(current.expression.name.text)
    ) {
      found.push(current.expression.name.text);
    }
    const inner = (current as { expression?: ts.Expression }).expression;
    if (inner === undefined) return found;
    current = inner;
  }
}

let statements = 0;
let problems = 0;

const sourceRoot = join(root, 'apps', 'backend', 'src');
for (const file of listFiles(sourceRoot)) {
  if (file.includes(join('src', 'test'))) continue;
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );

  const visit = (node: ts.Node): void => {
    if (ts.isExpressionStatement(node)) {
      const expr = node.expression;
      const rootExpr = rootOf(expr);
      const isDbRoot =
        (ts.isIdentifier(rootExpr) && rootExpr.text === 'db') ||
        (ts.isPropertyAccessExpression(rootExpr) && rootExpr.name.text === 'db');

      if (isDbRoot && callsIn(expr, BUILDERS).length > 0) {
        statements += 1;
        const outerName =
          ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)
            ? expr.expression.name.text
            : `<${ts.SyntaxKind[expr.kind]}>`;
        if (!TERMINAL.has(outerName)) {
          problems += 1;
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          console.log(`${file}:${line}: statement ends in .${outerName}() — never executed`);
          console.log(`    ${node.getText(source).replace(/\s+/g, ' ').slice(0, 150)}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

console.log(`checked ${statements} db statements, ${problems} not executed`);
process.exit(problems > 0 ? 1 : 0);
