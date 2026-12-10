import type { ApiErrorCode } from '../enums/api-error-code.js';
import type {
  InvitationPreviewDto,
  ProjectDto,
  ProjectWithStatsDto,
  ShareDto,
  SharedListDto,
  TeamDto,
  TeamInvitationDto,
  TeamMemberDto,
  TodoItemDto,
  TodoListDetailDto,
  TodoListWithStatsDto,
  UserDto,
} from './entities.js';

/** Unified error format of every API response with a non-2xx status. */
export interface ValidationErrorDetail {
  /** Dot-separated path to the invalid field, e.g. `title` or `0`. */
  path: string;
  message: string;
}

export interface ApiErrorDto {
  code: ApiErrorCode | string;
  message: string;
  details?: ValidationErrorDetail[];
}

export interface ApiErrorBody {
  error: ApiErrorDto;
  /**
   * Present on 409 VERSION_CONFLICT: the current server state of the list, so the client can
   * re-apply or drop its local change without a second request.
   */
  current?: TodoListDetailDto;
}

export interface AuthResponse {
  user: UserDto;
}

export interface UserResponse {
  user: UserDto;
}

export interface TeamsResponse {
  teams: TeamDto[];
}

export interface TeamResponse {
  team: TeamDto;
}

export interface MembersResponse {
  members: TeamMemberDto[];
}

export interface InvitationsResponse {
  invitations: TeamInvitationDto[];
}

export type InvitationPreviewResponse = InvitationPreviewDto;

export interface AcceptInvitationResponse {
  teamId: string;
  /** False when the user was already a member (idempotent accept). */
  joined: boolean;
}

export interface ProjectsResponse {
  projects: ProjectWithStatsDto[];
}

export interface ProjectResponse {
  project: ProjectDto;
}

export interface ListsResponse {
  lists: TodoListWithStatsDto[];
}

export type TodoListDetailResponse = TodoListDetailDto;

export interface ItemMutationResponse {
  item: TodoItemDto;
  /** New version of the list. */
  version: number;
}

export interface VersionResponse {
  version: number;
}

export interface PrepareShareResponse {
  share: ShareDto;
  /** Identifier of the result the publication will be registered by. */
  resultId: string;
  /** Prepared inline message id for Telegram.WebApp.shareMessage, or null when unavailable. */
  preparedMessageId: string | null;
  preparedMessageExpiresAt: string | null;
  /** Query for Telegram.WebApp.switchInlineQuery — fallback publishing flow. */
  fallbackQuery: string;
}

export interface SharesResponse {
  shares: ShareDto[];
}

export type SharedListResponse = SharedListDto;

export interface DevUserDto {
  telegramId: number;
  firstName: string;
  lastName: string | null;
  username: string | null;
  /** Language of the Telegram client the test user imitates; a real one brings it in initData. */
  languageCode: string;
}

export interface DevAuthInfoResponse {
  enabled: boolean;
  users: DevUserDto[];
}

export interface HealthResponse {
  status: 'ok' | 'error';
  database: 'ok' | 'error';
  /** True when the Bot API client exists: the bot is configured and not switched off. */
  telegram: boolean;
  /** True when the sync worker is running. */
  syncWorker: boolean;
}
