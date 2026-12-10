<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import type { ProjectDto, TodoListWithStatsDto } from '@todolite/shared';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import ListPlus from '@lucide/svelte/icons/list-plus';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash from '@lucide/svelte/icons/trash';

  import { paths } from '../lib/router';
  import { format, t } from '../lib/texts';
  import { ApiError, api } from '../services/api';
  import { router } from '../stores/router.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Dropdown from '../components/ui/Dropdown.svelte';
  import Button from '../components/ui/Button.svelte';
  import ConfirmDialog from '../components/ui/ConfirmDialog.svelte';
  import EmptyState from '../components/ui/EmptyState.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';
  import ProjectForm from '../components/projects/ProjectForm.svelte';
  import PromptSheet from '../components/ui/PromptSheet.svelte';
  import Skeleton from '../components/ui/Skeleton.svelte';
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

  onMount(() => void load());

  const menuItems = $derived.by(() => [
    { label: t.home.editProject, icon: Pencil, onSelect: () => (editOpen = true) },
    { label: t.home.deleteProject, icon: Trash, danger: true, onSelect: () => (deleteOpen = true) },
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
      toasts.show(t.common.deleted);
      leave();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : t.errors.unknown);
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
        </span>{/if}{project?.name ?? t.common.loading}
    </h1>
    {#snippet actions()}
      {#if status === 'ready'}
        <Dropdown items={menuItems} label={t.common.moreActions} iconTrigger>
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
      <EmptyState title={t.errors.loadFailed}>
        {#snippet action()}
          <Button onclick={load}>{t.common.retry}</Button>
        {/snippet}
      </EmptyState>
    {:else if lists.length === 0}
      <EmptyState title={t.home.noLists} hint={t.home.noListsHint}>
        {#snippet icon()}
          <ListPlus size={26} aria-hidden="true" />
        {/snippet}
        {#snippet action()}
          <Button onclick={() => (createOpen = true)}>{t.list.createList}</Button>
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
          {t.list.createList}
        </Button>
      </div>
    {/if}
  </div>
</div>

<PromptSheet
  open={createOpen}
  title={t.list.createList}
  label={t.list.newListName}
  submitLabel={t.common.create}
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
<ConfirmDialog
  open={deleteOpen}
  title={t.home.deleteProject}
  message={project ? format(t.home.deleteProjectConfirm, { name: project.name }) : ''}
  confirmLabel={t.common.delete}
  danger
  loading={removing}
  onConfirm={removeProject}
  onCancel={() => (deleteOpen = false)}
/>
