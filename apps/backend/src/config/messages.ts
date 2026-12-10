/** Centralized Russian texts used by the backend (bot messages and published lists). */
export const MESSAGES = {
  personalTeamName: 'Личное',

  bot: {
    welcome:
      '👋 Привет!\n\nСоздавай списки задач, работай вместе\nс друзьями и делись прогрессом прямо\nв Telegram.',
    openApp: 'Открыть приложение',
    help:
      'TodoLite — совместные списки задач.\n\n' +
      '• Создавайте команды и приглашайте друзей по ссылке\n' +
      '• Организуйте задачи по проектам и спискам\n' +
      '• Публикуйте списки в любой чат — сообщения обновляются сами',
    helpButton: 'Открыть приложение',
    fallback: 'Нажмите «Открыть приложение», чтобы работать со списками задач.',
    /** Sent when an inline query references something the user may not publish. */
    inlineUnavailable:
      'Не удалось открыть список. Вернитесь в приложение и нажмите «Поделиться» ещё раз.',
    updatesConnected: 'Обновления подключены ✔',
    updatesConnectFailed: 'Не удалось подключить обновления.',
  },

  publishedList: {
    /** Decorative emoji before the list title. */
    titleIcon: '📋',
    projectPrefix: 'Проект: ',
    emptyList: 'Пока нет задач',
    progress: (done: number, total: number, percent: number) =>
      `Выполнено: ${done} из ${total} (${percent}%)`,
    view: 'Посмотреть',
    connectUpdates: '🔄 Подключить обновления',
    deleted: 'Этот список удалён',
    accessRevoked: '🔒 Доступ к списку закрыт владельцем команды',
  },

  share: {
    inlineQueryPlaceholder: 'название списка…',
    /** Query the bot receives from Telegram.WebApp.switchInlineQuery. */
    inlineQueryPrefix: 'share_',
  },
} as const;
