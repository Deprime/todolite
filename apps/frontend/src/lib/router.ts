/**
 * Маршруты приложения на History API. Хеш не используется: Telegram занимает его параметрами
 * вида `#tgWebAppData=…`.
 *
 * Чистые функции без доступа к браузеру — их проверяют тесты.
 */
export type RouteName =
  | 'home'
  | 'project'
  | 'list'
  | 'team-settings'
  | 'settings'
  | 'invite'
  | 'shared'
  | 'login'
  | 'not-found';

export interface Route {
  name: RouteName;
  params: Record<string, string>;
}

/** Order matters: a more specific path is listed before its prefix. */
const TABLE: ReadonlyArray<readonly [RouteName, string]> = [
  ['team-settings', '/teams/:teamId/settings'],
  ['home', '/teams/:teamId'],
  ['project', '/projects/:projectId'],
  ['list', '/lists/:listId'],
  ['invite', '/invite/:token'],
  ['shared', '/shared/:token'],
  ['settings', '/settings'],
  ['login', '/login'],
  ['home', '/'],
];

interface CompiledRoute {
  name: RouteName;
  pattern: RegExp;
  keys: string[];
}

const COMPILED: CompiledRoute[] = TABLE.map(([name, template]) => {
  const keys: string[] = [];
  const source = template
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return segment;
      keys.push(segment.slice(1));
      return '([^/]+)'; // a parameter never contains a slash
    })
    .join('/');
  return { name, keys, pattern: new RegExp(`^${source}$`) };
});

/** `:param` → a value from `params`. */
export function buildPath(template: string, params: Record<string, string> = {}): string {
  return template
    .split('/')
    .map((segment) =>
      segment.startsWith(':') ? encodeURIComponent(params[segment.slice(1)] ?? '') : segment,
    )
    .join('/');
}

/** Resolves a URL path (query and hash ignored, trailing slashes removed) to a route. */
export function matchRoute(path: string): Route {
  const clean = path.split(/[?#]/, 1)[0]!.replace(/\/+$/, '') || '/';
  for (const route of COMPILED) {
    const match = route.pattern.exec(clean);
    if (!match) continue;
    const params: Record<string, string> = {};
    route.keys.forEach((key, index) => {
      params[key] = decodeURIComponent(match[index + 1]!);
    });
    return { name: route.name, params };
  }
  return { name: 'not-found', params: {} };
}

export const paths = {
  home: (teamId: string) => buildPath('/teams/:teamId', { teamId }),
  project: (projectId: string) => buildPath('/projects/:projectId', { projectId }),
  list: (listId: string) => buildPath('/lists/:listId', { listId }),
  teamSettings: (teamId: string) => buildPath('/teams/:teamId/settings', { teamId }),
  settings: '/settings',
  invite: (token: string) => buildPath('/invite/:token', { token }),
  shared: (token: string) => buildPath('/shared/:token', { token }),
  login: '/login',
  root: '/',
} as const;
