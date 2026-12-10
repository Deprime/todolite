// Общие настройки компилятора для Vite-плагина и команды `paraglide-js compile`.
export default {
  outdir: './src/paraglide',
  emitTsDeclarations: true,
  // Выбранный язык хранится в localStorage и переживает перезапуск; без выбора берётся язык
  // устройства, а если и он не поддерживается — базовый русский.
  strategy: ['localStorage', 'preferredLanguage', 'baseLocale'],
};
