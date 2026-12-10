# База данных

Одна база SQLite (`bun:sqlite`), схема описана в `apps/backend/src/db/schema.ts` (Drizzle ORM),
миграции — SQL-файлы в `apps/backend/drizzle/`, применяется через `migrate()` из
`drizzle-orm/bun-sqlite/migrator`.

## Соглашения

- Первичные ключи — UUID (`TEXT`).
- Время — `INTEGER` в миллисекундах UTC (в API отдаётся ISO-8601).
- Каждый внешний ключ индексирован; `PRAGMA foreign_keys = ON` — SQLite следит за ссылочной
  целостностью (по умолчанию она выключена).
- Уникальность обеспечивается индексами на уровне базы, а не только проверками в коде: при
  гонке запросов лишний INSERT получает ошибку уникальности.

## Прагмы (`apps/backend/src/db/client.ts`)

| Прагма         | Значение | Зачем                                                             |
| -------------- | -------- | ----------------------------------------------------------------- |
| `journal_mode` | `WAL`    | читатели не блокируют писателя и наоборот; запись не тормозит API |
| `foreign_keys` | `ON`     | каскады и `RESTRICT` работают                                     |
| `busy_timeout` | `5000`   | писатель ждёт блокировку 5 с вместо ошибки `SQLITE_BUSY`          |
| `synchronous`  | `NORMAL` | в режиме WAL достаточно надёжен и заметно быстрее `FULL`          |

## Таблицы

### users

| Колонка                                      | Тип     | Примечание                                                     |
| -------------------------------------------- | ------- | -------------------------------------------------------------- |
| `id`                                         | TEXT PK |                                                                |
| `telegram_id`                                | INTEGER | UNIQUE; идентификатор пользователя Telegram                    |
| `username`                                   | TEXT    |                                                                |
| `first_name`                                 | TEXT    |                                                                |
| `last_name`                                  | TEXT    |                                                                |
| `photo_url`                                  | TEXT    |                                                                |
| `language_code`                              | TEXT    | язык клиента Telegram из initData                              |
| `locale`                                     | TEXT    | язык интерфейса из настроек (`ru` \| `en`); `NULL` — не выбран |
| `created_at`, `updated_at`, `last_active_at` | INTEGER |                                                                |

### teams

| Колонка                    | Тип     | Примечание                                 |
| -------------------------- | ------- | ------------------------------------------ |
| `id`                       | TEXT PK |                                            |
| `name`                     | TEXT    |                                            |
| `owner_id`                 | TEXT FK | → `users.id`, `ON DELETE RESTRICT`         |
| `is_personal`              | INTEGER | личная команда, создаётся при первом входе |
| `created_at`, `updated_at` | INTEGER |                                            |
| `deleted_at`               | INTEGER | мягкое удаление                            |

Индекс: `teams_owner_id_idx(owner_id)`.

### team_members

`id`, `team_id` FK (cascade), `user_id` FK (cascade), `role` (`owner` | `member`), `joined_at`.

Индексы: UNIQUE `team_members_team_user_idx(team_id, user_id)`, `team_members_user_id_idx(user_id)`.

### team_invitations

`id`, `team_id` FK (cascade), `token_hash` (UNIQUE), `token_encrypted`, `created_by` FK,
`expires_at` (создание + 7 дней), `revoked_at`, `created_at`.

Индекс: `team_invitations_team_id_idx(team_id)`.

### projects

`id`, `team_id` FK (cascade), `name`, `description`, `color`, `icon`, `position`, `created_by` FK,
`created_at`, `updated_at`, `deleted_at` (мягкое удаление).

Индекс: `projects_team_id_idx(team_id)`.

### todo_lists

`id`, `project_id` FK (cascade), `title`, `position`, **`version`** (счётчик изменений, стартует с 1),
`created_by` FK, `created_at`, `updated_at`, `deleted_at` (мягкое удаление).

Индекс: `todo_lists_project_id_idx(project_id)`.

### todo_items

`id`, `todo_list_id` FK (cascade), `title`, `status` (`default` | `in_progress` | `done`),
`position`, `created_by` FK, `updated_by` FK, `created_at`, `updated_at`,
`completed_at` (ставится при переходе в `done`, сбрасывается при выходе из него).

