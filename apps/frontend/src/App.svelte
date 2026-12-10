<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { parseStartParam } from '@todolite/shared/constants';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import WifiOff from '@lucide/svelte/icons/wifi-off';

  import { paths } from './lib/router';
  import { m } from './paraglide/messages.js';
  import { loadFonts } from './services/fonts';
  import { telegram } from './services/telegram';
  import { locale } from './stores/locale.svelte';
  import { router } from './stores/router.svelte';
  import { session } from './stores/session.svelte';
  import AppShell from './components/layout/AppShell.svelte';
  import Button from './components/ui/Button.svelte';
  import StatusScreen from './components/ui/StatusScreen.svelte';
  import Toast from './components/ui/Toast.svelte';
  import HomePage from './pages/HomePage.svelte';
  import InvitePage from './pages/InvitePage.svelte';
  import LoginPage from './pages/LoginPage.svelte';
  import ProjectPage from './pages/ProjectPage.svelte';
  import SettingsPage from './pages/SettingsPage.svelte';
  import SharedListPage from './pages/SharedListPage.svelte';
  import TeamSettingsPage from './pages/TeamSettingsPage.svelte';
  import TodoListPage from './pages/TodoListPage.svelte';

  const route = $derived(router.route);

  // Официальный скрипт Telegram не загрузился: внутри клиента без него нет входа.
  let sdkFailed = $state(false);
  let stopTheme: () => void = () => {};
  let stopBack: () => void = () => {};

  const applyTheme = (dark: boolean) => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };

  /** Запуск: SDK (внутри Telegram) → тема и кнопка «Назад» → сессия → deep link. */
  const boot = async (): Promise<void> => {
    sdkFailed = false;
    if ((await telegram.load()) === 'unavailable') {
      sdkFailed = true;
      return;
    }
    stopTheme();
    stopBack();
    applyTheme(telegram.isDark());
    stopTheme = telegram.onThemeChange(applyTheme);
    stopBack = telegram.onBack(() => router.back());

    await session.init();
    // Приложение открыто по deep link (`?startapp=…`): приглашение или опубликованный список.
    const start = parseStartParam(telegram.startParam());
    if (start && session.status !== 'offline') {
      router.replace(
        start.type === 'invite' ? paths.invite(start.token) : paths.shared(start.token),
      );
    }
  };

  onMount(() => {
    void boot();
    // Шрифты не влияют на возможность пользоваться приложением: они грузятся после первого показа.
    loadFonts();
    return () => {
      stopTheme();
      stopBack();
    };
  });

  // Кнопка «Назад» в шапке Telegram видна, только когда внутри приложения есть куда вернуться;
  // в корне Telegram показывает своё закрытие приложения.
  $effect(() => telegram.setBackVisible(router.canBack));

  $effect(() => {
    if (route.name === 'login' && session.status === 'authenticated') router.replace(paths.root);
  });

  // Язык аккаунта применяется после каждого входа — при открытии приложения и при восстановлении
  // сессии. Текущий язык не отслеживается: иначе выбор в настройках откатывался бы к значению,
  // которое аккаунт ещё не сохранил.
  $effect(() => {
    const user = session.user;
    untrack(() => locale.sync(user));
  });
</script>

{#snippet logo()}
  <ListChecks size={28} />
{/snippet}
{#snippet offline()}
  <WifiOff size={28} />
{/snippet}

<Toast />

{#if sdkFailed}
  <StatusScreen icon={offline} title={m.auth_sdk_failed()} hint={m.auth_sdk_failed_hint()}>
    {#snippet action()}
      <Button block onclick={() => void boot()}>{m.common_retry()}</Button>
    {/snippet}
  </StatusScreen>
{:else if session.status === 'checking'}
  <StatusScreen icon={logo} title={m.app_name()} />
{:else if session.status === 'offline'}
  <StatusScreen icon={offline} title={m.errors_offline()} hint={m.errors_offline_hint()}>
    {#snippet action()}
      <Button block onclick={() => void session.init()}>{m.common_retry()}</Button>
    {/snippet}
  </StatusScreen>
{:else if route.name === 'shared'}
  <!-- Публичный список доступен без входа: доступ даёт сама ссылка. -->
  <AppShell>
    <SharedListPage token={route.params.token!} />
  </AppShell>
{:else if session.status === 'authenticated'}
  <AppShell>
    {#key router.path}
      <div class="flex flex-1 flex-col" in:fade={{ duration: 120 }}>
        {#if route.name === 'home'}
          <HomePage teamId={route.params.teamId} />
        {:else if route.name === 'project'}
          <ProjectPage projectId={route.params.projectId!} />
        {:else if route.name === 'list'}
          <TodoListPage listId={route.params.listId!} />
        {:else if route.name === 'team-settings'}
          <TeamSettingsPage teamId={route.params.teamId!} />
        {:else if route.name === 'settings'}
          <SettingsPage />
        {:else if route.name === 'invite'}
          <InvitePage token={route.params.token!} />
        {:else}
          <StatusScreen title={m.errors_page_not_found()}>
            {#snippet action()}
              <Button block onclick={() => router.replace(paths.root)}>{m.common_open()}</Button>
            {/snippet}
          </StatusScreen>
        {/if}
      </div>
    {/key}
  </AppShell>
{:else if session.status === 'anonymous'}
  <LoginPage />
{:else}
  <StatusScreen icon={logo} title={m.auth_expired()} hint={m.auth_expired_hint()} />
{/if}
