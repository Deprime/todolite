import { z } from 'zod';

import { MAX_TEAM_NAME_LENGTH } from '../constants/limits.js';

import { singleLineSchema, uuidSchema } from './common.js';

export const createTeamSchema = z.object({
  name: singleLineSchema('Название команды', MAX_TEAM_NAME_LENGTH),
});

export const updateTeamSchema = createTeamSchema;

export const teamIdParamSchema = z.object({
  id: uuidSchema,
});

export const memberIdParamSchema = z.object({
  id: uuidSchema,
  userId: uuidSchema,
});

export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;
