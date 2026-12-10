// Runs the backend (with auto-reload) and the Vite dev server together:
//   bun dev → backend :3000 + frontend :5173 (proxies /api to the backend)
// Open http://localhost:5173 — the app works outside Telegram in DEV_AUTH_ENABLED mode.
interface Command {
  name: string;
  cmd: string[];
  cwd: string;
}

const root = import.meta.dir + '/..';

const commands: Command[] = [
  { name: 'backend', cmd: ['bun', '--watch', 'apps/backend/src/index.ts'], cwd: root },
  { name: 'frontend', cmd: ['bun', 'run', 'dev'], cwd: `${root}/apps/frontend` },
];

const tag = (name: string) => new TextEncoder().encode(`[${name}] `);

async function pump(stream: ReadableStream<Uint8Array>, label: Uint8Array, toStderr: boolean) {
  const reader = stream.getReader();
  const out = toStderr ? Bun.stderr : Bun.stdout;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // Each chunk is prefixed with the process name so the two logs stay distinguishable.
    const lines = new TextDecoder().decode(value).split('\n');
    for (const line of lines) {
      if (line.length === 0) continue;
      await Bun.write(out, label);
      await Bun.write(out, new TextEncoder().encode(line + '\n'));
    }
  }
}

const procs = commands.map(({ cmd, cwd }) =>
  Bun.spawn({ cmd, cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' }),
);

const readers = procs.flatMap((proc, i) => [
  pump(proc.stdout, tag(commands[i]!.name), false),
  pump(proc.stderr, tag(commands[i]!.name), true),
]);

let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  for (const proc of procs) proc.kill();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await Promise.race(procs.map((proc) => proc.exited));
shutdown();
await Promise.allSettled(readers);
