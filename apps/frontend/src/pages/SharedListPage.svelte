<script lang="ts">
  import { onMount } from 'svelte';
  import type { SharedListDto } from '@todolite/shared';
  import { LIST_POLL_INTERVAL_MS } from '@todolite/shared/constants';
  import { computeProgress } from '@todolite/shared/utils';
  import Eye from '@lucide/svelte/icons/eye';
  import Lock from '@lucide/svelte/icons/lock';
  import Trash from '@lucide/svelte/icons/trash';

  import { paths } from '../lib/router';
  import { m } from '../paraglide/messages.js';
  import { ApiError, api } from '../services/api';
  import { Poller } from '../services/polling';
  import { router } from '../stores/router.svelte';
  import { session } from '../stores/session.svelte';
  import Button from '../components/ui/Button.svelte';
  import EmptyState from '../components/ui/EmptyState.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';
  import ProgressBar from '../components/ui/ProgressBar.svelte';
  import Skeleton from '../components/ui/Skeleton.svelte';
  import TodoStatusCheckbox from '../components/todo/TodoStatusCheckbox.svelte';

  interface Props {
    /** Токен из `?startapp=list_<token>` — ссылки под опубликованным сообщением. */
    token: string;
  }

  let { token }: Props = $props();

  let data = $state<SharedListDto | null>(null);
  let status = $state<'loading' | 'ready' | 'invalid' | 'failed'>('loading');

  const progress = $derived(
    data?.mode === 'active' ? computeProgress(data.items.map((item) => item.status)) : null,
  );

  /** Заголовок шапки: название списка или причина, почему его показать нельзя. */
  const title = $derived.by(() => {
    if (data?.list) return data.list.title;
    if (data?.mode === 'revoked') return m.shared_revoked();
    if (data?.mode === 'deleted') return m.shared_deleted();
    if (status === 'invalid') return m.shared_invalid();
    if (status === 'failed') return m.errors_load_failed();
    return m.common_loading();
  });

  const refresh = async (): Promise<void> => {
    try {
      const result = await api.shared.list(token);
      // Тот, кто и так участвует в команде, попадает в полный список, а не в режим чтения.
      if (result.mode === 'active' && result.memberListId && session.status === 'authenticated') {
        router.replace(paths.list(result.memberListId));
        return;
      }
      data = result;
      status = 'ready';
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) status = 'invalid';
      // Сбой сети или временная ошибка: показанное состояние остаётся до следующего poll.
      else if (!(error instanceof ApiError) && status === 'loading') status = 'failed';
    }
  };

  // Опубликованный список обновляется так же, как и у участников команды — пока открыт.
  const poller = new Poller({ intervalMs: LIST_POLL_INTERVAL_MS, fetch: refresh });

  onMount(() => {
    poller.start();
    return () => poller.stop();
  });
</script>

<div class="flex flex-1 flex-col">
  <PageHeader>
    <div class="min-w-0 flex-1 px-2">
      <p class="flex items-center gap-1.5 text-xs text-muted">
        <Eye size={14} aria-hidden="true" />
        {m.shared_readonly()}
      </p>
      <h1 class="truncate text-lg font-semibold">{title}</h1>
    </div>
  </PageHeader>

  <div class="flex flex-1 flex-col gap-2 px-4 py-3">
    {#if status === 'loading'}
      <Skeleton lines={4} />
    {:else if status === 'invalid'}
      <EmptyState title={m.shared_invalid()} hint={m.shared_invalid_hint()} />
    {:else if status === 'failed'}
      <EmptyState title={m.errors_load_failed()}>
        {#snippet action()}
          <Button onclick={refresh}>{m.common_retry()}</Button>
        {/snippet}
      </EmptyState>
    {:else if data?.mode === 'revoked'}
      <EmptyState title={m.shared_revoked()} hint={m.shared_revoked_hint()}>
        {#snippet icon()}
          <Lock size={26} aria-hidden="true" />
        {/snippet}
      </EmptyState>
    {:else if data?.mode === 'deleted'}
      <EmptyState title={m.shared_deleted()}>
        {#snippet icon()}
          <Trash size={26} aria-hidden="true" />
        {/snippet}
      </EmptyState>
    {:else if data?.list && progress}
      <div class="rounded-xl bg-section px-3 py-3">
        <p class="truncate text-xs text-muted">{data.list.projectTitle}</p>
        <div class="mt-2 flex items-center gap-3">
          <ProgressBar value={progress.percent} class="flex-1" label={data.list.title} />
          <span class="shrink-0 text-sm font-semibold tabular-nums">
            {progress.done}
            <span class="font-normal text-muted">{m.common_of()} {progress.total}</span>
          </span>
        </div>
      </div>

      {#if data.items.length === 0}
        <p class="px-1 py-6 text-center text-sm text-muted">{m.list_empty()}</p>
      {:else}
        <!-- Управляющих элементов нет: только статусы и текст задач. -->
        <ul class="flex flex-col gap-1" aria-label={data.list.title}>
          {#each data.items as item, index (index)}
            <li
              class="flex items-center gap-1 rounded-xl bg-section py-0.5 pr-0.5 pl-3 text-sm/snug break-words {item.status ===
              'done'
                ? 'text-muted line-through'
                : ''}"
            >
              <span class="min-w-0 flex-1 py-2">{item.title}</span>
              <TodoStatusCheckbox status={item.status} readonly />
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
</div>
