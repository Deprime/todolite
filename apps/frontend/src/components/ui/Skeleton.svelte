<script lang="ts">
  interface Props {
    /** Количество строк-заглушек. */
    lines?: number;
    class?: string;
  }

  let { lines = 3, class: className = '' }: Props = $props();
</script>

<div class="animate-pulse space-y-2 {className}" aria-hidden="true">
  {#each { length: lines } as _, index (index)}
    <div class="h-[60px] rounded-xl bg-surface"></div>
  {/each}
</div>
