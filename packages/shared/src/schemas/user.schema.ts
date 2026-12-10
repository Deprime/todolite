import { z } from 'zod';

import { LOCALES } from '../enums/locale.js';

/** The interface language chosen in the settings. */
export const updateUserLocaleSchema = z.object({
  locale: z.enum(LOCALES, { error: 'Выберите язык' }),
});

export type UpdateUserLocaleInput = z.infer<typeof updateUserLocaleSchema>;
