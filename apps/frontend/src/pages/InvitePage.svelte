<script lang="ts">
  import { onMount } from 'svelte';
  import type { InvitationPreviewDto } from '@todolite/shared';
  import CircleCheck from '@lucide/svelte/icons/circle-check';

  import { formatDate } from '../lib/format';
  import { paths } from '../lib/router';
  import { m } from '../paraglide/messages.js';
  import { ApiError, api } from '../services/api';
  import { locale } from '../stores/locale.svelte';
  import { router } from '../stores/router.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Button from '../components/ui/Button.svelte';
  import EmptyState from '../components/ui/EmptyState.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';

  interface Props {
    /** Токен из `?startapp=invite_<token>`. */
    token: string;
  }

  let { token }: Props = $props();

  let preview = $state<InvitationPreviewDto | null>(null);
  let status = $state<'loading' | 'ready' | 'invalid' | 'revoked' | 'expired' | 'failed'>(
    'loading',
  );
  let joining = $state(false);

  const load = async (): Promise<void> => {
    try {
      preview = await api.invitations.preview(token);
      status = 'ready';
    } catch (error) {
      if (!(error instanceof ApiError)) {
        status = 'failed';
        return;
      }
      if (error.code === 'INVITATION_REVOKED') status = 'revoked';
      else if (error.code === 'INVITATION_EXPIRED') status = 'expired';
      else if (error.status === 404) status = 'invalid';
      else status = 'failed';
    }
  };

  onMount(() => void load());

  const join = async () => {
    joining = true;
    try {
      const result = await api.invitations.accept(token);
      toasts.success(result.joined ? m.invite_joined() : m.invite_already_member());
      // Ссылка приглашения больше не нужна: её запись в истории заменяется командой.
      router.replace(paths.home(result.teamId));
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
      joining = false;
    }
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader title={m.invite_title()} />

  <!-- Экран приглашения занимает весь просмотр: содержимое по центру. -->
  <div class="flex flex-1 flex-col justify-center px-4 py-6">
    {#if status === 'loading'}
      <p class="text-center text-sm text-muted">{m.common_loading()}</p>
    {:else if status === 'ready' && preview}
      <div class="flex flex-col items-center gap-4 text-center">
        <span
          class="flex h-16 w-16 items-center justify-center rounded-2xl bg-section text-2xl font-semibold text-link"
          aria-hidden="true"
        >
          {[...preview.teamName.trim()][0]?.toUpperCase() ?? '?'}
        </span>
        <div>
          <p class="text-xs text-muted">
            {m.invite_invited_by({ name: preview.inviterName })}
          </p>
          <h2 class="mt-1 text-xl font-semibold break-words">{preview.teamName}</h2>
          <p class="mt-1 text-xs text-muted">
            {m.invite_expires({ date: formatDate(preview.expiresAt, locale.current) })}
          </p>
        </div>
        {#if preview.alreadyMember}
          <p class="flex items-center gap-1.5 text-sm text-muted">
            <CircleCheck size={16} class="text-done" aria-hidden="true" />
            {m.invite_already_member()}
          </p>
          <Button
            variant="secondary"
            block
            onclick={() => router.replace(paths.home(preview?.teamId ?? ''))}
          >
            {m.invite_open_team()}
          </Button>
        {:else}
          <Button block loading={joining} onclick={() => void join()} data-autofocus>
            {m.invite_join()}
          </Button>
        {/if}
      </div>
    {:else if status === 'invalid' || status === 'revoked' || status === 'expired'}
      <EmptyState
        title={status === 'invalid'
          ? m.invite_invalid()
          : status === 'revoked'
            ? m.invite_revoked()
            : m.invite_expired()}
        hint={status === 'revoked'
          ? ''
          : status === 'expired'
            ? m.invite_expired_hint()
            : m.invite_invalid_hint()}
      >
        {#snippet action()}
          <Button variant="secondary" onclick={() => router.go(paths.root)}>
            {m.common_close()}
          </Button>
        {/snippet}
      </EmptyState>
    {:else}
      <EmptyState title={m.errors_load_failed()}>
        {#snippet action()}
          <Button onclick={load}>{m.common_retry()}</Button>
        {/snippet}
      </EmptyState>
    {/if}
  </div>
</div>
