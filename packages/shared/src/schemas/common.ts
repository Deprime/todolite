import { z } from 'zod';

import { normalizeSingleLine } from '../utils/text.js';

export const uuidSchema = z.uuid('Некорректный идентификатор');

export const versionSchema = z
  .number({ error: 'Не передана версия списка' })
  .int('Некорректная версия списка')
  .positive('Некорректная версия списка');

/** The same version, taken from a query string: `?version=3`. */
export const versionQuerySchema = z
  .string({ error: 'Не передана версия списка' })
  .transform((value, ctx) => {
    const parsed = Number(value);
    if (value.trim() === '' || !Number.isInteger(parsed) || parsed <= 0) {
      ctx.addIssue({ code: 'custom', message: 'Некорректная версия списка', input: value });
      return z.NEVER;
    }
    return parsed;
  });

/**
 * Required single-line text: line breaks and whitespace runs are collapsed, invisible
 * formatting characters are removed, then the length is checked in UTF-16 code units.
 */
export function singleLineSchema(label: string, maxLength: number) {
  return z
    .string({ error: `${label}: ожидается текст` })
    .transform((value) => normalizeSingleLine(value))
    .pipe(
      z
        .string()
        .min(1, `${label} не может быть пустым`)
        .max(maxLength, `${label}: не более ${maxLength} символов`),
    );
}

/**
 * Optional single-line text. Line breaks and whitespace are collapsed; a blank value becomes
 * null ("clear the field"), while an omitted field stays undefined ("no change").
 */
export function optionalTextSchema(label: string, maxLength: number) {
  return z.preprocess(
    (value) => (typeof value === 'string' ? normalizeSingleLine(value) || null : value),
    z
      .string({ error: `${label}: ожидается текст` })
      .max(maxLength, `${label}: не более ${maxLength} символов`)
      .nullable()
      .optional(),
  );
}
