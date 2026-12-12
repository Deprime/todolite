// Общие настройки компилятора для Vite-плагина и команды `paraglide-js compile`.
export default {
  outdir: './src/paraglide',
  emitTsDeclarations: true,
  // Выбранный язык хранится в localStorage и переживает перезапуск; без выбора берётся язык
  // устройства, а если и он не поддерживается — базовый русский.
  strategy: ['localStorage', 'preferredLanguage', 'baseLocale'],
  // Одна структура компиляции для `bun run dev`, `bun run build` и `i18n:compile`. Без неё плагин
  // в режиме разработки пишет сюда locale-modules, а при сборке — messages.js с импортом
  // виртуального модуля, которого сервер разработки не знает: после сборки при работающем `dev`
  // приложение падает с «Failed to resolve import "virtual:paraglide/…"» до перезапуска.
  outputStructure: 'locale-modules',
};
