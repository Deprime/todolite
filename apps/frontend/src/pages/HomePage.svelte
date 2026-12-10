<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import type { ProjectWithStatsDto } from '@todolite/shared';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import Users from '@lucide/svelte/icons/users';

  import { paths } from '../lib/router';
  import { m } from '../paraglide/messages.js';
  import { ApiError, api } from '../services/api';
  import { router } from '../stores/router.svelte';
  import { session } from '../stores/session.svelte';
  import { teams } from '../stores/teams.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Avatar from '../components/ui/Avatar.svelte';
  import Button from '../components/ui/Button.svelte';
  import ConfirmDialog from '../components/ui/ConfirmDialog.svelte';
  import EmptyState from '../components/ui/EmptyState.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';
  import ProjectCard from '../components/projects/ProjectCard.svelte';
  import ProjectForm from '../components/projects/ProjectForm.svelte';
  import PromptSheet from '../components/ui/PromptSheet.svelte';
  import Skeleton from '../components/ui/Skeleton.svelte';
  import InviteSheet from '../components/teams/InviteSheet.svelte';
  import TeamSwitcher from '../components/teams/TeamSwitcher.svelte';

  interface Props {
    /** Команда из ссылки `/teams/:id`; без него берётся выбранная ранее. */
    teamId?: string;
  }

  let { teamId = '' }: Props = $props();

  let projects = $state<ProjectWithStatsDto[]>([]);
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let createOpen = $state(false);
  let teamFormOpen = $state(false);
  let inviteOpen = $state(false);
  let deleting = $state<ProjectWithStatsDto | null>(null);
  let removing = $state(false);

  // Приглашения создаёт только владелец, и не в личную команду.
  const canInvite = $derived(teams.current?.role === 'owner' && !teams.current.isPersonal);
  const user = $derived(session.user);

  const load = async (): Promise<void> => {
    const current = teams.currentId;
    if (!current) {
      projects = [];
      status = 'ready';
      return;
    }
    try {
      const result = await api.teams.projects(current);
      // Пока грузилось, команду могли сменить.
      if (teams.currentId !== current) return;
      projects = result.projects;
      status = 'ready';
    } catch (error) {
      if (teams.currentId !== current) return;
      status = 'failed';
      // Команду удалили или из неё вышли в другом окне.
      if (error instanceof ApiError && error.status === 404) void teams.load();
    }
  };

  onMount(async () => {
    if (!teams.loaded) {
      try {
        await teams.load();
      } catch {
        status = 'failed';
        return;
      }
    }
    if (teamId) teams.select(teamId);
    await load();
  });

  const createTeam = async (name: string) => {
    const team = await teams.create(name);
    router.go(paths.home(team.id));
  };

  const removeProject = async () => {
    if (!deleting) return;
    removing = true;
    try {
      await api.projects.remove(deleting.id);
      toasts.show(m.common_deleted());
      deleting = null;
      await load();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
    } finally {
      removing = false;
    }
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader>
    <TeamSwitcher onCreateTeam={() => (teamFormOpen = true)} />
    {#snippet actions()}
      {#if canInvite}
        <IconButton label={m.team_invite_to_team()} onclick={() => (inviteOpen = true)}>
          <UserPlus size={20} aria-hidden="true" />
        </IconButton>
      {/if}
      {#if teams.current}
        <Button size="sm" onclick={() => (createOpen = true)} disabled={status !== 'ready'}>
          {m.home_create_project()}
        </Button>
      {/if}
      {#if user}
        <!-- Аватар ведёт в настройки: язык приложения и выход. -->
        <button
          type="button"
          class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full active:bg-divider"
          aria-label={m.settings_title()}
          title={m.settings_title()}
          onclick={() => router.go(paths.settings)}
        >
          <Avatar {user} size={32} />
        </button>
      {/if}
    {/snippet}
  </PageHeader>

  <div class="flex flex-1 flex-col gap-2 px-4 py-3">
    {#if status === 'loading'}
      <Skeleton lines={3} />
    {:else if status === 'failed'}
      <EmptyState title={m.errors_load_failed()}>
        {#snippet action()}
          <Button onclick={load}>{m.common_retry()}</Button>
        {/snippet}
      </EmptyState>
    {:else if !teams.current}
      <EmptyState title={m.home_no_teams()} hint={m.home_no_teams_hint()}>
        {#snippet icon()}
          <Users size={26} aria-hidden="true" />
        {/snippet}
        {#snippet action()}
          <Button onclick={() => (teamFormOpen = true)}>{m.home_create_team()}</Button>
        {/snippet}
      </EmptyState>
    {:else if projects.length === 0}
      <EmptyState title={m.home_no_projects()} hint={m.home_no_projects_hint()}>
        {#snippet icon()}
          <FolderPlus size={26} aria-hidden="true" />
        {/snippet}
        {#snippet action()}
          <Button onclick={() => (createOpen = true)}>{m.home_create_project()}</Button>
        {/snippet}
      </EmptyState>
    {:else}
      {#each projects as project (project.id)}
        <div in:fly={{ y: 8, duration: 180 }}>
          <ProjectCard {project} onOpen={() => router.go(paths.project(project.id))} />
        </div>
      {/each}
    {/if}
  </div>
</div>

<ProjectForm
  open={createOpen}
  teamId={teams.currentId ?? ''}
  onClose={() => (createOpen = false)}
  onSaved={(project) => router.go(paths.project(project.id))}
/>
<PromptSheet
  open={teamFormOpen}
  title={m.home_create_team()}
  label={m.home_new_team_name()}
  maxlength={64}
  submitLabel={m.common_create()}
  onClose={() => (teamFormOpen = false)}
  onSave={createTeam}
/>
<InviteSheet
  open={inviteOpen}
  teamId={teams.current?.id ?? ''}
  onClose={() => (inviteOpen = false)}
/>
<ConfirmDialog
  open={deleting !== null}
  title={m.home_delete_project()}
  message={deleting ? m.home_delete_project_confirm({ name: deleting.name }) : ''}
  confirmLabel={m.common_delete()}
  danger
  loading={removing}
  onConfirm={removeProject}
  onCancel={() => (deleting = null)}
/>
