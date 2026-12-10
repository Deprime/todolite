<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Check from '@lucide/svelte/icons/check';
  import Plus from '@lucide/svelte/icons/plus';
  import Settings from '@lucide/svelte/icons/settings';

  import { paths } from '../../lib/router';
  import { t } from '../../lib/texts';
  import { router } from '../../stores/router.svelte';
  import { teams } from '../../stores/teams.svelte';
  import Dropdown, { type DropdownItem } from '../ui/Dropdown.svelte';

  interface Props {
    /** Открыть форму создания команды. */
    onCreateTeam(): void;
  }

  let { onCreateTeam }: Props = $props();

  const items = $derived.by(() => {
    const list: DropdownItem[] = teams.teams.map((team) => ({
      label: team.name,
      icon: team.id === teams.currentId ? Check : undefined,
      onSelect: () => router.go(paths.home(team.id)),
    }));
    const current = teams.current;
    if (current && !current.isPersonal) {
      list.push({
        label: t.home.teamSettings,
        icon: Settings,
        onSelect: () => router.go(paths.teamSettings(current.id)),
      });
    }
    return [...list, { label: t.home.createTeam, icon: Plus, onSelect: onCreateTeam }];
  });
</script>

<Dropdown {items} label={t.home.screenTitle} align="left">
  <span class="flex min-w-0 items-center gap-1 px-2 py-1">
    <span class="truncate text-lg font-semibold">{teams.current?.name ?? t.app.name}</span>
    <ChevronDown size={18} class="shrink-0 text-muted" aria-hidden="true" />
  </span>
</Dropdown>
