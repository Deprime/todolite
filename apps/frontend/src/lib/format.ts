/** Форматирование дат и имён. Локаль фиксирована, как и язык интерфейса. */

const DAY = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const DAY_WITH_TIME = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDate(iso: string, withTime = false): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return (withTime ? DAY_WITH_TIME : DAY).format(date);
}

/** «Иван Иванов», а при отсутствии имени — то, что есть. */
export function fullName(user: { firstName: string; lastName: string | null }): string {
  return [user.firstName, user.lastName].filter(Boolean).join(' ') || '?';
}

export function initials(user: { firstName: string; lastName: string | null }): string {
  const parts = [user.firstName, user.lastName].filter((part): part is string => Boolean(part));
  if (parts.length === 0) return '?';
  return parts.map((part) => [...part.trim()][0]!.toUpperCase()).join('');
}

/** Стабильный оттенок для аватара без фотографии. */
const AVATAR_COLORS = ['#3390ec', '#ff8d5c', '#f5a623', '#d064ba', '#8a63d2', '#32b6c5', '#3ebc62'];

export function avatarColor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}
