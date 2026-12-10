/**
 * Interface languages of the app; the base one is Russian (specification, §20). `null` in the
 * user settings means "not chosen": the Telegram client language is used then, or — outside
 * Telegram — the device language.
 */
export const LOCALES = ['ru', 'en'] as const;

export type Locale = (typeof LOCALES)[number];

export function isLocale(value: unknown): value is Locale {
  return (LOCALES as readonly unknown[]).includes(value);
}
