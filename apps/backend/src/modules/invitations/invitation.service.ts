import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import {
  INVITATION_TTL_MS,
  type InvitationPreviewDto,
  type TeamInvitationDto,
} from '@todolite/shared';

import type { AppContext } from '../../app/context.js';
import { teamInvitations, teamMembers, teams, type TeamInvitationRow } from '../../db/schema.js';
import { buildInviteUrl } from '../../services/links.js';
import { decryptToken, encryptToken, generateToken, hashToken, newId } from '../../utils/crypto.js';
import { errors } from '../../utils/errors.js';
import { findUserById } from '../users/user.service.js';
import { isTeamMember, requireTeamOwner } from '../teams/access.js';

function toInvitationDto(ctx: AppContext, row: TeamInvitationRow): TeamInvitationDto | null {
  // null when SESSION_SECRET changed after the invitation was created: the link still works,
  // but the owner can no longer copy it from the list.
  const token = decryptToken(row.tokenEncrypted, ctx.config.sessionSecret);
  if (!token) return null;
  return {
    id: row.id,
    teamId: row.teamId,
    url: buildInviteUrl(ctx, token),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Owner-only: creates a reusable invitation link valid for 7 days. */
export function createInvitation(
  ctx: AppContext,
  userId: string,
  teamId: string,
): TeamInvitationDto {
  const access = requireTeamOwner(ctx, teamId, userId);
  // The personal team is for one person; the UI promises "only you can see these tasks".
  if (access.team.isPersonal) {
    throw errors.validationError('В личную команду нельзя приглашать участников');
  }

  const now = ctx.now();
  const token = generateToken();
  // Fail before inserting if the bot is not configured: an invitation without a link is useless.
  const url = buildInviteUrl(ctx, token);
  const row: TeamInvitationRow = {
    id: newId(),
    teamId,
    tokenHash: hashToken(token),
    tokenEncrypted: encryptToken(token, ctx.config.sessionSecret),
    createdBy: userId,
    expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
    revokedAt: null,
    createdAt: now,
  };
  ctx.db.insert(teamInvitations).values(row).run();

  return {
    id: row.id,
    teamId,
    url,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: now.toISOString(),
  };
}

/** Owner-only: active (not revoked, not expired) invitations with their links. */
export function listInvitations(
  ctx: AppContext,
  userId: string,
  teamId: string,
): TeamInvitationDto[] {
  requireTeamOwner(ctx, teamId, userId);

  return ctx.db
    .select()
    .from(teamInvitations)
    .where(
      and(
        eq(teamInvitations.teamId, teamId),
        isNull(teamInvitations.revokedAt),
        gt(teamInvitations.expiresAt, ctx.now()),
      ),
    )
    .orderBy(desc(teamInvitations.createdAt))
    .all()
    .flatMap((row) => {
      const dto = toInvitationDto(ctx, row);
      return dto ? [dto] : [];
    });
}

/** Owner-only: revokes an invitation; the link stops working immediately. */
export function revokeInvitation(ctx: AppContext, userId: string, invitationId: string): void {
  const invitation = ctx.db
    .select()
    .from(teamInvitations)
    .where(eq(teamInvitations.id, invitationId))
    .get();
  if (!invitation) throw errors.notFound('Приглашение не найдено');
  requireTeamOwner(ctx, invitation.teamId, userId);

  ctx.db
    .update(teamInvitations)
    .set({ revokedAt: ctx.now() })
    .where(and(eq(teamInvitations.id, invitationId), isNull(teamInvitations.revokedAt)))
    .run();
}

function findActiveInvitation(
  ctx: AppContext,
  token: string,
): { invitation: TeamInvitationRow; team: { id: string; name: string } } {
  const row = ctx.db
    .select({ invitation: teamInvitations, team: teams })
    .from(teamInvitations)
    .innerJoin(teams, eq(teams.id, teamInvitations.teamId))
    .where(eq(teamInvitations.tokenHash, hashToken(token)))
    .get();

  if (!row || row.team.deletedAt) throw errors.notFound('Приглашение не найдено');
  if (row.invitation.revokedAt) throw errors.invitationRevoked();
  if (row.invitation.expiresAt.getTime() <= ctx.now().getTime()) throw errors.invitationExpired();
  return { invitation: row.invitation, team: row.team };
}

/** What the user sees before confirming: team name and whether they are already in. */
export function previewInvitation(
  ctx: AppContext,
  userId: string,
  token: string,
): InvitationPreviewDto {
  const { invitation, team } = findActiveInvitation(ctx, token);
  const inviter = findUserById(ctx, invitation.createdBy);
  const inviterName = inviter
    ? [inviter.firstName, inviter.lastName].filter(Boolean).join(' ')
    : team.name;

  return {
    teamId: team.id,
    teamName: team.name,
    inviterName,
    alreadyMember: isTeamMember(ctx, team.id, userId),
    expiresAt: invitation.expiresAt.toISOString(),
  };
}

/** Idempotent join: accepting an invitation to a team the user is already in is a no-op. */
export function acceptInvitation(
  ctx: AppContext,
  userId: string,
  token: string,
): { teamId: string; joined: boolean } {
  const { team } = findActiveInvitation(ctx, token);
  if (isTeamMember(ctx, team.id, userId)) return { teamId: team.id, joined: false };

  ctx.db
    .insert(teamMembers)
    .values({
      id: newId(),
      teamId: team.id,
      userId,
      role: 'member',
      joinedAt: ctx.now(),
    })
    .run();
  return { teamId: team.id, joined: true };
}
