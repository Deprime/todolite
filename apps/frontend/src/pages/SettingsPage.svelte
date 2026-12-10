<script lang="ts">
  import type { Locale } from '@todolite/shared/enums';
  import { LOCALES } from '@todolite/shared/enums';
  import LogOut from '@lucide/svelte/icons/log-out';

  import { fullName } from '../lib/format';
  import { paths } from '../lib/router';
  import { m } from '../paraglide/messages.js';
  import { ApiError } from '../services/api';
  import { locale } from '../stores/locale.svelte';
  import { router } from '../stores/router.svelte';
  import { session } from '../stores/session.svelte';
  import { toasts } from '../stores/toast.svelte';
  import Avatar from '../components/ui/Avatar.svelte';
  import Button from '../components/ui/Button.svelte';
  import ConfirmDialog from '../components/ui/ConfirmDialog.svelte';
  import PageHeader from '../components/ui/PageHeader.svelte';

  // Названия языков — на самих языках: свой язык узнают и в незнакомом интерфейсе.
  const LANGUAGE_NAMES: Record<Locale, () => string> = {
    ru: () => m.settings_language_ru(),
    en: () => m.settings_language_en(),
  };

  const user = $derived(session.user);

  let logoutOpen = $state(false);
  let loggingOut = $state(false);

  const chooseLanguage = async (next: Locale) => {
    if (next === locale.current) return;
    try {
      await locale.change(next);
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
    }
  };

  const logout = async () => {
    loggingOut = true;
    try {
      await session.logout();
      logoutOpen = false;
      router.replace(paths.root);
    } catch (error) {
      toasts.error(error instanceof ApiError ? error.message : m.errors_unknown());
    } finally {
      loggingOut = false;
    }
  };
</script>

<div class="flex flex-1 flex-col">
  <PageHeader title={m.settings_title()} />

  <div class="flex flex-1 flex-col gap-2 px-4 py-3">
    <section aria-label={m.settings_language()}>
      <h2 class="px-1 pb-1 text-xs font-medium text-muted">{m.settings_language()}</h2>
      <div class="overflow-hidden rounded-xl bg-section">
        {#each LOCALES as code (code)}
          <label class="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm">
            <input
              class="h-4 w-4 accent-btn"
              type="radio"
              name="interface-language"
              value={code}
              checked={locale.current === code}
              onchange={() => void chooseLanguage(code)}
            />
            {LANGUAGE_NAMES[code]()}
          </label>
        {/each}
      </div>
      <p class="px-1 pt-1 text-xs text-muted">{m.settings_language_hint()}</p>
    </section>

    <section aria-label={m.settings_account()}>
      <h2 class="px-1 pt-2 pb-1 text-xs font-medium text-muted">{m.settings_account()}</h2>
      {#if user}
        <div class="flex items-center gap-3 rounded-xl bg-section px-3 py-2.5">
          <Avatar {user} />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm/snug font-medium">{fullName(user)}</p>
            <p class="truncate text-xs text-muted">{user.username ? `@${user.username}` : ''}</p>
          </div>
        </div>
      {/if}
      <div class="pt-2">
        <Button variant="secondary" onclick={() => (logoutOpen = true)}>
          <LogOut size={18} aria-hidden="true" />
          {m.settings_logout()}
        </Button>
      </div>
    </section>
  </div>
</div>

<ConfirmDialog
  open={logoutOpen}
  title={m.settings_logout()}
  message={m.settings_logout_confirm()}
  confirmLabel={m.settings_logout()}
  loading={loggingOut}
  onConfirm={logout}
  onCancel={() => (logoutOpen = false)}
/>
