/** Predefined project colors: the palette a user picks from when creating a project. */
export const PROJECT_COLORS = [
  '#3390ec',
  '#ff8d5c',
  '#f5a623',
  '#ef5b5b',
  '#d064ba',
  '#8a63d2',
  '#40a9e3',
  '#32b6c5',
  '#3ebc62',
  '#8b8f94',
] as const;

export type ProjectColor = (typeof PROJECT_COLORS)[number];

export const DEFAULT_PROJECT_COLOR: ProjectColor = PROJECT_COLORS[0]!;

/** Predefined project icons (rendered natively by all Telegram clients). */
export const PROJECT_ICONS = ['📁', '🚀', '🎨', '💼', '🏠', '🛒', '🎓', '✈️', '🎮', '❤️'] as const;

export type ProjectIcon = (typeof PROJECT_ICONS)[number];
