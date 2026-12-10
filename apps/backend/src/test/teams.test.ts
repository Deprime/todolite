import { describe, expect, it } from 'bun:test';

import type {
  AcceptInvitationResponse,
  InvitationPreviewResponse,
  InvitationsResponse,
  MembersResponse,
  TeamInvitationDto,
  TeamResponse,
  TeamsResponse,
} from '@todolite/shared';

import { INVITATION_TTL_MS, START_PARAM_INVITE_PREFIX } from '@todolite/shared';
import { sessions, teamInvitations, teamMembers } from '../db/schema.js';
import {
  api,
  createProject,
  createTeam,
  createTestContext,
  errorOf,
  login,
  tokenOf,
  type TestContext,
  type TestUser,
} from './helpers.js';

const teamOf = (response: { body: TeamResponse }) => response.body.team;
const memberCount = (test: TestContext, teamId: string) =>
  test.ctx.db
    .select()
    .from(teamMembers)
    .all()
    .filter((member) => member.teamId === teamId).length;

describe('teams', () => {
  it('creates a team with the creator as its owner', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    const created = await api<TeamResponse>(test.app, 'POST', '/api/v1/teams', {
      cookie: user.cookie,
      body: { name: 'Запуск приложения' },
    });
    expect(created.status).toBe(201);
    expect(created.body.team).toMatchObject({
      name: 'Запуск приложения',
      ownerId: user.id,
      role: 'owner',
      isPersonal: false,
      memberCount: 1,
    });
    const team = teamOf(created);

    const list = await api<TeamsResponse>(test.app, 'GET', '/api/v1/teams', {
      cookie: user.cookie,
    });
    // The personal team stays first, the new team follows it.
    expect(list.body.teams.map((item) => item.name)).toEqual(['Личное', 'Запуск приложения']);

    const single = await api<TeamResponse>(test.app, 'GET', `/api/v1/teams/${team.id}`, {
      cookie: user.cookie,
    });
    expect(single.body.team).toEqual(team);
  });

  it('validates and normalizes the team name', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    for (const name of ['', '   \n ', 'x'.repeat(65)]) {
      const response = await api(test.app, 'POST', '/api/v1/teams', {
        cookie: user.cookie,
        body: { name },
      });
      expect(response.status).toBe(422);
      expect(errorOf(response.body).code).toBe('VALIDATION_ERROR');
      expect(errorOf(response.body).details![0].path).toBe('name');
    }
    const missing = await api(test.app, 'POST', '/api/v1/teams', { cookie: user.cookie, body: {} });
    expect(errorOf(missing.body).message).toBe('Название команды: ожидается текст');

    // Line breaks and repeated spaces collapse into single spaces.
    const normalized = await api<TeamResponse>(test.app, 'POST', '/api/v1/teams', {
      cookie: user.cookie,
      body: { name: '  Моя\n\t команда  ' },
    });
    expect(normalized.body.team.name).toBe('Моя команда');
  });

  it('hides a team from non-members and reports unknown teams as 404', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const stranger = await login(test.app, 100_000_002);
    const team = await createTeam(test.app, owner.cookie);

    for (const [method, path] of [
      ['GET', `/api/v1/teams/${team.id}`],
      ['PATCH', `/api/v1/teams/${team.id}`],
      ['DELETE', `/api/v1/teams/${team.id}`],
      ['GET', `/api/v1/teams/${team.id}/members`],
      ['POST', `/api/v1/teams/${team.id}/leave`],
      ['GET', `/api/v1/teams/${team.id}/projects`],
      ['POST', `/api/v1/teams/${team.id}/projects`],
    ] as const) {
      const response = await api(test.app, method, path, {
        cookie: stranger.cookie,
        body: method === 'GET' ? undefined : { name: 'X' },
      });
      expect(response.status).toBe(403);
      expect(errorOf(response.body).code).toBe('NOT_TEAM_MEMBER');
    }

    const unknown = await api(
      test.app,
      'GET',
      '/api/v1/teams/00000000-0000-4000-8000-000000000000',
      { cookie: stranger.cookie },
    );
    expect(unknown.status).toBe(404);
    expect(errorOf(unknown.body).code).toBe('NOT_FOUND');

    const malformed = await api(test.app, 'GET', '/api/v1/teams/not-a-uuid', {
      cookie: stranger.cookie,
    });
    expect(malformed.status).toBe(422);
  });

  it('lets only the owner rename or delete the team', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);

    // Invite a second user to get a plain member.
    const invitation = await api<{ invitation: TeamInvitationDto }>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/invitations`,
      {
        cookie: owner.cookie,
      },
    );
    const member = await login(test.app, 100_000_002);
    await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.body.invitation.url)}/accept`,
      { cookie: member.cookie },
    );

    const renameByMember = await api(test.app, 'PATCH', `/api/v1/teams/${team.id}`, {
      cookie: member.cookie,
      body: { name: 'Переименовал участник' },
    });
    expect(renameByMember.status).toBe(403);
    expect(errorOf(renameByMember.body).code).toBe('OWNER_ONLY');

    const deleteByMember = await api(test.app, 'DELETE', `/api/v1/teams/${team.id}`, {
      cookie: member.cookie,
    });
    expect(deleteByMember.status).toBe(403);
    expect(errorOf(deleteByMember.body).code).toBe('OWNER_ONLY');

    const renamed = await api<TeamResponse>(test.app, 'PATCH', `/api/v1/teams/${team.id}`, {
      cookie: owner.cookie,
      body: { name: 'Новое название' },
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.team.name).toBe('Новое название');
    expect(renamed.body.team.memberCount).toBe(2);

    const after = await api<TeamsResponse>(test.app, 'GET', '/api/v1/teams', {
      cookie: member.cookie,
    });
    expect(after.body.teams.find((item) => item.id === team.id)).toMatchObject({
      name: 'Новое название',
      role: 'member',
    });
  });

  it('does not let the owner leave, but members can leave and lose access', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);

    const ownerLeave = await api(test.app, 'POST', `/api/v1/teams/${team.id}/leave`, {
      cookie: owner.cookie,
    });
    expect(ownerLeave.status).toBe(403);
    expect(errorOf(ownerLeave.body).code).toBe('OWNER_ONLY');
    expect(memberCount(test, team.id)).toBe(1);

    const invitation = await api<{ invitation: TeamInvitationDto }>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/invitations`,
      {
        cookie: owner.cookie,
      },
    );
    const member = await login(test.app, 100_000_002);
    await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.body.invitation.url)}/accept`,
      { cookie: member.cookie },
    );
    expect(memberCount(test, team.id)).toBe(2);

    const leave = await api(test.app, 'POST', `/api/v1/teams/${team.id}/leave`, {
      cookie: member.cookie,
    });
    expect(leave.status).toBe(204);
    expect(memberCount(test, team.id)).toBe(1);

    const after = await api(test.app, 'GET', `/api/v1/teams/${team.id}`, { cookie: member.cookie });
    expect(after.status).toBe(403);
    const list = await api<TeamsResponse>(test.app, 'GET', '/api/v1/teams', {
      cookie: member.cookie,
    });
    expect(list.body.teams.some((item) => item.id === team.id)).toBe(false);
  });

  it('lets the owner remove members, but never the owner', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);

    const invitation = await api<{ invitation: TeamInvitationDto }>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/invitations`,
      {
        cookie: owner.cookie,
      },
    );
    const member = await login(test.app, 100_000_002);
    await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.body.invitation.url)}/accept`,
      { cookie: member.cookie },
    );

    const selfRemove = await api(
      test.app,
      'DELETE',
      `/api/v1/teams/${team.id}/members/${owner.id}`,
      { cookie: owner.cookie },
    );
    expect(selfRemove.status).toBe(403);
    expect(errorOf(selfRemove.body).code).toBe('FORBIDDEN');

    const byMember = await api(test.app, 'DELETE', `/api/v1/teams/${team.id}/members/${owner.id}`, {
      cookie: member.cookie,
    });
    expect(byMember.status).toBe(403);
    expect(errorOf(byMember.body).code).toBe('OWNER_ONLY');

    const removed = await api(test.app, 'DELETE', `/api/v1/teams/${team.id}/members/${member.id}`, {
      cookie: owner.cookie,
    });
    expect(removed.status).toBe(204);
    expect(memberCount(test, team.id)).toBe(1);

    // The removed member lost access at once; their session is still valid.
    const after = await api(test.app, 'GET', `/api/v1/teams/${team.id}/members`, {
      cookie: member.cookie,
    });
    expect(after.status).toBe(403);
    expect(
      test.ctx.db
        .select()
        .from(sessions)
        .all()
        .some((row) => row.userId === member.id),
    ).toBe(true);
  });

  it('lists members with the owner first', async () => {
    const test = createTestContext();
    const owner = await login(test.app, 100_000_003);
    const team = await createTeam(test.app, owner.cookie);

    const invitation = await api<{ invitation: TeamInvitationDto }>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/invitations`,
      {
        cookie: owner.cookie,
      },
    );
    const member = await login(test.app, 100_000_001);
    await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.body.invitation.url)}/accept`,
      { cookie: member.cookie },
    );

    const response = await api<MembersResponse>(
      test.app,
      'GET',
      `/api/v1/teams/${team.id}/members`,
      { cookie: member.cookie },
    );
    expect(response.status).toBe(200);
    expect(response.body.members).toHaveLength(2);
    expect(response.body.members[0]).toMatchObject({
      userId: owner.id,
      role: 'owner',
      user: { firstName: 'Вера' },
    });
    expect(response.body.members[1]).toMatchObject({
      userId: member.id,
      role: 'member',
      user: { firstName: 'Алиса' },
    });
    // Public profile only: no session or token material inside.
    expect(Object.keys(response.body.members[0].user).sort()).toEqual([
      'createdAt',
      'firstName',
      'id',
      'languageCode',
      'lastName',
      'locale',
      'photoUrl',
      'telegramId',
      'username',
    ]);
  });

  it('deletes the team for all its members', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);
    await createProject(test.app, owner.cookie, team.id);

    const invitation = await api<{ invitation: TeamInvitationDto }>(
      test.app,
      'POST',
      `/api/v1/teams/${team.id}/invitations`,
      {
        cookie: owner.cookie,
      },
    );
    const member = await login(test.app, 100_000_002);
    await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.body.invitation.url)}/accept`,
      { cookie: member.cookie },
    );

    const deleted = await api(test.app, 'DELETE', `/api/v1/teams/${team.id}`, {
      cookie: owner.cookie,
    });
    expect(deleted.status).toBe(204);

    for (const user of [owner, member]) {
      const list = await api<TeamsResponse>(test.app, 'GET', '/api/v1/teams', {
        cookie: user.cookie,
      });
      expect(list.body.teams.some((item) => item.id === team.id)).toBe(false);
    }
    const gone = await api(test.app, 'GET', `/api/v1/teams/${team.id}`, { cookie: owner.cookie });
    expect(gone.status).toBe(404);
  });
});

describe('invitations', () => {
  async function invite(
    test: TestContext,
    owner: TestUser,
    teamId: string,
  ): Promise<TeamInvitationDto> {
    const response = await api<{ invitation: TeamInvitationDto }>(
      test.app,
      'POST',
      `/api/v1/teams/${teamId}/invitations`,
      {
        cookie: owner.cookie,
      },
    );
    if (response.status !== 201) throw new Error(`invitation failed: ${response.status}`);
    return response.body.invitation;
  }

  it('creates a cryptographically random link for the owner only', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const stranger = await login(test.app, 100_000_002);
    const team = await createTeam(test.app, owner.cookie, 'Друзья');

    const first = await invite(test, owner, team.id);
    const second = await invite(test, owner, team.id);

    expect(first.url).toBe(
      `https://t.me/todolite_test_bot/todolite?startapp=${START_PARAM_INVITE_PREFIX}${tokenOf(first.url)}`,
    );
    expect(tokenOf(first.url)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The token is independent of the team id and never repeats.
    expect(tokenOf(first.url)).not.toBe(team.id);
    expect(tokenOf(first.url)).not.toBe(tokenOf(second.url));
    expect(first.expiresAt).toBe(
      new Date(test.clock.now().getTime() + INVITATION_TTL_MS).toISOString(),
    );

    // The database keeps a hash and an encrypted value, never the open token.
    const rows = test.ctx.db.select().from(teamInvitations).all();
    expect(rows).toHaveLength(2);
    for (const [index, row] of rows.entries()) {
      const token = tokenOf([first, second][index]!.url);
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.tokenEncrypted).not.toContain(token);
      expect(JSON.stringify(row)).not.toContain(token);
    }

    const byStranger = await api(test.app, 'POST', `/api/v1/teams/${team.id}/invitations`, {
      cookie: stranger.cookie,
    });
    expect(byStranger.status).toBe(403);
    expect(errorOf(byStranger.body).code).toBe('NOT_TEAM_MEMBER');
  });

  it('refuses to invite into the personal team even for its owner', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const personalTeamId = (
      await api<TeamsResponse>(test.app, 'GET', '/api/v1/teams', {
        cookie: owner.cookie,
      })
    ).body.teams.find((team) => team.isPersonal)!.id;

    const response = await api(test.app, 'POST', `/api/v1/teams/${personalTeamId}/invitations`, {
      cookie: owner.cookie,
    });

    expect(response.status).toBe(422);
    expect(errorOf(response.body).message).toBe('В личную команду нельзя приглашать участников');
    expect(test.ctx.db.select().from(teamInvitations).all()).toHaveLength(0);
  });

  it('lets the owner list and revoke invitations, and nobody else', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);
    const first = await invite(test, owner, team.id);
    const second = await invite(test, owner, team.id);

    const member = await login(test.app, 100_000_002);
    await api(test.app, 'POST', `/api/v1/invitations/${tokenOf(first.url)}/accept`, {
      cookie: member.cookie,
    });

    const byMember = await api(test.app, 'GET', `/api/v1/teams/${team.id}/invitations`, {
      cookie: member.cookie,
    });
    expect(byMember.status).toBe(403);
    expect(errorOf(byMember.body).code).toBe('OWNER_ONLY');

    const revokeByMember = await api(test.app, 'DELETE', `/api/v1/invitations/${second.id}`, {
      cookie: member.cookie,
    });
    expect(revokeByMember.status).toBe(403);

    // The owner can copy every active link again: the token is recovered from the encrypted value.
    const list = await api<InvitationsResponse>(
      test.app,
      'GET',
      `/api/v1/teams/${team.id}/invitations`,
      { cookie: owner.cookie },
    );
    expect(list.body.invitations.map((item) => item.url).sort()).toEqual(
      [first.url, second.url].sort(),
    );

    const revoked = await api(test.app, 'DELETE', `/api/v1/invitations/${first.id}`, {
      cookie: owner.cookie,
    });
    expect(revoked.status).toBe(204);

    const after = await api<InvitationsResponse>(
      test.app,
      'GET',
      `/api/v1/teams/${team.id}/invitations`,
      { cookie: owner.cookie },
    );
    expect(after.body.invitations.map((item) => item.id)).toEqual([second.id]);
  });

  it('joins a team by link and is idempotent on repetition', async () => {
    const test = createTestContext();
    const owner = await login(test.app, 100_000_003);
    const team = await createTeam(test.app, owner.cookie, 'Поездка');
    const invitation = await invite(test, owner, team.id);
    const token = tokenOf(invitation.url);
    const newcomer = await login(test.app, 100_000_001);

    // Step 4–5 of the flow: the user sees the team name before confirming.
    const preview = await api<InvitationPreviewResponse>(
      test.app,
      'GET',
      `/api/v1/invitations/${token}/preview`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual({
      teamId: team.id,
      teamName: 'Поездка',
      inviterName: 'Вера',
      alreadyMember: false,
      expiresAt: invitation.expiresAt,
    });

    const accepted = await api<AcceptInvitationResponse>(
      test.app,
      'POST',
      `/api/v1/invitations/${token}/accept`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({ teamId: team.id, joined: true });

    // The new member can work inside the team right away.
    const project = await api(test.app, 'POST', `/api/v1/teams/${team.id}/projects`, {
      cookie: newcomer.cookie,
      body: { name: 'Сборы' },
    });
    expect(project.status).toBe(201);

    // A repeated accept is a no-op, not an error and not a second membership.
    const again = await api<AcceptInvitationResponse>(
      test.app,
      'POST',
      `/api/v1/invitations/${token}/accept`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(again.body).toEqual({ teamId: team.id, joined: false });
    expect(memberCount(test, team.id)).toBe(2);

    const previewAfter = await api<InvitationPreviewResponse>(
      test.app,
      'GET',
      `/api/v1/invitations/${token}/preview`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(previewAfter.body.alreadyMember).toBe(true);

    // The link is reusable: another user joins with the same link.
    const another = await login(test.app, 100_000_002);
    const third = await api<AcceptInvitationResponse>(
      test.app,
      'POST',
      `/api/v1/invitations/${token}/accept`,
      {
        cookie: another.cookie,
      },
    );
    expect(third.body.joined).toBe(true);
    expect(memberCount(test, team.id)).toBe(3);
  });

  it('stops working as soon as the owner revokes it', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);
    const invitation = await invite(test, owner, team.id);
    const other = await invite(test, owner, team.id);
    const newcomer = await login(test.app, 100_000_002);

    const revoked = await api(test.app, 'DELETE', `/api/v1/invitations/${invitation.id}`, {
      cookie: owner.cookie,
    });
    expect(revoked.status).toBe(204);

    const preview = await api(
      test.app,
      'GET',
      `/api/v1/invitations/${tokenOf(invitation.url)}/preview`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(preview.status).toBe(410);
    expect(errorOf(preview.body).code).toBe('INVITATION_REVOKED');

    const accept = await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.url)}/accept`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(accept.status).toBe(410);
    expect(errorOf(accept.body).code).toBe('INVITATION_REVOKED');
    expect(memberCount(test, team.id)).toBe(1);

    // Revoking twice is harmless; the other invitation still works.
    const twice = await api(test.app, 'DELETE', `/api/v1/invitations/${invitation.id}`, {
      cookie: owner.cookie,
    });
    expect(twice.status).toBe(204);
    const stillValid = await api<AcceptInvitationResponse>(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(other.url)}/accept`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(stillValid.body.joined).toBe(true);

    const unknown = await api(
      test.app,
      'DELETE',
      '/api/v1/invitations/00000000-0000-4000-8000-000000000000',
      {
        cookie: owner.cookie,
      },
    );
    expect(unknown.status).toBe(404);
  });

  it('expires after 7 days', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);
    const invitation = await invite(test, owner, team.id);
    const newcomer = await login(test.app, 100_000_002);

    test.clock.advance(INVITATION_TTL_MS - 1000);
    const before = await api<InvitationPreviewResponse>(
      test.app,
      'GET',
      `/api/v1/invitations/${tokenOf(invitation.url)}/preview`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(before.status).toBe(200);

    test.clock.advance(1000);
    const after = await api(
      test.app,
      'GET',
      `/api/v1/invitations/${tokenOf(invitation.url)}/preview`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(after.status).toBe(410);
    expect(errorOf(after.body).code).toBe('INVITATION_EXPIRED');

    const accept = await api(
      test.app,
      'POST',
      `/api/v1/invitations/${tokenOf(invitation.url)}/accept`,
      {
        cookie: newcomer.cookie,
      },
    );
    expect(accept.status).toBe(410);

    const list = await api<InvitationsResponse>(
      test.app,
      'GET',
      `/api/v1/teams/${team.id}/invitations`,
      { cookie: owner.cookie },
    );
    expect(list.body.invitations).toEqual([]);
  });

  it('rejects unknown and malformed tokens', async () => {
    const test = createTestContext();
    const user = await login(test.app);

    const unknown = await api(test.app, 'GET', `/api/v1/invitations/${'A'.repeat(43)}/preview`, {
      cookie: user.cookie,
    });
    expect(unknown.status).toBe(404);
    expect(errorOf(unknown.body).code).toBe('NOT_FOUND');

    const malformed = await api(test.app, 'POST', '/api/v1/invitations/short-token/accept', {
      cookie: user.cookie,
    });
    expect(malformed.status).toBe(422);
  });

  it('requires authentication to preview or accept', async () => {
    const test = createTestContext();
    const owner = await login(test.app);
    const team = await createTeam(test.app, owner.cookie);
    const token = tokenOf((await invite(test, owner, team.id)).url);

    expect((await api(test.app, 'GET', `/api/v1/invitations/${token}/preview`)).status).toBe(401);
    expect((await api(test.app, 'POST', `/api/v1/invitations/${token}/accept`)).status).toBe(401);
    expect(memberCount(test, team.id)).toBe(1);
  });
});
