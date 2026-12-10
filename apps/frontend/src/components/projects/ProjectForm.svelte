<script lang="ts">
  import type { ProjectColor, ProjectDto, ProjectIcon } from '@todolite/shared';
  import {
    DEFAULT_PROJECT_COLOR,
    MAX_PROJECT_DESCRIPTION_LENGTH,
    MAX_TITLE_LENGTH,
    PROJECT_COLORS,
    PROJECT_ICONS,
  } from '@todolite/shared/constants';
  import { normalizeSingleLine } from '@todolite/shared/utils';
  import Check from '@lucide/svelte/icons/check';

  import { t } from '../../lib/texts';
  import { ApiError, api } from '../../services/api';
  import BottomSheet from '../ui/BottomSheet.svelte';
  import Button from '../ui/Button.svelte';
  import Input from '../ui/Input.svelte';

  interface Props {
    open: boolean;
    teamId: string;
    /** Редактируемый проект; без него создаётся новый. */
    project?: ProjectDto | null;
    onClose(): void;
    onSaved(project: ProjectDto): void;
  }

  let { open, teamId, project = null, onClose, onSaved }: Props = $props();

  let name = $state('');
  let description = $state('');
  let color = $state<ProjectColor>(DEFAULT_PROJECT_COLOR);
  let icon = $state<ProjectIcon | null>(null);
  let error = $state<string | null>(null);
  let saving = $state(false);

  // Каждое открытие начинается со значений проекта (или с пустой формы).
  $effect(() => {
    if (open) {
      name = project?.name ?? '';
      description = project?.description ?? '';
      color = project?.color ?? DEFAULT_PROJECT_COLOR;
      icon = project?.icon ?? null;
      error = null;
      saving = false;
    }
  });

  const save = async () => {
    const title = normalizeSingleLine(name);
    if (!title || saving) return;
    saving = true;
    error = null;
    const input = {
      name: title,
      description: description.trim() || null,
      color,
      icon,
    };
    try {
      const result = project
        ? await api.projects.update(project.id, input)
        : await api.teams.createProject(teamId, input);
      onSaved(result.project);
      onClose();
    } catch (caught) {
      error = caught instanceof ApiError ? caught.message : t.errors.unknown;
    } finally {
      saving = false;
    }
  };
</script>

<BottomSheet {open} title={project ? t.home.editProject : t.home.createProject} {onClose}>
  <form
    id="project-form"
    class="space-y-4"
    onsubmit={(event) => {
      event.preventDefault();
      void save();
    }}
  >
    <Input bind:value={name} label={t.common.name} maxlength={MAX_TITLE_LENGTH} {error} autofocus />
    <div>
      <label class="mb-1 block text-xs font-medium text-muted" for="project-description">
        {t.home.projectDescription} ({t.common.optional})
      </label>
      <textarea
        id="project-description"
        bind:value={description}
        maxlength={MAX_PROJECT_DESCRIPTION_LENGTH}
        rows="2"
        class="w-full resize-none rounded-xl bg-surface px-3 py-2.5 text-xs/snug outline-none focus:ring-2 focus:ring-btn/40"
      ></textarea>
    </div>

    <div>
      <p class="mb-1.5 text-xs font-medium text-muted">{t.home.projectColor}</p>
      <div class="flex flex-wrap gap-2" role="radiogroup" aria-label={t.home.projectColor}>
        {#each PROJECT_COLORS as option (option)}
          <button
            type="button"
            role="radio"
            aria-checked={color === option}
            aria-label={`${t.home.projectColor} ${option}`}
            class="flex h-9 w-9 items-center justify-center rounded-full transition-transform duration-150 active:scale-90"
            style:background-color={option}
            onclick={() => (color = option)}
          >
            {#if color === option}
              <Check size={18} strokeWidth={3} class="text-white" aria-hidden="true" />
            {/if}
          </button>
        {/each}
      </div>
    </div>

    <div>
      <p class="mb-1.5 text-xs font-medium text-muted">{t.home.projectIcon}</p>
      <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t.home.projectIcon}>
        {#each PROJECT_ICONS as option (option)}
          <button
            type="button"
            role="radio"
            aria-checked={icon === option}
            aria-label={`${t.home.projectIcon} ${option}`}
            class="flex h-10 w-10 items-center justify-center rounded-xl text-xl transition-colors duration-150 {icon ===
            option
              ? 'bg-divider'
              : 'bg-surface'}"
            onclick={() => (icon = icon === option ? null : option)}
          >
            {option}
          </button>
        {/each}
      </div>
    </div>
  </form>
  {#snippet footer()}
    <Button block type="submit" form="project-form" loading={saving} disabled={!name.trim()}>
      {t.common.save}
    </Button>
  {/snippet}
</BottomSheet>
