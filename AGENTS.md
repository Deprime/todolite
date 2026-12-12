# AGENTS.md

Правила работы с кодовой базой — для агентов и людей. Проект сделан по спецификации
«Telegram Mini App — Collaborative Todo»; отступления от перечисленных ниже правил требуют
веской причины и должны быть объяснены.

## Команды

Все команды — из корня репозитория. Нужен Bun 1.4.2+.

| Команда                                    | Что делает                                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `bun install`                              | Зависимости всех workspace-пакетов (изолированная установка)                                                            |
| `bun run dev`                              | backend с авто-перезапуском (`PORT` из `.env`, по умолчанию 3000) + Vite (:5173, прокси `/api` на этот порт)            |
| `bun run dev:backend`                      | только backend, `bun --watch`                                                                                           |
| `bun run dev:frontend`                     | только Vite                                                                                                             |
| `bun run build`                            | production-сборка фронтенда в `apps/frontend/dist`                                                                      |
| `bun run start`                            | backend, который отдаёт собранный фронтенд                                                                              |
| `bun run typecheck`                        | `tsc` для shared и backend + `svelte-check` для frontend                                                                |
| `bun run lint`                             | ESLint                                                                                                                  |
| `bun run format`                           | Prettier (запись); `format:check` — проверка                                                                            |
| `bun test`                                 | Bun Test: backend и логика frontend                                                                                     |
| `bun run db:generate`                      | Сгенерировать миграцию из `apps/backend/src/db/schema.ts`                                                               |
| `bun run db:migrate`                       | Применить миграции (`DATABASE_PATH`)                                                                                    |
| `bun run db:backup`                        | Резервная копия работающей базы (`VACUUM INTO`) с проверкой                                                             |
| `bun run db:audit`                         | Выражения Drizzle, которые построены, но не исполнены                                                                   |
| `bun run --cwd apps/frontend i18n:compile` | Скомпилировать сообщения Paraglide (`messages/*.json` → `src/paraglide/`); `dev`, `build` и `typecheck` делают это сами |
| `bun run --cwd apps/backend proto`         | Прототип Telegram-интеграции (этап 0), нужен настоящий токен                                                            |

Вложенные скрипты вызывайте как `bun run --cwd <пакет> <скрипт>`: форма
`bun --cwd <пакет> run <скрипт>` в Bun 1.4 печатает справку и ничего не запускает, а конвейер
с `&&` при этом завершается успешно.

После каждого изменения запускайте `bun run typecheck`, `bun run lint`, `bun test`,
`bun run build` и `bun run format:check`. Обновляйте `docs/PROGRESS.md`: реализовано / покрыто
тестами / проверено вручную / требует проверки / известные ограничения.

## Структура

```
apps/backend/src/
  app.ts                 Hono-приложение: middleware, маршруты, статика фронтенда
  index.ts               Точка входа: конфигурация, миграции, сервер, бот, воркер, shutdown
  bot/                   Клиент grammy, обработчики update, запуск (polling/webhook) и ретраи
  config/                Окружение (zod), тексты бота и сообщений, пути
  db/                    SQLite-клиент, схема Drizzle, migrator
  middleware/            auth, csrf, rate limit, request id, ошибки, валидация
  modules/<домен>/       routes + service для auth, teams, invitations, projects, todo-lists,
                         todo-items, sharing, users
  services/              Публикация и синхронизация сообщений, форматтер, TelegramApi, ссылки
  workers/               Воркер outbox-заданий синхронизации
  proto/                 Прототип этапа 0 (отдельный автономный сервер)
  test/                  Тесты, helpers (FakeTelegramApi), фикстуры
apps/backend/drizzle/    SQL-миграции и журнал Drizzle Kit
apps/frontend/src/
  pages/ components/     Экраны и компоненты Svelte 5
  features/list/         ListSync — оптимистичные изменения и конфликт версий (чистый TS)
  features/sort/         Drag-and-drop (действие `sortable`, расчёт позиции)
  services/              API-клиент, опрос, фасад Telegram SDK, загрузка скрипта Telegram и шрифтов
  stores/                Состояние (`.svelte.ts`): session, locale, router, teams, todoList, toasts
  lib/                   Чистые функции: маршрутизация, форматирование, выбор языка
apps/frontend/messages/          Сообщения интерфейса ru.json и en.json (формат inlang)
apps/frontend/project.inlang/    Настройки Paraglide JS; результат компиляции — src/paraglide/ (в .gitignore)
packages/shared/src/     Типы, zod-схемы, константы, enums, утилиты
```

