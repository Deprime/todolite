import type { TeamDto } from '@todolite/shared';

import { m } from '../paraglide/messages.js';

/**
 * Название команды для показа. Имя личной команды база хранит на русском — её создаёт сервер,
 * а не пользователь, — поэтому оно следует языку интерфейса, а не сохранённому значению.
 */
export function teamName(team: Pick<TeamDto, 'name' | 'isPersonal'>): string {
  return team.isPersonal ? m.team_personal() : team.name;
}
