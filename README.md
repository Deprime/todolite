# TodoLite — совместные списки задач в Telegram Mini App

TodoLite — Telegram Mini App для совместных списков задач: команды, проекты, статусы задач и
приглашения по ссылке. Главная особенность — **публикация списка в любой чат Telegram**: сообщение
с содержимым списка отправляется от имени бота и **обновляется само**, когда задачи меняются.

Один репозиторий, один процесс: Telegram-бот, REST API и собранный фронтенд работают в одном
контейнере на Bun, данные хранятся в SQLite.

## Возможности

- Вход через Telegram (`initData`) и серверные сессии; для разработки интерфейса — dev-вход
  тестовыми пользователями (невозможен в production — процесс не стартует).
- Команды с ролями `owner` / `member`, личная команда, приглашения по ссылке на 7 дней.
- Проекты (цвет, иконка, описание) и списки задач: три статуса, быстрое добавление, изменение
  прямо в строке, сортировка перетаскиванием, лимит 30 задач.
- Одновременная работа: оптимистичные изменения, опрос каждые 4 с, разрешение конфликтов версий
  (409 → повтор на актуальной версии).
- Публикация списка в личный или групповой чат с автоматическим обновлением сообщения, повторами
  при ошибках и лимитах Telegram, резервным путём регистрации и уведомлением при удалении списка
  или отзыве ссылки.
- Доступ по ссылке только для чтения: получатель видит список, но не может менять задачи.

## Стек

Bun · TypeScript (strict) · Hono · SQLite (`bun:sqlite`) · Drizzle ORM + Drizzle Kit · Zod ·
grammy · Svelte 5 (runes) · Vite · Tailwind CSS · Lucide · Telegram Mini Apps SDK · Bun Test ·
ESLint · Prettier · Docker / Docker Compose.

## Структура репозитория

```
apps/backend      Hono API, бот, воркер синхронизации, миграции (drizzle/)
apps/frontend     Svelte 5 Mini App (Vite)
packages/shared   Типы, zod-схемы, константы и утилиты для backend и frontend
docs/             Архитектура, база данных, Telegram, API, развёртывание, прогресс
scripts/          bun dev (два процесса), entrypoint контейнера
```

## Быстрый старт (разработка без бота)

Нужен [Bun](https://bun.sh) 1.4.2 или новее. Docker и Node.js не требуются.

```bash
bun install
cp .env.example .env            # development-режим; бот не обязателен
echo "DEV_AUTH_ENABLED=true" >> .env
bun run dev                     # backend :3000 + Vite :5173
```

Откройте <http://localhost:5173> — вне Telegram приложение предлагает вход одним из четырёх
тестовых пользователей. Публикация и приглашения в этом режиме выдают «бот не настроен»: для них
нужен настоящий бот (см. [docs/TELEGRAM.md](docs/TELEGRAM.md)).

Собранный фронтенд отдаёт сам backend — так приложение выглядит в production:

```bash
bun run build
bun run start                   # http://localhost:3000
```

`bun run dev` рассчитан на порт 3000 у backend (прокси Vite настроен именно на него). Если порт
занят, запустите backend отдельно от собранного фронтенда — его отдаёт сам backend:

```bash
bun run build
PORT=3100 bun run dev:backend       # http://localhost:3100
```

## Запуск в Docker

```bash
cp .env.example .env            # заполните TELEGRAM_*, APP_URL, SESSION_SECRET, TELEGRAM_WEBHOOK_SECRET
docker compose up -d --build
docker compose logs -f app
```

Контейнер применяет миграции при каждом старте, слушает `127.0.0.1:3000` и хранит базу в именованном
томе. Перед ним нужен HTTPS-реверс-прокси и домен: Telegram принимает webhook и Mini App только по
`https://`. Подробности, примеры Caddy и nginx, резервное копирование — в
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Проверки

```bash
bun run typecheck     # tsc (shared, backend) + svelte-check (frontend)
bun run lint          # ESLint
bun run format:check  # Prettier
bun test              # Bun Test: backend (Telegram заменён моком) + логика frontend
bun run build         # production-сборка фронтенда
bun run db:audit      # выражения Drizzle, которые построены, но не исполнены
```

Остальные скрипты: `bun run dev:backend`, `bun run dev:frontend`, `bun run db:generate`,
`bun run db:migrate`, `bun run db:backup` — см. таблицу в [AGENTS.md](AGENTS.md).

## Документация

| Документ                                     | Содержание                                                          |
| -------------------------------------------- | ------------------------------------------------------------------- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Модули, слои, поток запросов, устройство синхронизации, frontend    |
| [docs/DATABASE.md](docs/DATABASE.md)         | Схема, индексы, миграции, WAL, резервное копирование                |
| [docs/TELEGRAM.md](docs/TELEGRAM.md)         | Регистрация бота, публикация и синхронизация, ограничения, чеклисты |
| [docs/API.md](docs/API.md)                   | REST API: эндпоинты, форматы, ошибки                                |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)     | Переменные окружения, Docker, HTTPS-прокси, webhook, бэкапы         |
| [docs/ROADMAP.md](docs/ROADMAP.md)           | План работ по этапам                                                |
| [docs/PROGRESS.md](docs/PROGRESS.md)         | Что реализовано, чем покрыто, что ещё требует проверки              |
| [AGENTS.md](AGENTS.md)                       | Правила работы с кодовой базой для агентов и контрибьюторов         |

## Статус проверки

Автоматические тесты проходят, production-образ собран и проверен в Docker. Но **реальная
интеграция с Telegram не проверялась**: среда разработки не имела токена бота и доступа к
`api.telegram.org`. Вход через клиент Telegram, публикация и обновление сообщений, поведение
клиентов реализованы по документации и покрыты моками, но требуют прогона по
[чеклисту с настоящим ботом](docs/TELEGRAM.md#чеклист-проверки-с-настоящим-ботом) перед выходом
в production.
