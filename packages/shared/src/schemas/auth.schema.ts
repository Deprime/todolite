import { z } from 'zod';

/** Raw value of Telegram.WebApp.initData; it is verified on the backend. */
export const telegramAuthSchema = z.object({
  initData: z
    .string({ error: 'initData не передан' })
    .min(1, 'initData не передан')
    .max(16_384, 'initData слишком большой'),
});

/** Development-only authentication as one of the predefined test users. */
export const devAuthSchema = z.object({
  telegramId: z.number({ error: 'Выберите пользователя' }).int().positive(),
});

export type TelegramAuthInput = z.infer<typeof telegramAuthSchema>;
export type DevAuthInput = z.infer<typeof devAuthSchema>;
