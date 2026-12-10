<script lang="ts">
  import type { PrepareShareResponse } from '@todolite/shared';
  import Copy from '@lucide/svelte/icons/copy';
  import Eye from '@lucide/svelte/icons/eye';
  import Send from '@lucide/svelte/icons/send';
  import Share2 from '@lucide/svelte/icons/share-2';

  import { m } from '../../paraglide/messages.js';
  import { ApiError, api } from '../../services/api';
  import { telegram } from '../../services/telegram';
  import { toasts } from '../../stores/toast.svelte';
  import BottomSheet from '../ui/BottomSheet.svelte';
  import Button from '../ui/Button.svelte';

  interface Props {
    open: boolean;
    listId: string;
    /** Список ещё не публиковался: показываем предупреждение о доступе по ссылке. */
    firstPublication: boolean;
    onClose(): void;
  }

  let { open, listId, firstPublication, onClose }: Props = $props();

  let prepared = $state<PrepareShareResponse | null>(null);
  let phase = $state<'preparing' | 'ready' | 'sending' | 'cancelled' | 'failed'>('preparing');
  let message = $state('');
  /** Ответы, пришедшие после закрытия или повторного открытия, игнорируются. */
  let request = 0;

  const canShareDirectly = $derived(
    phase !== 'failed' &&
      prepared !== null &&
      prepared.preparedMessageId !== null &&
      telegram.canSharePrepared(),
  );

  $effect(() => {
    if (!open) return;
    prepared = null;
    message = '';
    phase = 'preparing';
    const current = ++request;
    void (async () => {
      try {
        const result = await api.lists.prepareShare(listId);
        if (current !== request) return;
        prepared = result;
        phase = 'ready';
      } catch (error) {
        if (current !== request) return;
        message = error instanceof ApiError ? error.message : m.errors_unknown();
        phase = 'failed';
      }
    })();
  });

  /** Основной способ: нативный выбор чата и отправка подготовленного сообщения. */
  const shareViaChat = async () => {
    if (!prepared?.preparedMessageId) return;
    phase = 'sending';
    const outcome = await telegram.sharePrepared(prepared.preparedMessageId);
    if (outcome === 'sent') {
      toasts.success(m.share_sent());
      onClose();
    } else {
      // Отмена или сбой: пользователь видит резервный способ и копирование ссылки.
      phase = 'cancelled';
    }
  };

  /** Резервный способ: запрос бота подставляется в поле ввода выбранного чата. */
  const shareViaBot = () => {
    if (!prepared) return;
    if (telegram.switchInline(prepared.fallbackQuery)) onClose();
    else toasts.show(m.share_inline_unavailable());
  };

  const copyLink = async () => {
    if (!prepared) return;
    toasts.show(
      (await telegram.copy(prepared.share.url)) ? m.share_link_copied() : m.errors_unknown(),
    );
  };
</script>

<BottomSheet {open} title={m.share_sheet_title()} {onClose}>
  {#if firstPublication}
    <section
      class="mb-4 flex gap-3 rounded-xl bg-surface p-3 text-sm"
      aria-label={m.share_warning_title()}
    >
      <span class="mt-0.5 shrink-0 text-muted" aria-hidden="true"><Eye size={20} /></span>
      <p class="text-muted">{m.share_warning()}</p>
    </section>
  {/if}

  {#if phase === 'preparing'}
    <p class="py-2 text-sm text-muted">{m.share_preparing()}</p>
  {:else if phase === 'failed'}
    <p class="py-2 text-sm/snug text-danger">{message}</p>
  {:else if prepared}
    {#if phase === 'cancelled'}
      <p class="mb-3 text-sm text-muted">{m.share_cancelled()}.</p>
    {:else if phase === 'ready'}
      <p class="mb-3 text-sm text-muted">
        {canShareDirectly
          ? m.share_choose_chat_hint()
          : telegram.available
            ? m.share_via_bot_hint()
            : m.share_browser_hint()}
      </p>
    {/if}

    <details class="text-sm text-muted">
      <summary class="cursor-pointer py-2">{m.share_view_link()}</summary>
      <div class="flex items-center gap-2 rounded-xl bg-surface px-3 py-2">
        <code class="min-w-0 flex-1 truncate text-xs text-muted">{prepared.share.url}</code>
        <button
          type="button"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-link active:bg-divider"
          aria-label={m.share_copy_link()}
          onclick={copyLink}
        >
          <Copy size={18} aria-hidden="true" />
        </button>
      </div>
    </details>
  {/if}

  {#snippet footer()}
    {#if phase === 'failed'}
      <Button block variant="secondary" onclick={onClose}>{m.common_close()}</Button>
    {:else if phase === 'sending'}
      <Button block loading>{m.share_choose_chat()}</Button>
    {:else if canShareDirectly}
      <Button block onclick={shareViaChat}>
        <Send size={18} aria-hidden="true" />
        {m.share_choose_chat()}
      </Button>
      {#if phase === 'cancelled'}
        <Button variant="secondary" onclick={shareViaBot} title={m.share_via_bot_hint()}>
          <Share2 size={18} aria-hidden="true" />
          {m.share_via_bot_short()}
        </Button>
      {/if}
    {:else if prepared && telegram.available}
      <Button block onclick={shareViaBot}>
        <Share2 size={18} aria-hidden="true" />
        {m.share_choose_chat()}
      </Button>
    {:else if prepared}
      <Button block variant="secondary" onclick={onClose}>{m.common_close()}</Button>
    {/if}
  {/snippet}
</BottomSheet>
