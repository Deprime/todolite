<script lang="ts">
  import { onMount } from 'svelte';
  import type { TeamDto, TeamInvitationDto, TeamMemberDto } from '@todolite/shared';
  import Crown from '@lucide/svelte/icons/crown';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Trash from '@lucide/svelte/icons/trash';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import X from '@lucide/svelte/icons/x';

  import { formatDate, fullName } from '../lib/format';
  import { paths } from '../lib/router';
  import { teamName } from '../lib/team';
  import { m } from '../paraglide/messages.js';
  import { ApiError, api } from '../services/api';
  import { locale } from '../stores/locale.svelte';
  import { router } from '../stores/router.svelte';
  import { session } from '../stores/session.svelte';
  import { teams } from '../stores/teams.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Avatar from '../components/ui/Avatar.svelte';
  import Button from '../components/ui/Button.svelte';
  import ConfirmDialog from '../components/ui/ConfirmDialog.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';
  import PromptSheet from '../components/ui/PromptSheet.svelte';
  import Skeleton from '../components/ui/Skeleton.svelte';
  import InviteSheet from '../components/teams/InviteSheet.svelte';

  interface Props {
    teamId: string;
  }

  let { teamId }: Props = $props();

  let team = $state<TeamDto | null>(null);
  let members = $state<TeamMemberDto[]>([]);
  let invitations = $state<TeamInvitationDto[]>([]);
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let inviteOpen = $state(false);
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

  const revokeInvitation = async (pending: TeamInvitationDto) => {
    try {
      await api.invitations.revoke(pending.id);
      invitations = invitations.filter((item) => item.id !== pending.id);
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
    }
  };

  const removeMember = async () => {
    if (!team || !memberToRemove) return;
    busy = true;
    try {
      await api.teams.removeMember(team.id, memberToRemove.userId);
      toasts.show(m.common_deleted());
      memberToRemove = null;
      await load();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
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
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
    } finally {
      busy = false;
    }
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader title={team ? teamName(team) : m.team_title()} />

  <div class="flex flex-1 flex-col gap-2 px-4 py-3">
    {#if status === 'loading'}
      <Skeleton lines={4} />
    {:else if status === 'failed'}
      <Button variant="secondary" onclick={load}>{m.common_retry()}</Button>
    {:else if team}
      {#if isPersonal}
        <p class="px-1 pb-1 text-sm text-muted">{m.team_personal_hint()}</p>
      {:else if isOwner}
        <!-- Приглашения создаёт только владелец: участнику кнопка досталась бы с ошибкой. -->
        <Button variant="secondary" onclick={() => (inviteOpen = true)}>
          <UserPlus size={18} aria-hidden="true" />
          {m.team_invite()}
        </Button>
      {/if}

      <h2 class="px-1 pt-2 text-xs font-medium text-muted">{m.team_members()}</h2>
      <ul class="overflow-hidden rounded-xl bg-section">
        {#each members as member (member.userId)}
          <li class="flex items-center gap-3 px-3 py-2.5">
            <Avatar user={member.user} />
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm/snug font-medium">
                {fullName(member.user)}
                {#if member.userId === session.user?.id}
                  <span class="text-muted">({m.team_you()})</span>
                {/if}
              </p>
              <p class="truncate text-xs text-muted">
                {member.user.username ? `@${member.user.username}` : ''}
              </p>
            </div>
            {#if member.role === 'owner'}
              <span
                class="flex h-7 items-center gap-1 rounded-full bg-surface px-2 text-xs text-muted"
                title={m.team_owner_hint()}
              >
                <Crown size={13} aria-hidden="true" />
                {m.common_owner()}
              </span>
            {:else if isOwner && member.userId !== session.user?.id}
              <IconButton
                label={m.common_remove()}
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
        <section class="pt-2" aria-label={m.team_pending()}>
          <h2 class="px-1 pb-1 text-xs font-medium text-muted">{m.team_pending()}</h2>
          {#if invitations.length === 0}
            <p class="px-1 text-sm text-muted">{m.team_no_pending()}</p>
          {:else}
            <ul class="overflow-hidden rounded-xl bg-section">
              {#each invitations as pending (pending.id)}
                <li class="flex items-center gap-2 px-3 py-2.5 text-sm">
                  <span class="min-w-0 flex-1 truncate">
                    {m.team_expires({ date: formatDate(pending.expiresAt, locale.current) })}
                  </span>
                  {#if isOwner}
                    <IconButton label={m.team_revoke()} onclick={() => revokeInvitation(pending)}>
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
          <Button variant="secondary" onclick={() => (renaming = true)}>{m.team_rename()}</Button>
        {/if}
        {#if !isPersonal}
          {#if isOwner}
            <Button variant="danger" onclick={() => (confirming = 'delete')}>
              <Trash size={18} aria-hidden="true" />
              {m.team_delete_team()}
            </Button>
          {:else}
            <Button variant="danger" onclick={() => (confirming = 'leave')}>
              <LogOut size={18} aria-hidden="true" />
              {m.team_leave()}
            </Button>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
</div>

<InviteSheet
  open={inviteOpen}
  {teamId}
  onClose={() => (inviteOpen = false)}
  onChanged={() => void load()}
/>

<PromptSheet
  open={renaming}
  title={m.team_rename()}
  label={m.common_name()}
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
  title={m.team_remove_member()}
  message={memberToRemove
    ? m.team_remove_member_confirm({ name: fullName(memberToRemove.user) })
    : ''}
  confirmLabel={m.common_remove()}
  danger
  loading={busy}
  onConfirm={removeMember}
  onCancel={() => (memberToRemove = null)}
/>
<ConfirmDialog
  open={confirming !== null}
  title={confirming === 'delete' ? m.team_delete_team() : m.team_leave()}
  message={team
    ? confirming === 'delete'
      ? m.team_delete_team_confirm({ name: team.name })
      : m.team_leave_confirm({ name: team.name })
    : ''}
  confirmLabel={confirming === 'delete' ? m.common_delete() : m.common_leave()}
  danger
  loading={busy}
  onConfirm={closeTeam}
  onCancel={() => (confirming = null)}
/>
