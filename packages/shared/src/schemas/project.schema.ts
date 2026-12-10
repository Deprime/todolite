import { z } from 'zod';

import { MAX_PROJECT_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from '../constants/limits.js';
import { PROJECT_COLORS, PROJECT_ICONS } from '../constants/projects.js';

import { optionalTextSchema, singleLineSchema, uuidSchema } from './common.js';

const name = singleLineSchema('Название проекта', MAX_TITLE_LENGTH);
const description = optionalTextSchema('Описание проекта', MAX_PROJECT_DESCRIPTION_LENGTH);
const color = z.enum(PROJECT_COLORS, { error: 'Выберите цвет из палитры' });
const icon = z.enum(PROJECT_ICONS, { error: 'Выберите иконку из списка' });

export const createProjectSchema = z.object({
  name,
  description,
  color: color.optional(),
  icon: icon.nullable().optional(),
});

export const updateProjectSchema = z
  .object({
    name: name.optional(),
    description,
    color: color.optional(),
    icon: icon.nullable().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Нет изменений',
  });

export const projectIdParamSchema = z.object({
  id: uuidSchema,
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