Правило зависимостей: `apps/*` импортируют `packages/shared`, но не друг друга. Frontend
импортирует из shared только подпути `constants`, `enums`, `utils` и типы — корневой импорт
потянет zod в бандл. Типы из корня — только как `import type { … } from '@todolite/shared'`:
импорт с одними inline-спецификаторами (`import { type A } from '@todolite/shared'`) сборщик
сохраняет как настоящий, и zod снова попадает в бандл (лишние 87 КБ).

## Инварианты — нарушать нельзя

- **Токен бота — только на backend.** Во фронтенде нет и не может быть `TELEGRAM_BOT_TOKEN`.
- **Никаких секретов в логах**: без `initData`, подписанных ссылок, сессионных cookie и токенов.
  При логировании ошибок grammy передавайте объект ошибки сериализатору логгера, а не её поля.
- **Dev-вход невозможен в production**: `NODE_ENV=production` + `DEV_AUTH_ENABLED=true` —
  ошибка конфигурации при старте. `GET/POST /auth/dev` отвечают 404, если dev-вход выключен.
- **Каждая проверка доступа — на backend.** Frontend лишь скрывает кнопки. Проекты, списки и
  задачи ищутся только через команды, в которых состоит пользователь, — иначе 404, а не 403
  (существование не раскрываем). Команда, в которой пользователь не состоит, — 403
  `NOT_TEAM_MEMBER`.
- **`inline_message_id` не гарантирован.** Нельзя предполагать, что он придёт: регистрация
  публикации идёт и по `chosen_inline_result`, и по нажатию кнопки «Подключить обновления».
  Не обещайте синхронизацию незарегистрированных сообщений.
- **Telegram в тестах — только мок** (`FakeTelegramApi` в `apps/backend/src/test/helpers.ts`).
  Автоматические тесты никогда не ходят в сеть и не выдают себя за реальную проверку.
- **Не имитировать результаты.** Если реальная проверка не выполнялась — в `docs/PROGRESS.md`
  она помечается «требует проверки», а не «проверено».
- **Старая версия списка никогда не перезаписывает новую.** Изменение задачи и задание
  синхронизации записываются в одной транзакции; воркер редактирует сообщение только вперёд
  по версии.
- **Один экземпляр.** SQLite, воркер и bot (polling или webhook) не рассчитаны на параллельный
  запуск нескольких копий.

## Соглашения

- TypeScript strict, без `any` и `as any`. Комментарии в новом коде — на языке окружающего файла
  (backend — английский, frontend — русский).
- Без заглушек вместо бизнес-логики и без пустых методов. Без лишних абстракций: новый слой
  нужен только при втором реальном использовании.
- Новые зависимости — только при объективной необходимости. Запрещены React, Next.js, NestJS,
  Express, Prisma, PostgreSQL, Redis, RabbitMQ.
- Запрос: zod-схема в `packages/shared/src/schemas` → `parseJsonBody` / `parseParams` в route →
  функция в `service.ts` → доступ через `modules/teams/access.ts`. Ошибки — фабриками из
  `utils/errors.ts`; сообщения для пользователей — на русском.
- Схема БД: правка в `db/schema.ts` → `bun run db:generate` → коммит SQL в
  `apps/backend/drizzle/`. Внутри `withTransaction` — только синхронные вызовы Drizzle.
- Текст интерфейса — сообщения Paraglide JS: запись в `apps/frontend/messages/ru.json` и `en.json`
  (ключи `snake_case`), в коде — `import { m } from '…/paraglide/messages.js'` и `m.ключ()` или
  `m.ключ({ параметр })`. Оба каталога содержат одни и те же ключи и подстановки — это проверяет
  `lib/i18n.test.ts`. Сообщение выбирается только явным обращением `m.ключ`, не по вычисленному
  ключу. Не храните результат `m.ключ()` в состоянии: текст вычисляется при каждом вызове и так
  следует за языком интерфейса (`stores/locale`). Новый язык: запись в `LOCALES`
  (`packages/shared/src/enums/locale.ts`), `locales` в `project.inlang/settings.json` и новый
  каталог в `messages/`. Доступность: у кнопок-иконок есть `aria-label`, у полей — подписи.
- Фронтенд: Svelte 5 runes (`$state`, `$derived`, `$props`), без stores из Svelte 4. SDK Telegram —
  только через фасад `services/telegram.ts`.

## Известные подводные камни

