import type { UserDto } from '@todolite/shared';
import type { Locale } from '@todolite/shared/enums';

import { resolveLocale } from '../lib/locale';
import { getLocale, overwriteGetLocale, setLocale } from '../paraglide/runtime.js';
import { api } from '../services/api';
import { session } from './session.svelte';

/**
 * Язык интерфейса. При первом обращении его определяет Paraglide (сохранённый выбор → язык
 * устройства → русский), дальше источник правды — `current`: сообщения читают его при каждом
 * вызове, поэтому смена языка обновляет интерфейс без перезагрузки страницы.
 */
class LocaleStore {
  current = $state<Locale>(getLocale());

  constructor() {
    document.documentElement.lang = this.current;
  }

  /** Язык аккаунта важнее определённого автоматически: вызывается после каждого входа (см. resolveLocale). */
  sync(user: UserDto | null): void {
    const next = resolveLocale(user, this.current);
    if (next !== this.current) this.apply(next);
  }

  /** Выбор в настройках: применяется сразу, а если сохранить в аккаунте не удалось — откатывается. */
  async change(next: Locale): Promise<void> {
    const previous = this.current;
    this.apply(next);
    try {
      session.user = (await api.users.updateLocale(next)).user;
    } catch (error) {
      this.apply(previous);
      throw error;
    }
  }

  private apply(next: Locale): void {
    // Перезагрузка не нужна: интерфейс перерисовывается сам, setLocale лишь запоминает выбор.
    setLocale(next, { reload: false });
    this.current = next;
    document.documentElement.lang = next;
  }
}

export const locale = new LocaleStore();

// Сообщения берут язык из хранилища: оно реактивное, и его изменение обновляет весь интерфейс.
overwriteGetLocale(() => locale.current);
