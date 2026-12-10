import type { TodoStatus } from '../enums/todo-status.js';

export interface Progress {
  total: number;
  done: number;
  /** 0–100, rounded to an integer. 0 for an empty list. */
  percent: number;
}

/** Progress from pre-aggregated counts (e.g. an SQL COUNT/GROUP BY). */
export function progressFromCounts(total: number, done: number): Progress {
  return { total, done, percent: total === 0 ? 0 : Math.round((done / total) * 100) };
}

export function computeProgress(statuses: readonly TodoStatus[]): Progress {
  const total = statuses.length;
  const done = statuses.reduce((count, status) => (status === 'done' ? count + 1 : count), 0);
  return progressFromCounts(total, done);
}
