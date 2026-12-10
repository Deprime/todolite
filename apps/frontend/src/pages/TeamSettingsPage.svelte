<script lang="ts">
  import { onMount } from 'svelte';
  import type { TeamDto, TeamInvitationDto, TeamMemberDto } from '@todolite/shared';
  import Crown from '@lucide/svelte/icons/crown';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Send from '@lucide/svelte/icons/send';
  import Trash from '@lucide/svelte/icons/trash';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import X from '@lucide/svelte/icons/x';

  import { paths } from '../lib/router';
  import { formatDate, fullName } from '../lib/format';
  import { format, t } from '../lib/texts';
  import { ApiError, api } from '../services/api';
  import { telegram } from '../services/telegram';
  import { router } from '../stores/router.svelte';
  import { session } from '../stores/session.svelte';
  import { teams } from '../stores/teams.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Avatar from '../components/ui/Avatar.svelte';
  import BottomSheet from '../components/ui/BottomSheet.svelte';
  import Button from '../components/ui/Button.svelte';
  import ConfirmDialog from '../components/ui/ConfirmDialog.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';
  import PromptSheet from '../components/ui/PromptSheet.svelte';
  import Skeleton from '../components/ui/Skeleton.svelte';

  interface Props {
    teamId: string;
  }

  let { teamId }: Props = $props();

  let team = $state<TeamDto | null>(null);
  let members = $state<TeamMemberDto[]>([]);
  let invitations = $state<TeamInvitationDto[]>([]);
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let invitation = $state<TeamInvitationDto | null>(null);
  let inviting = $state(false);
  let renaming = $state(false);
  let memberToRemove = $state<TeamMemberDto | null>(null);
  let confirming = $state<'leave' | 'delete' | null>(null);
  let busy = $state(false);

  const isOwner = $derived(team?.role === 'owner');
  const isPersonal = $derived(team?.isPersonal ?? false);

  const load = async (): Promise<void> => {
    try {
      const [detail, list, pending] = await Promise.all([
        api.teams.get(teamId),
        api.teams.members(teamId),
        api.teams.invitations(teamId),
      ]);
      team = detail.team;
      members = list.members;
      invitations = pending.invitations;
      status = 'ready';
    } catch {
      status = 'failed';
    }
  };

  onMount(() => void load());

  const createInvitation = async () => {
    if (!team) return;
    inviting = true;
    try {
      invitation = (await api.teams.createInvitation(team.id)).invitation;
      await load();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : t.errors.unknown);
    } finally {
      inviting = false;
    }
  };

  const revokeInvitation = async (pending: TeamInvitationDto) => {
    try {
      await api.invitations.revoke(pending.id);
      invitations = invitations.filter((item) => item.id !== pending.id);
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : t.errors.unknown);
    }
  };

  const removeMember = async () => {
    if (!team || !memberToRemove) return;
    busy = true;
    try {
      await api.teams.removeMember(team.id, memberToRemove.userId);
      toasts.show(t.common.deleted);
      memberToRemove = null;
      await load();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : t.errors.unknown);
    } finally {
      busy = false;
    }
  };

  /** Выход и удаление одинаковы с точки зрения клиента: команда исчезает из списка. */
  const closeTeam = async () => {
    if (!team || !confirming) return;
    busy = true;
    const action = confirming;
    const id = team.id;
    try {
      await teams.forget(id, () =>
        action === 'delete' ? api.teams.remove(id) : api.teams.leave(id),
      );
      confirming = null;
      router.replace(paths.root);
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : t.errors.unknown);
    } finally {
      busy = false;
    }
  };

  const sendInvitation = () => {
    if (!invitation) return;
    const result = telegram.shareLink(invitation.url, t.team.inviteHint);
    if (result === 'copied') toasts.show(t.common.copied);
  };

  const copyInvitation = async () => {
    if (invitation)
      toasts.show((await telegram.copy(invitation.url)) ? t.common.copied : t.errors.unknown);
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader title={team?.name ?? t.team.title} />

  <div class="flex flex-1 flex-col gap-2 px-4 py-3">
    {#if status === 'loading'}
      <Skeleton lines={4} />
    {:else if status === 'failed'}
      <Button variant="secondary" onclick={load}>{t.common.retry}</Button>
    {:else if team}
      {#if isPersonal}
        <p class="px-1 pb-1 text-sm text-muted">{t.team.personalHint}</p>
      {:else}
        <Button variant="secondary" onclick={() => void createInvitation()} loading={inviting}>
          <UserPlus size={18} aria-hidden="true" />
          {t.team.invite}
        </Button>
      {/if}

      <h2 class="px-1 pt-2 text-xs font-medium text-muted">{t.team.members}</h2>
      <ul class="overflow-hidden rounded-xl bg-section">
        {#each members as member (member.userId)}
          <li class="flex items-center gap-3 px-3 py-2.5">
            <Avatar user={member.user} />
            <div class="min-w-0 flex-1">
              <p class="truncate text-xs/snug font-medium">
                {fullName(member.user)}
                {#if member.userId === session.user?.id}
                  <span class="text-muted">({t.team.you})</span>
                {/if}
              </p>
              <p class="truncate text-xs text-muted">
                {member.user.username ? `@${member.user.username}` : ''}
              </p>
            </div>
            {#if member.role === 'owner'}
              <span
                class="flex h-7 items-center gap-1 rounded-full bg-surface px-2 text-xs text-muted"
                title={t.team.ownerHint}
              >
                <Crown size={13} aria-hidden="true" />
                {t.common.owner}
              </span>
            {:else if isOwner && member.userId !== session.user?.id}
              <IconButton
                label={t.common.remove}
                tone="danger"
                onclick={() => (memberToRemove = member)}
              >
                <Trash size={18} aria-hidden="true" />
              </IconButton>
            {/if}
          </li>
        {/each}
      </ul>

      {#if !isPersonal}
        <section class="pt-2" aria-label={t.team.pending}>
          <h2 class="px-1 pb-1 text-xs font-medium text-muted">{t.team.pending}</h2>
          {#if invitations.length === 0}
            <p class="px-1 text-sm text-muted">{t.team.noPending}</p>
          {:else}
            <ul class="overflow-hidden rounded-xl bg-section">
              {#each invitations as pending (pending.id)}
                <li class="flex items-center gap-2 px-3 py-2.5 text-sm">
                  <span class="min-w-0 flex-1 truncate">
                    {format(t.team.expires, { date: formatDate(pending.expiresAt) })}
                  </span>
                  {#if isOwner}
                    <IconButton label={t.team.revoke} onclick={() => revokeInvitation(pending)}>
                      <X size={18} aria-hidden="true" />
                    </IconButton>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/if}

      <div class="flex flex-col gap-2 pt-4">
        {#if isOwner && !isPersonal}
          <Button variant="secondary" onclick={() => (renaming = true)}>{t.team.rename}</Button>
        {/if}
        {#if !isPersonal}
          {#if isOwner}
            <Button variant="danger" onclick={() => (confirming = 'delete')}>
              <Trash size={18} aria-hidden="true" />
              {t.team.deleteTeam}
            </Button>
          {:else}
            <Button variant="danger" onclick={() => (confirming = 'leave')}>
              <LogOut size={18} aria-hidden="true" />
              {t.team.leave}
            </Button>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
</div>

<BottomSheet
  open={invitation !== null}
  title={t.team.inviteTitle}
  onClose={() => (invitation = null)}
>
  {#if invitation}
    <p class="mb-3 text-sm text-muted">{t.team.inviteHint}</p>
    <div class="flex items-center gap-2 rounded-xl bg-surface px-3 py-2">
      <code class="min-w-0 flex-1 truncate text-xs">{invitation.url}</code>
    </div>
  {/if}
  {#snippet footer()}
    <Button block onclick={sendInvitation}>
      <Send size={18} aria-hidden="true" />
      {t.team.sendLink}
    </Button>
    <Button variant="secondary" onclick={copyInvitation}>{t.common.copy}</Button>
  {/snippet}
</BottomSheet>

<PromptSheet
  open={renaming}
  title={t.team.rename}
  label={t.common.name}
  value={team?.name}
  maxlength={64}
  onClose={() => (renaming = false)}
  onSave={async (name) => {
    if (team) await teams.rename(team.id, name);
    team = team ? { ...team, name } : team;
  }}
/>
<ConfirmDialog
  open={memberToRemove !== null}
  title={t.team.removeMember}
  message={memberToRemove
    ? format(t.team.removeMemberConfirm, { name: fullName(memberToRemove.user) })
    : ''}
  confirmLabel={t.common.remove}
  danger
  loading={busy}
  onConfirm={removeMember}
  onCancel={() => (memberToRemove = null)}
/>
<ConfirmDialog
  open={confirming !== null}
  title={confirming === 'delete' ? t.team.deleteTeam : t.team.leave}
  message={team
    ? format(confirming === 'delete' ? t.team.deleteTeamConfirm : t.team.leaveConfirm, {
        name: team.name,
      })
    : ''}
  confirmLabel={confirming === 'delete' ? t.common.delete : t.common.leave}
  danger
  loading={busy}
  onConfirm={closeTeam}
  onCancel={() => (confirming = null)}
/>
