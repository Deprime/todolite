<script lang="ts">
  import Logo from '@lucide/svelte/icons/list-checks';

  import { m } from '../paraglide/messages.js';
  import { ApiError } from '../services/api';
  import { session } from '../stores/session.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Avatar from '../components/ui/Avatar.svelte';
  import Button from '../components/ui/Button.svelte';
  import StatusScreen from '../components/ui/StatusScreen.svelte';

  let pending = $state<number | null>(null);

  const login = async (telegramId: number) => {
    pending = telegramId;
    try {
      await session.loginDev(telegramId);
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
      pending = null;
    }
  };
</script>

{#snippet logo()}
  <Logo size={28} />
{/snippet}

{#if session.devUsers.length === 0}
  <!-- В обычном браузере без dev-входа приложение открыть нельзя; dev-сборка подсказывает, как его включить. -->
  <StatusScreen
    icon={logo}
    title={m.auth_telegram_only()}
    hint={m.auth_telegram_only_hint()}
    note={import.meta.env.DEV ? m.auth_dev_disabled_hint() : undefined}
  />
{:else}
  <StatusScreen icon={logo} title={m.auth_dev_title()} hint={m.auth_dev_hint()}>
    {#snippet action()}
      {#each session.devUsers as user (user.telegramId)}
        <Button
          variant="secondary"
          block
          loading={pending === user.telegramId}
          onclick={() => void login(user.telegramId)}
        >
          <Avatar {user} size={28} />
          {user.firstName}{user.lastName ? ` ${user.lastName}` : ''}
        </Button>
      {/each}
    {/snippet}
  </StatusScreen>
{/if}
