<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    hint?: string;
    icon?: Snippet;
    action?: Snippet;
  }

  let { title, hint, icon, action }: Props = $props();
</script>

<div class="flex flex-col items-center px-6 py-12 text-center">
  {#if icon}
    <div
      class="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-surface text-muted"
      aria-hidden="true"
    >
      {@render icon()}
    </div>
  {/if}
  <p class="text-base font-semibold">{title}</p>
  {#if hint}
    <p class="mt-1 max-w-xs text-sm text-muted">{hint}</p>
  {/if}
  {#if action}
    <div class="mt-5">
      {@render action()}
    </div>
  {/if}
</div>
