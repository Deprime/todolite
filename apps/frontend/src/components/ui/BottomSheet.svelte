<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import X from '@lucide/svelte/icons/x';

  import { dialog } from '../../lib/dialog';
  import { m } from '../../paraglide/messages.js';
  import IconButton from './IconButton.svelte';

  interface Props {
    open: boolean;
    title?: string;
    onClose(): void;
    children: Snippet;
    /** Прижатые к низу кнопки действий. */
    footer?: Snippet;
  }

  let { open, title = '', onClose, children, footer }: Props = $props();
</script>

{#if open}
  <div class="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
    <button
      type="button"
      class="absolute inset-0 h-full w-full cursor-default bg-black/40"
      aria-label={m.common_close()}
      transition:fade={{ duration: 150 }}
      onclick={onClose}
    ></button>
    <div
      class="relative flex max-h-[88dvh] w-full max-w-lg flex-col rounded-t-2xl bg-section shadow-xl sm:rounded-2xl"
      role="dialog"
      aria-modal="true"
      aria-label={title || undefined}
      use:dialog={{ onClose }}
      transition:fly={{ y: 48, duration: 220 }}
    >
      <div class="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-divider" aria-hidden="true"></div>
      <div class="flex min-h-11 items-center pr-2 pl-4">
        {#if title}
          <h2 class="flex-1 py-2 text-base font-semibold">{title}</h2>
        {/if}
        <IconButton label={m.common_close()} onclick={onClose}>
          <X size={20} aria-hidden="true" />
        </IconButton>
      </div>
      <div class="overflow-y-auto px-4 pb-2">
        {@render children()}
      </div>
      {#if footer}
        <div
          class="mt-3 flex gap-2 border-t border-divider px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+12px)]"
        >
          {@render footer()}
        </div>
      {/if}
    </div>
  </div>
{/if}
