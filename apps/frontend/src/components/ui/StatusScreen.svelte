<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    icon?: Snippet;
    title: string;
    hint?: string;
    action?: Snippet;
    /** Мелкая строка под подсказкой: пояснение для разработчика, которого нет в production. */
    note?: string;
  }

  let { icon, title, hint, action, note }: Props = $props();
</script>

<!-- Экран целиком: загрузка, недоступность сервера, истёкшая авторизация. -->
<div class="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
  {#if icon}
    <div
      class="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-surface text-muted"
      aria-hidden="true"
    >
      {@render icon()}
    </div>
  {/if}
  <h1 class="text-lg font-semibold">{title}</h1>
  {#if hint}
    <p class="mt-2 max-w-xs text-sm text-muted">{hint}</p>
  {/if}
  {#if note}
    <p class="mt-6 max-w-xs text-xs/snug text-hint">{note}</p>
  {/if}
  {#if action}
    <div class="mt-6 flex w-full max-w-xs flex-col gap-2">
      {@render action()}
    </div>
  {/if}
</div>