- `bun:sqlite` держит файл базы открытым, пока не собраны prepared-статементы. Тест, удаляющий
  временную базу, должен вызвать `Bun.gc(true)` после `client.close()`.
- При редактировании в строке не вешайте логику на `blur` поля, если по соседству есть кнопка:
  `blur` уберёт кнопку из DOM раньше, чем сработает `click` (см. `TodoItem.svelte`).
- Публикация в тестах создаёт уже выполненное задание синхронизации — считайте не абсолютное
  число заданий, а разницу.
- Контейнер стартует от root только ради `chown /app/data` (платформы вроде Railway монтируют тома
  от root) и сразу переключается на `bun` через `su-exec`. Что должно выполняться от `bun`,
  пишите в entrypoint после блока `if [ "$(id -u)" = "0" ]`.
- В `Dockerfile` нельзя объявлять `VOLUME`: Railway из-за неё отклоняет всю сборку. Том для
  Compose объявлен в `docker-compose.yml`, для Railway подключается в панели — в обоих случаях
  это `/app/data`.
- `chmod 444` на Windows не делает файл read-only для SQLite: такой тест помечайте
  `test.skipIf(process.platform === 'win32')` и проверяйте сценарий в Linux-контейнере.
- Пустой именованный том в Docker Desktop получает владельца из образа. Чтобы воспроизвести том
  управляемой платформы (владелец `root`), том должен быть непустым.
- `bot.start()` в grammy разрешается только после остановки бота. Не ждите его: о запуске
  сигнализирует `onStart` (см. `startLongPolling` в `bot/lifecycle.ts`). Таймаут опроса должен
  оставаться короче общего таймаута API (`POLLING_TIMEOUT_SEC` < `API_TIMEOUT_MS`).
- Тесты запуска бота работают с настоящим клиентом grammy, где заменён только `fetch`. В тестовых
  записях update команда должна нести сущность `bot_command` — иначе grammy не считает сообщение
  командой и срабатывает общий обработчик.
- Пустое значение в `.env` означает «переменная не задана». Новые необязательные переменные
  добавляйте в `.env.example` пустыми: `config.test.ts` проверяет, что свежая копия стартует.
- Результат компиляции Paraglide (`apps/frontend/src/paraglide/`) в git не попадает. После чистого
  клона `svelte-check` и `tsc` не найдут `./paraglide/messages.js`, пока не выполнен
  `bun run --cwd apps/frontend i18n:compile`; `bun run typecheck`, `build` и `dev` компилируют сами,
  а `bun test` от скомпилированных сообщений не зависит — не добавляйте в тесты импорт `m`.
- Структура компиляции Paraglide закреплена в `project.inlang/paraglide.config.js`
  (`outputStructure: 'locale-modules'`) — не убирайте. Без неё плагин пишет в один каталог три
  разных структуры: dev — `locale-modules`, сборка — `virtual-modules` с импортом
  `virtual:paraglide/…`, которого сервер разработки не знает. Тогда `bun run build` при работающем
  `bun run dev` ломает приложение в `dev` («Failed to resolve import "virtual:paraglide/…"») до
  перезапуска сервера разработки.
- На десктопе полосы прокрутки занимают место, а не накладываются на страницу (в обычном браузере
  измерено, в Telegram Desktop ошибку нашёл владелец проекта). Приложение ровно высотой в окно,
  поэтому любой перелив вбок даёт горизонтальную полосу, а из-за неё — вертикальную. Колонка
  приложения — 512 px (`max-w-lg`), и элемент с отрицательными полями на окне шириной до 528 px
  вылезает за край. `html` имеет `overflow-x: hidden` только как страховка: полоса не появится,
  но контент за краем обрежется. Вёрстку проверяйте измерением
  `document.documentElement.scrollWidth === clientWidth` при ширине окна от 320 px — при скрытой
  прокрутке перелив так и виден.
- Формы множественного числа в каталоге — массив с одним вариантом выбора:
  `"ключ": [{ "declarations": […], "selectors": […], "match": { "countPlural=one": …, "countPlural=*": … } }]`.
  Без обёртки-массива компилятор считает `declarations` и `match` вложенными сообщениями и выдаёт
  функции с текстом «input count» вместо форм слова.
- `setLocale()` в Paraglide по умолчанию перезагружает страницу. Приложение вызывает его с
  `{ reload: false }` и читает язык из `stores/locale` (`overwriteGetLocale`) — смена языка
  перерисовывает интерфейс без перезагрузки.