Индекс: `todo_items_todo_list_id_idx(todo_list_id)`. Задачи удаляются жёстко: их история для
обновления сообщений не нужна.

### todo_list_shares

Публичная ссылка списка. `id`, `todo_list_id` FK (cascade), `token_hash` (UNIQUE),
`token_encrypted`, `created_by` FK, `revoked_at`, `created_at`.

Индексы: `todo_list_shares_todo_list_id_idx(todo_list_id)` и частичный уникальный
`todo_list_shares_active_idx(todo_list_id) WHERE revoked_at IS NULL` — не больше одной
действующей ссылки на список.

### telegram_share_attempts

Одна попытка публикации: подготовленное сообщение или ссылка на inline-запрос. `id`, `share_id` FK
(cascade), `result_id` (UNIQUE — id inline-результата, по нему приходит регистрация),
`prepared_message_id`, `created_by` FK, `status` (`prepared` | `consumed` | `expired`),
`expires_at` (создание + 1 час), `created_at`.

Индекс: `telegram_share_attempts_share_id_idx(share_id)`.

### telegram_publications

Одно опубликованное сообщение, которое бот умеет редактировать. `id`, `share_id` FK (cascade),
`todo_list_id` FK (cascade), `inline_message_id`, `chat_id`, `message_id`,
`last_synced_version`, `last_message_hash`, `status`, `last_error`, `last_synced_at`,
`created_at`, `updated_at`.

| Статус     | Значение                                                                    |
| ---------- | --------------------------------------------------------------------------- |
| `active`   | редактируется и поддерживается в актуальном состоянии                       |
| `inactive` | Telegram отказал окончательно (сообщение удалено, бот заблокирован и т. п.) |
| `closed`   | доставлено финальное уведомление «список удалён» / «доступ закрыт»          |

Индексы и ограничения:

- UNIQUE `telegram_publications_inline_msg_idx(inline_message_id)`;
- UNIQUE `telegram_publications_chat_msg_idx(chat_id, message_id)`;
- `telegram_publications_todo_list_id_idx(todo_list_id)`, `telegram_publications_share_id_idx(share_id)`;
- CHECK `telegram_publications_target_check`: заполнен `inline_message_id` **или** пара
  `chat_id` + `message_id`.

Уникальные индексы делают регистрацию идемпотентной: повторное `chosen_inline_result` или
нажатие кнопки не создаёт вторую запись о том же сообщении.

### sync_jobs

Outbox заданий синхронизации. `id`, `todo_list_id` FK (cascade), `target_version`, `status`
(`pending` | `running` | `done` | `failed`), `attempts`, `available_at`, `locked_at`,
`last_error`, `created_at`, `updated_at`.

Индексы:

- `sync_jobs_status_available_idx(status, available_at)` — выборка заданий к исполнению;
- `sync_jobs_todo_list_id_idx(todo_list_id)`;
- частичный уникальный `sync_jobs_open_list_idx(todo_list_id) WHERE status IN ('pending','running')`
  — не больше одного открытого задания на список.

| Статус    | Значание                                                                   |
| --------- | -------------------------------------------------------------------------- |
| `pending` | ждёт `available_at` (debounce, задержка повтора)                           |
| `running` | взято исполнителем; аренда — 60 с, после чего может быть подхвачено другим |
| `done`    | все активные публикации доведены до `target_version`                       |
| `failed`  | исчерпан лимит попыток (20)                                                |

Выполненные и отказавшие задания старше 24 часов удаляются воркером (раз в час).

### sessions

`id`, `user_id` FK (cascade), `token_hash` (UNIQUE, SHA-256 значения cookie), `created_at`,
`expires_at`, `last_seen_at`.

Индексы: `sessions_user_id_idx(user_id)`, `sessions_expires_at_idx(expires_at)`. Просроченная
сессия удаляется при первой же попытке её использовать.

## Схема связей

```
users ──┬── teams ──────────┬── projects ──── todo_lists ──┬── todo_items
        │      │            │                              ├── todo_list_shares ── telegram_share_attempts
        │      │            │                              │          │
        │      │            │                              │          └── telegram_publications ──┐
        │      │            │                              └── sync_jobs (outbox)                │ (todo_list_id)
        │      ├── team_members
        │      ├── team_invitations
        │      └── (owner_id → users)
        └── sessions
```

