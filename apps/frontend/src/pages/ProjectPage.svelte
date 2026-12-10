<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import type { ProjectDto, TodoListWithStatsDto } from '@todolite/shared';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import ListPlus from '@lucide/svelte/icons/list-plus';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash from '@lucide/svelte/icons/trash';
  import UserPlus from '@lucide/svelte/icons/user-plus';

  import { paths } from '../lib/router';
  import { m } from '../paraglide/messages.js';
  import { ApiError, api } from '../services/api';
  import { router } from '../stores/router.svelte';
  import { teams } from '../stores/teams.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Dropdown from '../components/ui/Dropdown.svelte';
  import Button from '../components/ui/Button.svelte';
  import ConfirmDialog from '../components/ui/ConfirmDialog.svelte';
  import EmptyState from '../components/ui/EmptyState.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';
  import ProjectForm from '../components/projects/ProjectForm.svelte';
  import PromptSheet from '../components/ui/PromptSheet.svelte';
  import Skeleton from '../components/ui/Skeleton.svelte';
  import InviteSheet from '../components/teams/InviteSheet.svelte';
  import TodoListCard from '../components/todo/TodoListCard.svelte';

  interface Props {
    projectId: string;
  }

  let { projectId }: Props = $props();

  let project = $state<ProjectDto | null>(null);
  let lists = $state<TodoListWithStatsDto[]>([]);
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let createOpen = $state(false);
  let editOpen = $state(false);
  let deleteOpen = $state(false);
  let inviteOpen = $state(false);
  let removing = $state(false);

  const load = async (): Promise<void> => {
    try {
      const [detail, projectLists] = await Promise.all([
        api.projects.get(projectId),
        api.projects.lists(projectId),
      ]);
      project = detail.project;
      lists = projectLists.lists;
      status = 'ready';
    } catch {
      status = 'failed';
    }
  };

  onMount(() => {
    void load();
    // Роль пользователя известна из списка его команд; по прямой ссылке он ещё не загружен.
    // Без него пункт приглашения просто не показывается — страница загружается как обычно.
    if (!teams.loaded) void teams.load().catch(() => undefined);
  });

  // Приглашают в команду целиком, и только владелец: участнику пункт достался бы с ошибкой.
  const team = $derived(teams.teams.find((candidate) => candidate.id === project?.teamId));
  const canInvite = $derived(team?.role === 'owner' && !team.isPersonal);

  const menuItems = $derived.by(() => [
    ...(canInvite
      ? [{ label: m.team_invite_to_team(), icon: UserPlus, onSelect: () => (inviteOpen = true) }]
      : []),
    { label: m.home_edit_project(), icon: Pencil, onSelect: () => (editOpen = true) },
    {
      label: m.home_delete_project(),
      icon: Trash,
      danger: true,
      onSelect: () => (deleteOpen = true),
    },
  ]);

  const leave = () => {
    if (!router.back() && project) router.go(paths.home(project.teamId));
  };

  const createList = async (title: string) => {
    const { list } = await api.projects.createList(projectId, title);
    router.go(paths.list(list.id));
  };

  const removeProject = async () => {
    removing = true;
    try {
      await api.projects.remove(projectId);
      deleteOpen = false;
      toasts.show(m.common_deleted());
      leave();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
    } finally {
      removing = false;
    }
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader>
    <h1 class="truncate px-2 text-lg font-semibold">
      {#if project?.icon}<span class="mr-1.5" aria-hidden="true">
          {project.icon}
        </span>{/if}{project?.name ?? m.common_loading()}
    </h1>
    {#snippet actions()}
      {#if status === 'ready'}
        <Dropdown items={menuItems} label={m.common_more_actions()} iconTrigger>
          <Ellipsis size={20} aria-hidden="true" />
        </Dropdown>
      {/if}
    {/snippet}
  </PageHeader>

  <div class="flex flex-1 flex-col gap-2 px-4 py-3">
    {#if project?.description}
      <p class="px-1 pb-1 text-sm text-muted">{project.description}</p>
    {/if}

    {#if status === 'loading'}
      <Skeleton lines={3} />
    {:else if status === 'failed'}
      <EmptyState title={m.errors_load_failed()}>
        {#snippet action()}
          <Button onclick={load}>{m.common_retry()}</Button>
        {/snippet}
      </EmptyState>
    {:else if lists.length === 0}
      <EmptyState title={m.home_no_lists()} hint={m.home_no_lists_hint()}>
        {#snippet icon()}
          <ListPlus size={26} aria-hidden="true" />
        {/snippet}
        {#snippet action()}
          <Button onclick={() => (createOpen = true)}>{m.list_create_list()}</Button>
        {/snippet}
      </EmptyState>
    {:else}
      {#each lists as list (list.id)}
        <div in:fly={{ y: 8, duration: 180 }}>
          <TodoListCard {list} onOpen={() => router.go(paths.list(list.id))} />
        </div>
      {/each}
    {/if}

    {#if status === 'ready' && lists.length > 0}
      <div class="pt-1">
        <Button block variant="secondary" onclick={() => (createOpen = true)}>
          {m.list_create_list()}
        </Button>
      </div>
    {/if}
  </div>
</div>

<PromptSheet
  open={createOpen}
  title={m.list_create_list()}
  label={m.list_new_list_name()}
  submitLabel={m.common_create()}
  onClose={() => (createOpen = false)}
  onSave={createList}
/>
<ProjectForm
  open={editOpen}
  teamId={project?.teamId ?? ''}
  {project}
  onClose={() => (editOpen = false)}
  onSaved={(saved) => (project = saved)}
/>
<InviteSheet
  open={inviteOpen}
  teamId={project?.teamId ?? ''}
  onClose={() => (inviteOpen = false)}
/>
<ConfirmDialog
  open={deleteOpen}
  title={m.home_delete_project()}
  message={project ? m.home_delete_project_confirm({ name: project.name }) : ''}
  confirmLabel={m.common_delete()}
  danger
  loading={removing}
  onConfirm={removeProject}
  onCancel={() => (deleteOpen = false)}
/>
