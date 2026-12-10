<script lang="ts">
  import type { ProjectWithStatsDto } from '@todolite/shared';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';

  import { plural, t } from '../../lib/texts';
  import ProgressBar from '../ui/ProgressBar.svelte';

  interface Props {
    project: ProjectWithStatsDto;
    onOpen(): void;
  }

  let { project, onOpen }: Props = $props();

  const stats = $derived(project.stats);
</script>

<button
  type="button"
  class="flex w-full items-center gap-3 rounded-xl bg-section px-3 py-3 text-left transition-colors duration-150 active:bg-surface"
  onclick={onOpen}
>
  <span
    class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl"
    style:background-color="{project.color}26"
    aria-hidden="true"
  >
    {project.icon ?? '📁'}
  </span>
  <span class="min-w-0 flex-1">
    <span class="block truncate text-xs/snug font-semibold">{project.name}</span>
    <span class="mt-0.5 block text-xs text-muted">
      {stats.listsCount}
      {plural(stats.listsCount, t.home.lists)}
    </span>
    <ProgressBar value={stats.progress.percent} label={project.name} class="mt-2" />
  </span>
  <span class="shrink-0 text-right">
    <span class="block text-sm font-semibold">{stats.progress.done}</span>
    <span class="block text-xs text-muted">{t.common.of} {stats.progress.total}</span>
  </span>
  <ChevronRight size={18} class="shrink-0 text-hint" aria-hidden="true" />
</button>
