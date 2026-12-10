import { Hono } from 'hono';

import {
  createProjectSchema,
  createTeamSchema,
  memberIdParamSchema,
  teamIdParamSchema,
  updateTeamSchema,
} from '@todolite/shared';
import type {
  InvitationsResponse,
  MembersResponse,
  ProjectResponse,
  ProjectsResponse,
  TeamInvitationDto,
  TeamResponse,
  TeamsResponse,
} from '@todolite/shared';

import type { AppEnv } from '../../app/context.js';
import { createInvitation, listInvitations } from '../invitations/invitation.service.js';
import { createProject, listProjects } from '../projects/project.service.js';
import { requireAuth } from '../../middleware/auth.js';
import { parseJsonBody, parseParams } from '../../middleware/validate.js';
import {
  createTeam,
  deleteTeam,
  getTeamForUser,
  leaveTeam,
  listMembers,
  listTeamsForUser,
  removeMember,
  renameTeam,
} from './team.service.js';

/**
 * /teams — teams, their members, invitations and the project list of a team. The router is
 * mounted on its own prefix: `requireAuth` must not leak onto public routes.
 */
export function createTeamRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>().use('*', requireAuth);

  app.get('/', (c) => {
    const teams = listTeamsForUser(c.get('ctx'), c.get('user').id);
    return c.json<TeamsResponse>({ teams });
  });

  app.post('/', async (c) => {
    const ctx = c.get('ctx');
    const input = await parseJsonBody(c, createTeamSchema);
    return c.json<TeamResponse>({ team: createTeam(ctx, c.get('user').id, input) }, 201);
  });

  app.get('/:id', (c) => {
    const { id } = parseParams(c, teamIdParamSchema);
    return c.json<TeamResponse>({ team: getTeamForUser(c.get('ctx'), c.get('user').id, id) });
  });

  app.patch('/:id', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, teamIdParamSchema);
    const input = await parseJsonBody(c, updateTeamSchema);
    return c.json<TeamResponse>({ team: renameTeam(ctx, c.get('user').id, id, input) });
  });

  app.delete('/:id', (c) => {
    const { id } = parseParams(c, teamIdParamSchema);
    deleteTeam(c.get('ctx'), c.get('user').id, id);
    return c.body(null, 204);
  });

  app.get('/:id/members', (c) => {
    const { id } = parseParams(c, teamIdParamSchema);
    return c.json<MembersResponse>({ members: listMembers(c.get('ctx'), c.get('user').id, id) });
  });

  app.delete('/:id/members/:userId', (c) => {
    const params = parseParams(c, memberIdParamSchema);
    removeMember(c.get('ctx'), c.get('user').id, params.id, params.userId);
    return c.body(null, 204);
  });

  app.post('/:id/leave', (c) => {
    const { id } = parseParams(c, teamIdParamSchema);
    leaveTeam(c.get('ctx'), c.get('user').id, id);
    return c.body(null, 204);
  });

  app.get('/:id/invitations', (c) => {
    const { id } = parseParams(c, teamIdParamSchema);
    return c.json<InvitationsResponse>({
      invitations: listInvitations(c.get('ctx'), c.get('user').id, id),
    });
  });

  app.post('/:id/invitations', (c) => {
    const { id } = parseParams(c, teamIdParamSchema);
    const invitation: TeamInvitationDto = createInvitation(c.get('ctx'), c.get('user').id, id);
    return c.json<{ invitation: TeamInvitationDto }>({ invitation }, 201);
  });

  app.get('/:id/projects', (c) => {
    const { id } = parseParams(c, teamIdParamSchema);
    return c.json<ProjectsResponse>({ projects: listProjects(c.get('ctx'), c.get('user').id, id) });
  });

  app.post('/:id/projects', async (c) => {
    const ctx = c.get('ctx');
    const { id } = parseParams(c, teamIdParamSchema);
    const input = await parseJsonBody(c, createProjectSchema);
    return c.json<ProjectResponse>(
      { project: createProject(ctx, c.get('user').id, id, input) },
      201,
    );
  });

  return app;
}
