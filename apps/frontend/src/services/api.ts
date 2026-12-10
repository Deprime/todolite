/**
 * Клиент REST API (префикс /api/v1). Сессия — HttpOnly cookie, поэтому запросы идут с
 * `credentials: 'same-origin'`; ничего секретного на фронтенде нет.
 */
// Корень shared реэкспортирует zod-схемы. Значения берутся только из подпути `constants`, а типы —
// безусловным `import type`: импорт с одними лишь `type`-спецификаторами сборщик сохраняет как
// настоящий и тянет схемы в бандл.
import { API_PREFIX } from '@todolite/shared/constants';
import type {
  AcceptInvitationResponse,
  ApiErrorBody,
  AuthResponse,
  CreateProjectInput,
  DevAuthInfoResponse,
  InvitationPreviewResponse,
  InvitationsResponse,
  ItemMutationResponse,
  ListsResponse,
  Locale,
  MembersResponse,
  PrepareShareResponse,
  ProjectResponse,
  ProjectsResponse,
  SetTodoItemStatusInput,
  SharesResponse,
  SharedListResponse,
  TeamInvitationDto,
  TeamResponse,
  TeamsResponse,
  TodoListDetailDto,
  TodoListDto,
  UpdateProjectInput,
  UpdateTodoItemInput,
  UpdateTodoListInput,
  UserResponse,
  ValidationErrorDetail,
  VersionResponse,
} from '@todolite/shared';

import { m } from '../paraglide/messages.js';

/** Ошибка API в едином формате бэкенда; status 0 — сеть недоступна. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ValidationErrorDetail[] | undefined;
  /** Текущее состояние списка — только при 409 VERSION_CONFLICT. */
  readonly current: TodoListDetailDto | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: ValidationErrorDetail[],
    current?: TodoListDetailDto,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.current = current;
  }

  get unauthorized(): boolean {
    return this.status === 401;
  }
}

/** Вызывается при ответе 401, чтобы приложение обновило сессию. */
let unauthorizedHandler: (() => void) | null = null;
let lastHandledAt = 0;

export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

/** Серия ответов 401 от параллельных запросов запускает восстановление сессии один раз. */
function reportUnauthorized(): void {
  const now = Date.now();
  if (!unauthorizedHandler || now - lastHandledAt < 2_000) return;
  lastHandledAt = now;
  unauthorizedHandler();
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_PREFIX}${path}`, {
      method,
      credentials: 'same-origin',
      headers:
        body === undefined
          ? { accept: 'application/json' }
          : { accept: 'application/json', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', m.errors_network());
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const parsed = (data ?? {}) as Partial<ApiErrorBody>;
    const error = parsed.error;
    if (response.status === 401) reportUnauthorized();
    throw new ApiError(
      response.status,
      error?.code ?? 'HTTP_ERROR',
      error?.message ?? m.errors_unknown(),
      error?.details,
      parsed.current,
    );
  }
  return data as T;
}

const post = <T>(path: string, body?: unknown) => request<T>('POST', path, body);
const get = <T>(path: string) => request<T>('GET', path);
const patch = <T>(path: string, body: unknown) => request<T>('PATCH', path, body);
const put = <T>(path: string, body: unknown) => request<T>('PUT', path, body);
const del = <T>(path: string, query = '') => request<T>('DELETE', `${path}${query}`);

const versionQuery = (version: number) => `?version=${encodeURIComponent(String(version))}`;

export const api = {
  auth: {
    telegram: (initData: string) => post<AuthResponse>('/auth/telegram', { initData }),
    me: () => get<AuthResponse>('/auth/me'),
    devInfo: () => get<DevAuthInfoResponse>('/auth/dev'),
    dev: (telegramId: number) => post<AuthResponse>('/auth/dev', { telegramId }),
    logout: () => post<void>('/auth/logout'),
  },

  teams: {
    list: () => get<TeamsResponse>('/teams'),
    get: (id: string) => get<TeamResponse>(`/teams/${id}`),
    create: (name: string) => post<TeamResponse>('/teams', { name }),
    rename: (id: string, name: string) => patch<TeamResponse>(`/teams/${id}`, { name }),
    remove: (id: string) => del<void>(`/teams/${id}`),
    members: (id: string) => get<MembersResponse>(`/teams/${id}/members`),
    removeMember: (id: string, userId: string) => del<void>(`/teams/${id}/members/${userId}`),
    leave: (id: string) => post<void>(`/teams/${id}/leave`),
    invitations: (id: string) => get<InvitationsResponse>(`/teams/${id}/invitations`),
    createInvitation: (id: string) =>
      post<{ invitation: TeamInvitationDto }>(`/teams/${id}/invitations`),
    projects: (id: string) => get<ProjectsResponse>(`/teams/${id}/projects`),
    createProject: (id: string, input: CreateProjectInput) =>
      post<ProjectResponse>(`/teams/${id}/projects`, input),
  },

  invitations: {
    revoke: (id: string) => del<void>(`/invitations/${id}`),
    preview: (token: string) => get<InvitationPreviewResponse>(`/invitations/${token}/preview`),
    accept: (token: string) => post<AcceptInvitationResponse>(`/invitations/${token}/accept`),
  },

  projects: {
    get: (id: string) => get<ProjectResponse>(`/projects/${id}`),
    update: (id: string, input: UpdateProjectInput) =>
      patch<ProjectResponse>(`/projects/${id}`, input),
    remove: (id: string) => del<void>(`/projects/${id}`),
    lists: (id: string) => get<ListsResponse>(`/projects/${id}/lists`),
    createList: (id: string, title: string) =>
      post<{ list: TodoListDto }>(`/projects/${id}/lists`, { title }),
  },

  lists: {
    detail: (id: string) => get<TodoListDetailDto>(`/lists/${id}`),
    rename: (id: string, input: UpdateTodoListInput) =>
      patch<TodoListDetailDto>(`/lists/${id}`, input),
    remove: (id: string, version: number) =>
      del<VersionResponse>(`/lists/${id}`, versionQuery(version)),
    addItem: (id: string, input: { title: string; version: number }) =>
      post<ItemMutationResponse>(`/lists/${id}/items`, input),
    reorder: (id: string, input: { itemIds: string[]; version: number }) =>
      put<VersionResponse>(`/lists/${id}/items/reorder`, input),
    prepareShare: (id: string) => post<PrepareShareResponse>(`/lists/${id}/share`),
    shares: (id: string) => get<SharesResponse>(`/lists/${id}/shares`),
  },

  items: {
    update: (id: string, input: UpdateTodoItemInput) =>
      patch<ItemMutationResponse>(`/items/${id}`, input),
    setStatus: (id: string, input: SetTodoItemStatusInput) =>
      patch<ItemMutationResponse>(`/items/${id}/status`, input),
    remove: (id: string, version: number) =>
      del<VersionResponse>(`/items/${id}`, versionQuery(version)),
  },

  shares: {
    revoke: (id: string) => del<void>(`/shares/${id}`),
  },

  users: {
    updateLocale: (locale: Locale) => patch<UserResponse>('/users/me', { locale }),
  },

  shared: {
    list: (token: string) => get<SharedListResponse>(`/shared/lists/${token}`),
  },
} as const;
