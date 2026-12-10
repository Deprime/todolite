<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fade, scale } from 'svelte/transition';
  import X from '@lucide/svelte/icons/x';

  import { dialog } from '../../lib/dialog';
  import { m } from '../../paraglide/messages.js';
  import IconButton from './IconButton.svelte';

  interface Props {
    open: boolean;
    /** Заголовок; если его нет, диалог должен иметь aria-label у содержимого. */
    title?: string;
    onClose(): void;
    children: Snippet;
    /** Кнопки действий внизу. */
    footer?: Snippet;
  }

  let { open, title = '', onClose, children, footer }: Props = $props();
</script>

{#if open}
  <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
    <!-- Кнопка на весь экран вместо кликабельного div: доступна с клавиатуры и программ чтения. -->
    <button
      type="button"
      class="absolute inset-0 h-full w-full cursor-default bg-black/40"
      aria-label={m.common_close()}
      transition:fade={{ duration: 150 }}
      onclick={onClose}
    ></button>
    <div
      class="relative w-full max-w-sm rounded-2xl bg-section p-4 shadow-xl"
      role="dialog"
      aria-modal="true"
      aria-label={title || undefined}
      use:dialog={{ onClose }}
      transition:scale={{ start: 0.96, duration: 160 }}
    >
      {#if title}
        <h2 class="mb-3 pr-10 text-base font-semibold">{title}</h2>
        <IconButton label={m.common_close()} onclick={onClose} class="absolute top-2 right-2">
          <X size={20} aria-hidden="true" />
        </IconButton>
      {/if}
      <div class="text-sm/snug">
        {@render children()}
      </div>
      {#if footer}
        <div class="mt-4 flex justify-end gap-2">
          {@render footer()}
        </div>
      {/if}
    </div>
  </div>
{/if}
