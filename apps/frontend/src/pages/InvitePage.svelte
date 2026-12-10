<script lang="ts">
  import { onMount } from 'svelte';
  import type { InvitationPreviewDto } from '@todolite/shared';
  import CircleCheck from '@lucide/svelte/icons/circle-check';

  import { paths } from '../lib/router';
  import { formatDate } from '../lib/format';
  import { format, t } from '../lib/texts';
  import { ApiError, api } from '../services/api';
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
      toasts.success(result.joined ? t.invite.joined : t.invite.alreadyMember);
      // Ссылка приглашения больше не нужна: её запись в истории заменяется командой.
      router.replace(paths.home(result.teamId));
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : t.errors.unknown);
      joining = false;
    }
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader title={t.invite.title} />

  <!-- Экран приглашения занимает весь просмотр: содержимое по центру. -->
  <div class="flex flex-1 flex-col justify-center px-4 py-6">
    {#if status === 'loading'}
      <p class="text-center text-sm text-muted">{t.common.loading}</p>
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
            {format(t.invite.invitedBy, { name: preview.inviterName })}
          </p>
          <h2 class="mt-1 text-xl font-semibold break-words">{preview.teamName}</h2>
          <p class="mt-1 text-xs text-muted">
            {format(t.invite.expires, { date: formatDate(preview.expiresAt) })}
          </p>
        </div>
        {#if preview.alreadyMember}
          <p class="flex items-center gap-1.5 text-sm text-muted">
            <CircleCheck size={16} class="text-done" aria-hidden="true" />
            {t.invite.alreadyMember}
          </p>
          <Button
            variant="secondary"
            block
            onclick={() => router.replace(paths.home(preview?.teamId ?? ''))}
          >
            {t.invite.openTeam}
          </Button>
        {:else}
          <Button block loading={joining} onclick={() => void join()} data-autofocus>
            {t.invite.join}
          </Button>
        {/if}
      </div>
    {:else if status === 'invalid' || status === 'revoked' || status === 'expired'}
      <EmptyState
        title={status === 'invalid'
          ? t.invite.invalid
          : status === 'revoked'
            ? t.invite.revoked
            : t.invite.expired}
        hint={status === 'revoked'
          ? ''
          : status === 'expired'
            ? t.invite.expiredHint
            : t.invite.invalidHint}
      >
        {#snippet action()}
          <Button variant="secondary" onclick={() => router.go(paths.root)}>
            {t.common.close}
          </Button>
        {/snippet}
      </EmptyState>
    {:else}
      <EmptyState title={t.errors.loadFailed}>
        {#snippet action()}
          <Button onclick={load}>{t.common.retry}</Button>
        {/snippet}
      </EmptyState>
    {/if}
  </div>
</div>
