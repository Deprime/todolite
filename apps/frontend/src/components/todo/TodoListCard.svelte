<script lang="ts">
  import type { TodoListWithStatsDto } from '@todolite/shared';
  import Link from '@lucide/svelte/icons/link';

  import { m } from '../../paraglide/messages.js';
  import ProgressBar from '../ui/ProgressBar.svelte';

  interface Props {
    list: TodoListWithStatsDto;
    /** Список опубликован: есть действующая публичная ссылка. */
    shared?: boolean;
    onOpen(): void;
  }

  let { list, shared = false, onOpen }: Props = $props();
</script>

<button
  type="button"
  class="flex w-full items-center gap-3 rounded-xl bg-section px-3 py-3 text-left transition-colors duration-150 active:bg-surface"
  onclick={onOpen}
>
  <span class="min-w-0 flex-1">
    <span class="flex items-center gap-1.5">
      <span class="truncate text-sm/snug font-semibold">{list.title}</span>
      {#if shared}
        <span
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface text-muted"
          title={m.list_published()}
          aria-label={m.list_published()}
        >
          <Link size={13} aria-hidden="true" />
        </span>
      {/if}
    </span>
    <span class="mt-2 block">
      <ProgressBar value={list.progress.percent} label={list.title} />
    </span>
  </span>
  <span class="shrink-0 text-sm font-semibold tabular-nums">
    {list.progress.done}
    <span class="font-normal text-muted">{m.common_of()} {list.progress.total}</span>
  </span>
</button>
