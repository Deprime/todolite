<script lang="ts">
  import type { Snippet } from 'svelte';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';

  import { t } from '../../lib/texts';
  import { router } from '../../stores/router.svelte';
  import { telegram } from '../../services/telegram';
  import IconButton from './IconButton.svelte';

  interface Props {
    /** Видимый заголовок; пустой, если слева стоит переключатель команд. */
    title?: string;
    /** Контент заголовка (название, счётчик, прогресс). */
    children?: Snippet;
    /** Кнопки справа. */
    actions?: Snippet;
    /** Кнопка «Назад» в шапке. Внутри Telegram её показывает сам клиент. */
    forceBack?: boolean;
  }

  let { title = '', children, actions, forceBack = false }: Props = $props();

  // An in-app arrow is for the browser; Telegram has its own BackButton in the header.
  const showBack = $derived(router.canBack && (forceBack || !telegram.available));
</script>

<header
  class="sticky top-0 z-20 border-b border-divider bg-header/90 pt-[max(env(safe-area-inset-top,0px),var(--tg-safe-area-inset-top,0px))] backdrop-blur"
>
  <div class="mx-auto flex w-full max-w-lg items-center gap-1 px-2 py-2">
    {#if showBack}
      <IconButton label={t.common.back} onclick={() => router.back()}>
        <ArrowLeft size={22} aria-hidden="true" />
      </IconButton>
    {/if}
    <div class="min-w-0 flex-1">
      {#if children}
        {@render children()}
      {:else if title}
        <h1 class="truncate px-2 text-lg font-semibold">{title}</h1>
      {/if}
    </div>
    {#if actions}
      <div class="flex shrink-0 items-center gap-1">
        {@render actions()}
      </div>
    {/if}
  </div>
</header>
