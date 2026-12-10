<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Inbox from '@lucide/svelte/icons/inbox';
  import Link from '@lucide/svelte/icons/link';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Share2 from '@lucide/svelte/icons/share-2';
  import Trash from '@lucide/svelte/icons/trash';
  import { computeProgress } from '@todolite/shared/utils';

  import { sortable } from '../features/sort/sortable';
  import { paths } from '../lib/router';
  import { format, t } from '../lib/texts';
  import { ApiError } from '../services/api';
  import { telegram } from '../services/telegram';
  import { router } from '../stores/router.svelte';
  import { toasts } from '../stores/toast.svelte';
  import { todoList } from '../stores/todo-list.svelte';
  import Dropdown from '../components/ui/Dropdown.svelte';
  import Button from '../components/ui/Button.svelte';
  import ConfirmDialog from '../components/ui/ConfirmDialog.svelte';
  import EmptyState from '../components/ui/EmptyState.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';
  import ProgressBar from '../components/ui/ProgressBar.svelte';
  import PromptSheet from '../components/ui/PromptSheet.svelte';
  import Skeleton from '../components/ui/Skeleton.svelte';
  import LinksSheet from '../components/todo/LinksSheet.svelte';
  import ShareSheet from '../components/todo/ShareSheet.svelte';
  import TodoItem from '../components/todo/TodoItem.svelte';
  import TodoItemCreate from '../components/todo/TodoItemCreate.svelte';

  interface Props {
    listId: string;
  }

  let { listId }: Props = $props();

  let shareOpen = $state(false);
  let linksOpen = $state(false);
  let renameOpen = $state(false);
  let deleteOpen = $state(false);
  let deleting = $state(false);
  let dragging = $state(false);

  const detail = $derived(todoList.detail);
  const ready = $derived(todoList.status === 'ready' && detail !== null);
  const progress = $derived(
    detail ? computeProgress(detail.items.map((item) => item.status)) : null,
  );
  const deleteMessage = $derived(
    detail ? format(t.home.deleteListConfirm, { name: detail.list.title }) : '',
  );

  onMount(() => {
    void todoList.open(listId);
    return () => todoList.close();
  });

  // Список удалили или доступ к команде потерян: негде редактировать, возвращаемся.
  $effect(() => {
    if (todoList.status !== 'gone') return;
    toasts.error(todoList.goneMessage);
    if (!router.back()) router.go(paths.root);
  });

  const menuItems = $derived.by(() => [
    { label: t.common.rename, icon: Pencil, onSelect: () => (renameOpen = true) },
    { label: t.share.linksTitle, icon: Link, onSelect: () => (linksOpen = true) },
    { label: t.common.delete, icon: Trash, danger: true, onSelect: () => (deleteOpen = true) },
  ]);

  const leave = () => {
    if (!router.back()) router.go(paths.root);
  };

  const removeList = async () => {
    deleting = true;
    try {
      await todoList.removeList();
      deleteOpen = false;
      toasts.show(t.common.deleted);
      leave();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : t.errors.unknown);
    } finally {
      deleting = false;
    }
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader>
    <div class="min-w-0 flex-1 px-2">
      <!-- Длинное название переносится на вторую строку, а не обрезается кнопками справа. -->
      <h1 class="line-clamp-2 text-lg leading-tight font-semibold break-words">
        {detail?.list.title ?? t.common.loading}
      </h1>
      <p class="flex items-center gap-1.5 text-xs text-muted">
        <span
          class="h-2 w-2 shrink-0 rounded-full"
          style:background-color={detail?.project.color}
          aria-hidden="true"
        ></span>
        <span class="truncate">{detail?.project.title}</span>
        {#if progress && progress.total > 0}
          <span class="shrink-0 tabular-nums">
            {progress.done}
            {t.common.of}
            {progress.total}
          </span>
        {/if}
      </p>
      {#if progress && progress.total > 0}
        <ProgressBar value={progress.percent} class="mt-2" label={detail?.list.title} />
      {/if}
    </div>
    {#snippet actions()}
      {#if ready}
        <Button size="sm" onclick={() => (shareOpen = true)}>
          <Share2 size={16} aria-hidden="true" />
          {t.list.share}
        </Button>
        <Dropdown items={menuItems} label={t.common.moreActions} iconTrigger>
          <Ellipsis size={20} aria-hidden="true" />
        </Dropdown>
      {/if}
    {/snippet}
  </PageHeader>

  <div
    class="flex flex-1 flex-col px-4 pt-3"
    use:sortable={{
      onDrop: (ids) => todoList.reorder(ids),
      onStart: () => {
        dragging = true;
        todoList.hold();
      },
      onEnd: () => {
        dragging = false;
        todoList.release();
      },
      onMove: () => telegram.haptic.select(),
      enabled: ready,
    }}
  >
    {#if todoList.status === 'loading'}
      <Skeleton lines={4} />
    {:else if todoList.status === 'failed'}
      <EmptyState title={t.errors.loadFailed}>
        {#snippet action()}
          <Button onclick={() => todoList.refresh()}>{t.common.retry}</Button>
        {/snippet}
      </EmptyState>
    {:else if detail}
      {#if detail.items.length === 0}
        <EmptyState title={t.list.empty} hint={t.list.emptyHint}>
          {#snippet icon()}
            <Inbox size={26} aria-hidden="true" />
          {/snippet}
        </EmptyState>
      {:else}
        <ul
          class="flex flex-col gap-1 {dragging ? 'select-none' : ''}"
          aria-label={detail.list.title}
        >
          {#each detail.items as item (item.id)}
            <li in:fly={{ y: 10, duration: 180 }}>
              <TodoItem
                {item}
                sortable
                disabled={!ready}
                onToggle={(task) => todoList.setStatus(task)}
                onRename={(task, title) => todoList.renameItem(task, title)}
                onDelete={(task) => todoList.deleteItem(task)}
              />
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>

  {#if ready}
    <div class="mx-auto w-full max-w-lg px-4">
      <TodoItemCreate
        count={detail?.items.length ?? 0}
        onAdd={(title) => todoList.addItem(title)}
      />
    </div>
  {/if}
</div>

<ShareSheet
  open={shareOpen}
  {listId}
  firstPublication={detail?.isShared === false}
  onClose={() => (shareOpen = false)}
/>
<LinksSheet
  open={linksOpen}
  {listId}
  canRevoke={detail?.role === 'owner'}
  onClose={() => (linksOpen = false)}
  onChanged={() => void todoList.refresh()}
/>
<PromptSheet
  open={renameOpen}
  title={t.list.rename}
  label={t.common.name}
  value={detail?.list.title}
  onClose={() => (renameOpen = false)}
  onSave={(title) => todoList.renameList(title)}
/>
<ConfirmDialog
  open={deleteOpen}
  title={t.list.delete}
  message={deleteMessage}
  confirmLabel={t.common.delete}
  danger
  loading={deleting}
  onConfirm={removeList}
  onCancel={() => (deleteOpen = false)}
/>
