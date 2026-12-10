<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();
</script>

<!-- Колонка приложения: не шире телефона, на всю высоту; снизу — safe area устройства. -->
<div class="mx-auto flex min-h-[var(--tg-viewport-stable-height,100dvh)] w-full max-w-lg flex-col">
  <main class="flex flex-1 flex-col pb-[calc(env(safe-area-inset-bottom,0px)+16px)]">
    {@render children()}
  </main>
</div>
