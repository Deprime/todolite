<script lang="ts">
  import type { TodoStatus } from '@todolite/shared';
  import Check from '@lucide/svelte/icons/check';
  import Clock from '@lucide/svelte/icons/clock';

  import { m } from '../../paraglide/messages.js';

  interface Props {
    status: TodoStatus;
    /** Нажатие переключает статус циклически. */
    onclick?: () => void;
    disabled?: boolean;
    /** Только индикатор без кнопки: для публичного доступа по ссылке. */
    readonly?: boolean;
  }

  let { status, onclick, disabled = false, readonly = false }: Props = $props();

  // Сообщения нельзя выбирать по вычисленному ключу (`m[key]`): компилятор видит только явные обращения.
  const STATUS_LABELS: Record<TodoStatus, () => string> = {
    default: () => m.list_status_default(),
    in_progress: () => m.list_status_in_progress(),
    done: () => m.list_status_done(),
  };

  const statusLabel = $derived(STATUS_LABELS[status]());
  const actionLabel = $derived(m.list_set_status({ status: statusLabel }));
</script>

{#snippet mark()}
  {#if status === 'done'}
    <span class="flex h-6 w-6 items-center justify-center rounded-md bg-done text-white">
      <Check size={17} strokeWidth={3} />
    </span>
  {:else if status === 'in_progress'}
    <Clock class="text-progress" size={24} strokeWidth={2.5} />
  {:else}
    <span class="h-6 w-6 rounded-md border-2 border-hint"></span>
  {/if}
{/snippet}

{#if readonly}
  <span
    class="inline-flex h-10 w-10 shrink-0 items-center justify-center"
    role="img"
    aria-label={statusLabel}
  >
    {@render mark()}
  </span>
{:else}
  <button
    type="button"
    class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors duration-150 active:bg-surface disabled:pointer-events-none disabled:opacity-40"
    aria-label={actionLabel}
    {disabled}
    {onclick}
  >
    {@render mark()}
  </button>
{/if}