## Миграции

```bash
# 1. Правка apps/backend/src/db/schema.ts
bun run db:generate     # 2. новый SQL-файл в apps/backend/drizzle/ + журнал и снимок в drizzle/meta
bun run db:migrate      # 3. применить к базе из DATABASE_PATH (по умолчанию ./data/app.sqlite)
```

Миграции применяются автоматически при старте сервера и в entrypoint контейнера — отдельный шаг
при развёртывании не нужен. Откат миграций не поддерживается: исправляйте новой миграцией.
Сгенерированные файлы не редактируйте вручную: Drizzle Kit сверяет журнал с базой.

Файлы миграций: `0000_init.sql` — вся схема, `0001_users_locale.sql` — колонка `users.locale`.

`bun run db:generate` только читает схему и не подключается к базе. `DATABASE_PATH` из
`apps/backend/drizzle.config.ts` нужен одному Drizzle Kit для его собственных команд работы с базой
(`migrate`, `studio`); приложение применяет миграции само.

## Резервное копирование

В режиме WAL последние изменения лежат в `app.sqlite-wal`, а не в основном файле. Проверено на
работающем сервере: обычная копия `app.sqlite` содержала **0 таблиц**, хотя в базе уже были
команды и задачи. Поэтому **копировать один `app.sqlite` при работающем процессе нельзя**.

### Способ 1 — без остановки приложения (рекомендуется)

`apps/backend/src/db/backup-cli.ts` выполняет `VACUUM INTO`: читает базу с учётом WAL и записывает
отдельный согласованный файл, затем проверяет копию (`integrity_check`, `foreign_key_check`).
Существующий файл перезаписывать скрипт отказывается.

```bash
mkdir -p backups
docker compose exec app bun apps/backend/src/db/backup-cli.ts /app/data/backup.sqlite
docker compose cp app:/app/data/backup.sqlite "backups/todolite-$(date +%F).sqlite"
docker compose exec app rm /app/data/backup.sqlite
```

Без Docker: `bun run db:backup [файл-копии]` (источник — `DATABASE_PATH`; по умолчанию копия
кладётся рядом с именем `<база>-<дата>.backup.sqlite`).

Копия содержит те же данные, что и база: токены ссылок в ней зашифрованы `SESSION_SECRET`, а хэши
сессий позволяют пользоваться действующими сессиями. Защищайте бэкапы так же, как базу.

### Способ 2 — с остановкой приложения

Копируйте **все** файлы базы из каталога данных (`app.sqlite`, `app.sqlite-wal`, `app.sqlite-shm`),
а не только основной файл:

```bash
docker compose stop app
docker run --rm -v todolite_todolite-data:/data -v "$PWD/backups":/backup alpine \
  tar -C /data -czf "/backup/todolite-$(date +%F).tar.gz" .
docker compose start app
```

### Восстановление

Приложение должно быть остановлено; остатки старой базы удаляются целиком — WAL от другой базы
для SQLite невалиден.

```bash
docker compose down
# из копии способа 1 (один файл):
docker run --rm -v todolite_todolite-data:/data -v "$PWD/backups":/backup alpine \
  sh -c "rm -f /data/app.sqlite* && cp /backup/todolite-YYYY-MM-DD.sqlite /data/app.sqlite"
# или из архива способа 2:
docker run --rm -v todolite_todolite-data:/data -v "$PWD/backups":/backup alpine \
  sh -c "rm -rf /data/* && tar -C /data -xzf /backup/todolite-YYYY-MM-DD.tar.gz"
docker compose up -d
```

Владельца файлов менять вручную не нужно: команды выше создают их от root, а entrypoint при
старте передаёт каталог базы пользователю `bun`. Проверено: сервер, поднятый на восстановленной
копии, отдаёт команды и задачи, существовавшие на момент бэкапа.

Проверить копию вручную: `bun -e "console.log(new (require('bun:sqlite').Database)(process.argv[1], { readonly: true }).query('PRAGMA integrity_check').get())" backups/todolite-YYYY-MM-DD.sqlite`.
