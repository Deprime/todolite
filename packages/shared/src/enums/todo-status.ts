/** Todo item status. Strictly three states, switched cyclically. */
export const TODO_STATUSES = ['default', 'in_progress', 'done'] as const;

export type TodoStatus = (typeof TODO_STATUSES)[number];

/** Icon shown next to a task in published Telegram messages. */
export const TODO_STATUS_ICONS: Record<TodoStatus, string> = {
  default: '⬜',
  in_progress: '🕒',
  done: '✅',
};

/** default → in_progress → done → default */
export function nextTodoStatus(status: TodoStatus): TodoStatus {
  const index = TODO_STATUSES.indexOf(status);
  return TODO_STATUSES[(index + 1) % TODO_STATUSES.length]!;
}

export function isTodoStatus(value: unknown): value is TodoStatus {
  return (TODO_STATUSES as readonly unknown[]).includes(value);
}
