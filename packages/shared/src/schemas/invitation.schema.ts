import { z } from 'zod';

import { TOKEN_PATTERN } from '../constants/deep-links.js';

import { uuidSchema } from './common.js';

export const invitationTokenParamSchema = z.object({
  token: z.string().regex(TOKEN_PATTERN, 'Некорректная ссылка приглашения'),
});

export const invitationIdParamSchema = z.object({
  id: uuidSchema,
});
