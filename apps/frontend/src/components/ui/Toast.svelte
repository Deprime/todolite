<script lang="ts">
  import { fly } from 'svelte/transition';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Info from '@lucide/svelte/icons/info';

  import { toasts } from '../../stores/toast.svelte';

  /** Все активные уведомления; нажатие убирает уведомление. */
</script>

<div
  class="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+16px)] z-[60] flex flex-col items-center gap-2 px-4"
  aria-live="polite"
>
  {#each toasts.items as toast (toast.id)}
    <button
      type="button"
      class="pointer-events-auto flex max-w-md items-start gap-2 rounded-xl bg-ink px-4 py-2.5 text-left text-sm text-canvas shadow-lg"
      transition:fly={{ y: 16, duration: 180 }}
      onclick={() => toasts.dismiss(toast.id)}
    >
      <span class="mt-0.5 shrink-0" aria-hidden="true">
        {#if toast.kind === 'success'}
          <CircleCheck size={16} class="text-done" />
        {:else if toast.kind === 'error'}
          <CircleX size={16} class="text-progress" />
        {:else}
          <Info size={16} />
        {/if}
      </span>
      <span>{toast.message}</span>
    </button>
  {/each}
</div>
