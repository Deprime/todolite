<script lang="ts">
  import type { ShareDto } from '@todolite/shared';
  import Copy from '@lucide/svelte/icons/copy';
  import Link from '@lucide/svelte/icons/link';

  import { m } from '../../paraglide/messages.js';
  import { ApiError, api } from '../../services/api';
  import { telegram } from '../../services/telegram';
  import { toasts } from '../../stores/toast.svelte';
  import BottomSheet from '../ui/BottomSheet.svelte';
  import Button from '../ui/Button.svelte';
  import ConfirmDialog from '../ui/ConfirmDialog.svelte';

  interface Props {
    open: boolean;
    listId: string;
    /** Отзывать ссылки может только владелец команды. */
    canRevoke: boolean;
    onClose(): void;
    /** Ссылки изменились: состояние списка нужно обновить. */
    onChanged(): void;
  }

  let { open, listId, canRevoke, onClose, onChanged }: Props = $props();

  let shares = $state<ShareDto[]>([]);
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let revoking = $state<ShareDto | null>(null);
  let request = 0;

  const load = async (): Promise<void> => {
    const current = ++request;
    try {
      const result = await api.lists.shares(listId);
      if (current !== request) return;
      shares = result.shares;
      status = 'ready';
    } catch (error) {
      if (current !== request) return;
      status = 'failed';
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
    }
  };

  $effect(() => {
    if (open) {
      status = 'loading';
      shares = [];
      void load();
    }
  });

  const copy = async (url: string) => {
    toasts.show((await telegram.copy(url)) ? m.share_link_copied() : m.errors_unknown());
  };

  const revoke = async () => {
    if (!revoking) return;
    try {
      await api.shares.revoke(revoking.id);
      toasts.show(m.share_revoked());
      revoking = null;
      onChanged();
      await load();
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
    }
  };
</script>

<BottomSheet {open} title={m.share_links_title()} {onClose}>
  <p class="mb-3 text-sm text-muted">{m.share_links_hint()}</p>

  {#if status === 'loading'}
    <p class="py-2 text-sm text-muted">{m.common_loading()}</p>
  {:else if status === 'failed'}
    <Button variant="secondary" size="sm" onclick={load}>{m.common_retry()}</Button>
  {:else if shares.length === 0}
    <p class="flex items-center gap-2 py-2 text-sm/snug text-muted">
      <Link size={18} aria-hidden="true" />
      {m.share_no_links()}
    </p>
  {:else}
    <ul class="space-y-2">
      {#each shares as share (share.id)}
        <li class="rounded-xl bg-surface p-3">
          <p class="mb-1 text-xs text-muted tabular-nums">
            {share.publicationsCount}
            {m.share_publications({ count: share.publicationsCount })}
          </p>
          <div class="flex items-center gap-2">
            <code class="min-w-0 flex-1 truncate text-xs">{share.url}</code>
            <button
              type="button"
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-link active:bg-divider"
              aria-label={m.share_copy_link()}
              onclick={() => copy(share.url)}
            >
              <Copy size={18} aria-hidden="true" />
            </button>
          </div>
          {#if canRevoke}
            <button
              type="button"
              class="mt-2 text-sm font-semibold text-danger"
              onclick={() => (revoking = share)}
            >
              {m.share_revoke()}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</BottomSheet>

<ConfirmDialog
  open={revoking !== null}
  title={m.share_revoke()}
  message={m.share_revoke_confirm()}
  confirmLabel={m.share_revoke()}
  danger
  onConfirm={revoke}
  onCancel={() => (revoking = null)}
/>
