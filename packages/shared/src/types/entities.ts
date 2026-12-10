import type { ProjectColor, ProjectIcon } from '../constants/projects.js';
import type { Locale } from '../enums/locale.js';
import type { TeamRole } from '../enums/team-role.js';
import type { TodoStatus } from '../enums/todo-status.js';
import type { Progress } from '../utils/progress.js';

/** All timestamps are ISO-8601 strings in UTC. All ids are UUIDs. */

export interface UserDto {
  id: string;
  telegramId: number;
  username: string | null;
  firstName: string;
  lastName: string | null;
  photoUrl: string | null;
  /** Language of the Telegram client, taken from initData. */
  languageCode: string | null;
  /** Interface language chosen in the settings; null — not chosen, the device language is used. */
  locale: Locale | null;
  createdAt: string;
}

export interface TeamDto {
  id: string;
  name: string;
  ownerId: string;
  /** Role of the requesting user in this team. */
  role: TeamRole;
  /** True for the personal team that is created automatically on first login. */
  isPersonal: boolean;
  memberCount: number;
  createdAt: string;
}

export interface TeamMemberDto {
  userId: string;
  role: TeamRole;
  joinedAt: string;
  user: UserDto;
}

export interface TeamInvitationDto {
  id: string;
  teamId: string;
  /** https://t.me/<bot>/<app>?startapp=invite_<token> */
  url: string;
  expiresAt: string;
  createdAt: string;
}

export interface InvitationPreviewDto {
  teamId: string;
  teamName: string;
  inviterName: string;
  /** True when the current user is already a member — accepting is a no-op then. */
  alreadyMember: boolean;
  expiresAt: string;
}

export interface ProjectDto {
  id: string;
  teamId: string;
  name: string;
  description: string | null;
  color: ProjectColor;
  icon: ProjectIcon | null;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectStatsDto {
  listsCount: number;
  progress: Progress;
}

export interface ProjectWithStatsDto extends ProjectDto {
  stats: ProjectStatsDto;
}

export interface TodoListDto {
  id: string;
  projectId: string;
  title: string;
  position: number;
  /** Incremented on every content change; used for optimistic concurrency. */
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface TodoListWithStatsDto extends TodoListDto {
  progress: Progress;
}

export interface TodoItemDto {
  id: string;
  todoListId: string;
  title: string;
  status: TodoStatus;
  position: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

/** Full state of a todo list as seen by a team member. */
export interface TodoListDetailDto {
  list: TodoListDto;
  /** Sorted by position. */
  items: TodoItemDto[];
  project: { id: string; title: string; color: ProjectColor; icon: ProjectIcon | null };
  team: { id: string; name: string };
  role: TeamRole;
  /** True if the list has an active public link. */
  isShared: boolean;
}

/** Active public link to a todo list. */
export interface ShareDto {
  id: string;
  todoListId: string;
  /** https://t.me/<bot>/<app>?startapp=list_<token> */
  url: string;
  createdAt: string;
  publicationsCount: number;
}

export type SharedListMode = 'active' | 'revoked' | 'deleted';

/** Read-only view of a published todo list, available to anyone holding the link. */
export interface SharedListDto {
  mode: SharedListMode;
  list: { title: string; projectTitle: string } | null;
  items: Array<{ title: string; status: TodoStatus }>;
  progress: Progress;
  /** Set when the viewer is a member of the owning team: the frontend redirects to the full list. */
  memberListId: string | null;
}
