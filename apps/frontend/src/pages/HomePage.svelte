<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import type { ProjectWithStatsDto } from '@todolite/shared';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Users from '@lucide/svelte/icons/users';

  import { paths } from '../lib/router';
  import { format, t } from '../lib/texts';
  import { ApiError, api } from '../services/api';
  import { router } from '../stores/router.svelte';
  import { teams } from '../stores/teams.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Button from '../components/ui/Button.svelte';
  import ConfirmDialog from '../components/ui/ConfirmDialog.svelte';
  import EmptyState from '../components/ui/EmptyState.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';
  import ProjectCard from '../components/projects/ProjectCard.svelte';
  import ProjectForm from '../components/projects/ProjectForm.svelte';
  import PromptSheet from '../components/ui/PromptSheet.svelte';
  import Skeleton from '../components/ui/Skeleton.svelte';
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
  let deleting = $state<ProjectWithStatsDto | null>(null);
  let removing = $state(false);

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
      toasts.show(t.common.deleted);
      deleting = null;
      await load();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : t.errors.unknown);
    } finally {
      removing = false;
    }
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader>
    <TeamSwitcher onCreateTeam={() => (teamFormOpen = true)} />
    {#snippet actions()}
      {#if teams.current}
        <Button size="sm" onclick={() => (createOpen = true)} disabled={status !== 'ready'}>
          {t.home.createProject}
        </Button>
      {/if}
    {/snippet}
  </PageHeader>

  <div class="flex flex-1 flex-col gap-2 px-4 py-3">
    {#if status === 'loading'}
      <Skeleton lines={3} />
    {:else if status === 'failed'}
      <EmptyState title={t.errors.loadFailed}>
        {#snippet action()}
          <Button onclick={load}>{t.common.retry}</Button>
        {/snippet}
      </EmptyState>
    {:else if !teams.current}
      <EmptyState title={t.home.noTeams} hint={t.home.noTeamsHint}>
        {#snippet icon()}
          <Users size={26} aria-hidden="true" />
        {/snippet}
        {#snippet action()}
          <Button onclick={() => (teamFormOpen = true)}>{t.home.createTeam}</Button>
        {/snippet}
      </EmptyState>
    {:else if projects.length === 0}
      <EmptyState title={t.home.noProjects} hint={t.home.noProjectsHint}>
        {#snippet icon()}
          <FolderPlus size={26} aria-hidden="true" />
        {/snippet}
        {#snippet action()}
          <Button onclick={() => (createOpen = true)}>{t.home.createProject}</Button>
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
  title={t.home.createTeam}
  label={t.home.newTeamName}
  maxlength={64}
  submitLabel={t.common.create}
  onClose={() => (teamFormOpen = false)}
  onSave={createTeam}
/>
<ConfirmDialog
  open={deleting !== null}
  title={t.home.deleteProject}
  message={deleting ? format(t.home.deleteProjectConfirm, { name: deleting.name }) : ''}
  confirmLabel={t.common.delete}
  danger
  loading={removing}
  onConfirm={removeProject}
  onCancel={() => (deleting = null)}
/>
