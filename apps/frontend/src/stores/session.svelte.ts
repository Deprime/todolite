import type { DevUserDto, UserDto } from '@todolite/shared';

import { ApiError, api, onUnauthorized } from '../services/api';
import { telegram } from '../services/telegram';
import { teams } from './teams.svelte';

export type SessionStatus =
  | 'checking'
  | 'authenticated'
  /** Вне Telegram: сессии нет, остаётся dev-вход, если сервер его включил. */
  | 'anonymous'
  /** Внутри Telegram, но подписанные данные авторизации больше не принимаются. */
  | 'expired'
  /** Сервер недоступен — состояние сессии неизвестно. */
  | 'offline';

/**
 * Сессия пользователя. Внутри Telegram единственный способ войти — подписанный initData,
 * поэтому при каждом открытии приложения выполняется POST /auth/telegram. Вне Telegram
 * (разработка интерфейса) используется сессионная cookie или dev-вход.
 */
class SessionStore {
  user = $state<UserDto | null>(null);
  status = $state<SessionStatus>('checking');
  /** Тестовые пользователи для dev-входа; пусто, когда сервер его не предлагает. */
  devUsers = $state<DevUserDto[]>([]);

  private restoring = false;

  constructor() {
    // Любой ответ 401 в середине работы означает, что сессия больше не действует.
    onUnauthorized(() => void this.restore());
  }

  async init(): Promise<void> {
    if (telegram.available) {
      const result = await this.signIn();
      this.status = result === 'ok' ? 'authenticated' : result;
      return;
    }
    try {
      this.user = (await api.auth.me()).user;
      this.status = 'authenticated';
      return;
    } catch (error) {
      if (!(error instanceof ApiError)) {
        this.status = 'offline';
        return;
      }
    }
    await this.loadDevUsers();
    this.status = 'anonymous';
  }

  /** Dev-вход тестовым пользователем; ошибка уходит вызывающему для показа на экране. */
  async loginDev(telegramId: number): Promise<void> {
    this.user = (await api.auth.dev(telegramId)).user;
    this.status = 'authenticated';
  }

  async logout(): Promise<void> {
    await api.auth.logout();
    await this.drop();
  }

  /** Сессия истекла посреди работы: пробуем войти заново теми же средствами. */
  private async restore(): Promise<void> {
    if (this.restoring || this.status !== 'authenticated') return;
    this.restoring = true;
    try {
      if (telegram.available) {
        const result = await this.signIn();
        if (result !== 'ok') this.status = result;
      } else {
        await this.drop();
      }
    } finally {
      this.restoring = false;
    }
  }

  /**
   * Забывает пользователя: данные прошлого не должны достаться тому, кто войдёт в этом окне.
   * Тестовых пользователей читает заново: пока сессия была действующей, список никто не загружал.
   */
  private async drop(): Promise<void> {
    this.status = 'checking';
    this.user = null;
    teams.reset();
    if (telegram.available) this.status = 'expired';
    else {
      await this.loadDevUsers();
      this.status = 'anonymous';
    }
  }

  private async loadDevUsers(): Promise<void> {
    try {
      const info = await api.auth.devInfo();
      this.devUsers = info.enabled ? info.users : [];
    } catch {
      this.devUsers = [];
    }
  }

  private async signIn(): Promise<'ok' | 'expired' | 'offline'> {
    const initData = telegram.initData();
    if (!initData) return 'expired';
    try {
      this.user = (await api.auth.telegram(initData)).user;
      return 'ok';
    } catch (error) {
      // 401: подпись или срок initData не прошли проверку — поможет только открыть приложение заново.
      return error instanceof ApiError && error.status === 401 ? 'expired' : 'offline';
    }
  }
}

export const session = new SessionStore();
