import type { TeamDto } from '@todolite/shared';

import { api } from '../services/api';

const STORAGE_KEY = 'todolite.teamId';

/** Команды пользователя и выбранная команда (запоминается между открытиями). */
class TeamsStore {
  teams = $state<TeamDto[]>([]);
  currentId = $state<string | null>(readStoredTeamId());
  loaded = $state(false);
  current = $derived(this.teams.find((team) => team.id === this.currentId) ?? null);

  async load(): Promise<void> {
    this.teams = (await api.teams.list()).teams;
    if (!this.teams.some((team) => team.id === this.currentId)) {
      this.select(this.teams[0]?.id ?? null);
    }
    this.loaded = true;
  }

  select(teamId: string | null): void {
    this.currentId = teamId;
    if (teamId) localStorage.setItem(STORAGE_KEY, teamId);
    else localStorage.removeItem(STORAGE_KEY);
  }

  async create(name: string): Promise<TeamDto> {
    const { team } = await api.teams.create(name);
    await this.load();
    this.select(team.id);
    return team;
  }

  async rename(teamId: string, name: string): Promise<void> {
    const { team } = await api.teams.rename(teamId, name);
    this.teams = this.teams.map((candidate) => (candidate.id === teamId ? team : candidate));
  }

  /** Удаление и выход одинаковы с точки зрения клиента: команда исчезает из списка. */
  async forget(teamId: string, action: () => Promise<unknown>): Promise<void> {
    await action();
    if (this.currentId === teamId) this.select(null);
    await this.load();
  }

  /** Пользователь вышел: список его команд не должен достаться тому, кто войдёт в этом окне. */
  reset(): void {
    this.teams = [];
    this.loaded = false;
  }
}

function readStoredTeamId(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export const teams = new TeamsStore();
