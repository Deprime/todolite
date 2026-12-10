import type { UserDto } from '@todolite/shared';
import { isLocale, type Locale } from '@todolite/shared/enums';

/**
 * Язык интерфейса для вошедшего пользователя: выбор в настройках → язык клиента Telegram →
 * `current` (сохранённый на устройстве выбор или язык устройства). Язык, которого приложение
 * не знает (например, немецкий), ничего не меняет.
 */
export function resolveLocale(
  user: Pick<UserDto, 'locale' | 'languageCode'> | null,
  current: Locale,
): Locale {
  if (user?.locale) return user.locale;
  if (user?.languageCode && isLocale(user.languageCode)) return user.languageCode;
  return current;
}
