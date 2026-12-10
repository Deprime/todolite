<script lang="ts">
  import type { TeamInvitationDto } from '@todolite/shared';
  import Copy from '@lucide/svelte/icons/copy';
  import Send from '@lucide/svelte/icons/send';

  import { m } from '../../paraglide/messages.js';
  import { ApiError, api } from '../../services/api';
  import { telegram } from '../../services/telegram';
  import { toasts } from '../../stores/toast.svelte';
  import BottomSheet from '../ui/BottomSheet.svelte';
  import Button from '../ui/Button.svelte';

  interface Props {
    open: boolean;
    teamId: string;
    onClose(): void;
    /** Появилась новая ссылка: тому, кто показывает список активных приглашений, нужно перечитать его. */
    onChanged?(): void;
  }

  let { open, teamId, onClose, onChanged }: Props = $props();

  let invitation = $state<TeamInvitationDto | null>(null);
  let failure = $state<string | null>(null);
  /** Ответы, пришедшие после закрытия или повторного открытия, игнорируются. */
  let request = 0;

  // Открытие сразу создаёт ссылку: пользователь видит готовую к отправке.
  $effect(() => {
    if (!open) return;
    invitation = null;
    failure = null;
    const current = ++request;
    void (async () => {
      try {
        const result = await api.teams.createInvitation(teamId);
        if (current !== request) return;
        invitation = result.invitation;
        onChanged?.();
      } catch (error) {
        if (current !== request) return;
        failure = error instanceof ApiError ? error.message : m.errors_unknown();
      }
    })();
  });

  const send = () => {
    if (!invitation) return;
    // Вне Telegram ссылка копируется в буфер обмена.
    if (telegram.shareLink(invitation.url, m.team_invite_hint()) === 'copied') {
      toasts.show(m.common_copied());
    }
  };

  const copy = async () => {
    if (invitation) {
      toasts.show((await telegram.copy(invitation.url)) ? m.common_copied() : m.errors_unknown());
    }
  };
</script>

<BottomSheet {open} title={m.team_invite_to_team()} {onClose}>
  {#if failure}
    <p class="py-2 text-sm/snug text-danger">{failure}</p>
  {:else if invitation}
    <p class="mb-3 text-sm/snug text-muted">{m.team_invite_access()}</p>
    <p class="mb-3 text-sm/snug text-muted">{m.team_invite_hint()}</p>
    <div class="flex items-center gap-2 rounded-xl bg-surface px-3 py-2">
      <code class="min-w-0 flex-1 truncate text-xs">{invitation.url}</code>
      <button
        type="button"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-link active:bg-divider"
        aria-label={m.common_copy()}
        onclick={copy}
      >
        <Copy size={18} aria-hidden="true" />
      </button>
    </div>
  {:else}
    <p class="py-2 text-sm text-muted">{m.common_loading()}</p>
  {/if}

  {#snippet footer()}
    {#if invitation}
      <Button block onclick={send}>
        <Send size={18} aria-hidden="true" />
        {m.team_send_link()}
      </Button>
      <Button variant="secondary" onclick={copy}>{m.common_copy()}</Button>
    {:else if failure}
      <Button block variant="secondary" onclick={onClose}>{m.common_close()}</Button>
    {/if}
  {/snippet}
</BottomSheet>
