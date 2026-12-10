import { z } from 'zod';

import { TOKEN_PATTERN } from '../constants/deep-links.js';

import { uuidSchema } from './common.js';

export const shareTokenParamSchema = z.object({
  token: z.string().regex(TOKEN_PATTERN, 'Некорректная ссылка'),
});

export const shareIdParamSchema = z.object({
  id: uuidSchema,
});
