# REST API

Base URL: `/api/v1`. Формат — JSON (UTF-8). Максимальный размер тела — 256 КБ; тело не в UTF-8
отклоняется с 422.

## Аутентификация

Сессия — HttpOnly-cookie `todolite_session` (`SameSite=Lax`, `Secure` в production), которую
устанавливает `POST /auth/telegram` (или `POST /auth/dev` вне production). Эндпоинты с пометкой
«auth» без действующей сессии отвечают `401 UNAUTHORIZED`.

Для методов, меняющих состояние (POST, PUT, PATCH, DELETE), проверяется источник: заголовок
`Sec-Fetch-Site: same-origin|none` или `Origin` / `Referer` из `ALLOWED_ORIGINS` (и `APP_URL`).
Иначе — `403 CSRF_REJECTED`. Браузерные клиенты отправляют `Origin` автоматически; скрипты
(`curl`) должны прислать его сами.

## Формат ошибки

Все ответы с кодом ≥ 400 имеют один вид:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Некорректные данные",
    "details": [{ "path": "title", "message": "Задача не может быть пустым" }]
  }
}
```

| HTTP | Код                       | Когда                                                             |
| ---- | ------------------------- | ----------------------------------------------------------------- |
| 401  | `UNAUTHORIZED`            | нет сессии или она истекла                                        |
| 401  | `INVALID_INIT_DATA`       | подпись или срок initData не прошли проверку                      |
| 403  | `CSRF_REJECTED`           | запрос не из доверенного источника                                |
| 403  | `FORBIDDEN`               | действие недоступно (например, удалить владельца из команды)      |
| 403  | `OWNER_ONLY`              | действие только для владельца команды; он же не может её покинуть |
| 403  | `NOT_TEAM_MEMBER`         | пользователь не состоит в команде                                 |
| 404  | `NOT_FOUND`               | объект не найден или недоступен пользователю                      |
| 409  | `VERSION_CONFLICT`        | версия списка устарела; в `error.current` — актуальное состояние  |
| 410  | `INVITATION_EXPIRED`      | приглашение истекло                                               |
| 410  | `INVITATION_REVOKED`      | приглашение отозвано                                              |
| 410  | `LIST_DELETED`            | список или его проект удалён (для участника команды)              |
| 413  | `PAYLOAD_TOO_LARGE`       | тело больше 256 КБ                                                |
| 422  | `VALIDATION_ERROR`        | невалидные данные (`details` — по полям)                          |
| 422  | `LIMIT_REACHED`           | лимит: не более 30 задач в списке                                 |
| 422  | `INVALID_ORDER`           | массив сортировки не совпадает с составом списка                  |
| 429  | `RATE_LIMITED`            | превышен лимит запросов                                           |
| 503  | `TELEGRAM_NOT_CONFIGURED` | бот не настроен — публикация и приглашения недоступны             |
| 500  | `INTERNAL_ERROR`          | внутренняя ошибка (без подробностей в ответе)                     |

`details` есть только у `VALIDATION_ERROR`; `current` — только у `VERSION_CONFLICT` и только
для авторизованного участника команды. Сообщения (`message` и в `details`) приходят на русском —
это тексты бэкенда, клиент показывает их как есть.

## Rate limit

Скользящее окно 60 секунд по IP: `POST /auth/telegram` — 20, `POST /auth/dev` — 60,
`POST …/share` — 30, `GET …/preview` приглашения — 120, `POST …/accept` — 30,
`GET /shared/lists/:token` — 240. Отключается переменной `RATE_LIMIT_ENABLED=false`.

## Служебное

### `GET /health`

Без аутентификации. `200` при здоровой базе, иначе `503`.

```json
{ "status": "ok", "database": "ok", "telegram": true, "syncWorker": true }
```

`telegram` — есть ли клиент Bot API (бот настроен и не выключен через `BOT_MODE=off`);
`syncWorker` — запущен ли воркер синхронизации. Это фактическое состояние процесса, а не только
конфигурация.

## Auth

| Метод  | Путь             | Тело                          | Успех                              |
| ------ | ---------------- | ----------------------------- | ---------------------------------- |
| `POST` | `/auth/telegram` | `{ "initData": "…" }`         | `200 { user }`                     |
| `GET`  | `/auth/dev`      | —                             | `200 { enabled, users }` или `404` |
| `POST` | `/auth/dev`      | `{ "telegramId": 100000001 }` | `200 { user }`                     |
| `POST` | `/auth/logout`   | —                             | `204`                              |
| `GET`  | `/auth/me`       | —                             | `200 { user }` (auth)              |

`POST /auth/telegram` — единственный вход в production: проверяется подпись initData и срок
`auth_date`. `503 TELEGRAM_NOT_CONFIGURED`, если токен бота не задан. `/auth/dev` существует
только при `DEV_AUTH_ENABLED=true` вне production; каждый тестовый пользователь в `users` несёт
`languageCode` — язык клиента Telegram, который он имитирует (`ru`, `en`, `de`, `ru`).

```json
{
  "user": {
    "id": "uuid",
    "telegramId": 100000001,
    "username": "alice_dev",
    "firstName": "Алиса",
    "lastName": "Тест",
    "photoUrl": null,
    "languageCode": null,
    "locale": null,
    "createdAt": "2026-12-10T00:00:00.000Z"
  }
}
```

`user` — один и тот же объект во всех ответах: `languageCode` — язык клиента Telegram из initData,
`locale` — язык интерфейса, выбранный в настройках (`ru` | `en`); `null` — не выбран, тогда клиент
пользуется языком Telegram или устройства.

## Users (auth)

| Метод   | Путь        | Тело                 | Успех          | Особое                        |
| ------- | ----------- | -------------------- | -------------- | ----------------------------- |
| `PATCH` | `/users/me` | `{ "locale": "en" }` | `200 { user }` | язык вне `ru` \| `en` — `422` |

Сохраняет язык интерфейса в аккаунте; вход через Telegram это значение не перезаписывает.

## Teams (auth)

| Метод    | Путь                         | Тело                                    | Успех                 | Особое                             |
| -------- | ---------------------------- | --------------------------------------- | --------------------- | ---------------------------------- |
| `GET`    | `/teams`                     | —                                       | `200 { teams }`       |                                    |
| `POST`   | `/teams`                     | `{ name }`                              | `201 { team }`        |                                    |
| `GET`    | `/teams/:id`                 | —                                       | `200 { team }`        | `404`, `403 NOT_TEAM_MEMBER`       |
| `PATCH`  | `/teams/:id`                 | `{ name }`                              | `200 { team }`        | владелец                           |
| `DELETE` | `/teams/:id`                 | —                                       | `204`                 | владелец; мягкое удаление          |
| `GET`    | `/teams/:id/members`         | —                                       | `200 { members }`     |                                    |
| `DELETE` | `/teams/:id/members/:userId` | —                                       | `204`                 | владелец; владельца удалить нельзя |
| `POST`   | `/teams/:id/leave`           | —                                       | `204`                 | владелец получить `403 OWNER_ONLY` |
| `GET`    | `/teams/:id/invitations`     | —                                       | `200 { invitations }` | владелец                           |
| `POST`   | `/teams/:id/invitations`     | —                                       | `201 { invitation }`  | владелец; не для личной команды    |
| `GET`    | `/teams/:id/projects`        | —                                       | `200 { projects }`    | со статистикой (`stats`)           |
| `POST`   | `/teams/:id/projects`        | `{ name, description?, color?, icon? }` | `201 { project }`     |                                    |

Название команды — 1–64 символа. Личная команда (`isPersonal: true`) создаётся при первом входе,
остаётся первой в списке и не принимает приглашения (`422`).

```json
{
  "team": {
    "id": "uuid",
    "name": "Запуск приложения",
    "ownerId": "uuid",
    "role": "owner",
    "isPersonal": false,
    "memberCount": 2,
    "createdAt": "2026-12-10T00:00:00.000Z"
  }
}
```

## Invitations (auth)

| Метод    | Путь                          | Успех                                                             | Особое                                           |
| -------- | ----------------------------- | ----------------------------------------------------------------- | ------------------------------------------------ |
| `GET`    | `/invitations/:token/preview` | `200 { teamId, teamName, inviterName, alreadyMember, expiresAt }` | `404`, `410`                                     |
| `POST`   | `/invitations/:token/accept`  | `200 { teamId, joined }`                                          | идемпотентно: повторно `joined: false`           |
| `DELETE` | `/invitations/:id`            | `204`                                                             | владелец команды; `404`, повторный отзыв — `410` |

`:token` — 43 символа base64url из ссылки `https://t.me/<бот>/<app>?startapp=invite_<token>`.
Ссылка действует 7 дней, воспользоваться может несколько человек. Просмотр доступен любому
вошедшему пользователю: до вступления он видит название команды и имя пригласившего.

## Projects (auth)

| Метод    | Путь                  | Тело                                     | Успех             |
| -------- | --------------------- | ---------------------------------------- | ----------------- |
| `GET`    | `/projects/:id`       | —                                        | `200 { project }` |
| `PATCH`  | `/projects/:id`       | `{ name?, description?, color?, icon? }` | `200 { project }` |
| `DELETE` | `/projects/:id`       | —                                        | `204`             |
| `GET`    | `/projects/:id/lists` | —                                        | `200 { lists }`   |
| `POST`   | `/projects/:id/lists` | `{ title }`                              | `201 { list }`    |

`color` — один из десяти цветов палитры (`#3390ec` по умолчанию), `icon` — один из десяти
эмодзи или `null`. Название — 1–100, описание — до 500 символов. Удаление проекта удаляет его
списки (мягкое удаление) и запускает замену опубликованных сообщений уведомлением.

## Todo lists (auth)

| Метод    | Путь                       | Тело                            | Успех                   |
| -------- | -------------------------- | ------------------------------- | ----------------------- |
| `GET`    | `/lists/:id`               | —                               | `200 TodoListDetail`    |
| `PATCH`  | `/lists/:id`               | `{ title, version }`            | `200 TodoListDetail`    |
| `DELETE` | `/lists/:id?version=N`     | —                               | `204`                   |
| `POST`   | `/lists/:id/items`         | `{ title, version }`            | `201 { item, version }` |
| `PUT`    | `/lists/:id/items/reorder` | `{ itemIds: [uuid…], version }` | `200 { version }`       |
| `POST`   | `/lists/:id/share`         | —                               | `200 PrepareShare`      |
| `GET`    | `/lists/:id/shares`        | —                               | `200 { shares }`        |

`version` — версия списка, на которой основано изменение (см. [ARCHITECTURE.md](ARCHITECTURE.md)).
При расхождении — `409 VERSION_CONFLICT` с `error.current`.

```json
{
  "list": {
    "id": "uuid",
    "projectId": "uuid",
    "title": "Подготовка MVP",
    "position": 0,
    "version": 13,
    "createdAt": "…",
    "updatedAt": "…"
  },
  "items": [
    {
      "id": "uuid",
      "todoListId": "uuid",
      "title": "Создать репозиторий",
      "status": "done",
      "position": 0,
      "createdBy": "uuid",
      "updatedBy": "uuid",
      "createdAt": "…",
      "updatedAt": "…",
      "completedAt": "…"
    }
  ],
  "project": { "id": "uuid", "title": "Запуск приложения", "color": "#3390ec", "icon": "🚀" },
  "team": { "id": "uuid", "name": "Команда" },
  "role": "owner",
  "isShared": true
}
```

`POST /lists/:id/share` готовит публикацию: создаёт публичную ссылку, если её ещё нет, и просит
Telegram сохранить сообщение для `Telegram.WebApp.shareMessage`. Когда подготовленное сообщение
недоступно (старый клиент, пользователь не писал боту), ответ всё равно содержит всё для
резервного пути через `switchInlineQuery`:

```json
{
  "share": {
    "id": "uuid",
    "todoListId": "uuid",
    "url": "https://t.me/bot/app?startapp=list_<token>",
    "createdAt": "…",
    "publicationsCount": 0
  },
  "resultId": "uuid",
  "preparedMessageId": "AQAAAA…",
  "preparedMessageExpiresAt": "2026-12-10T01:00:00.000Z",
  "fallbackQuery": "share_<attemptId>"
}
```

Без настроенного бота — `503 TELEGRAM_NOT_CONFIGURED`. У списка может быть только одна
действующая ссылка: повторный вызов возвращает ту же.

## Todo items (auth)

| Метод    | Путь                   | Тело                           | Успех                   |
| -------- | ---------------------- | ------------------------------ | ----------------------- |
| `PATCH`  | `/items/:id`           | `{ title?, status?, version }` | `200 { item, version }` |
| `PATCH`  | `/items/:id/status`    | `{ status, version }`          | `200 { item, version }` |
| `DELETE` | `/items/:id?version=N` | —                              | `200 { version }`       |

`status` — `default` | `in_progress` | `done`. Название — 1–100 символов в одну строку.
`itemIds` при сортировке — полный набор id задач списка без повторов.

## Shares

| Метод    | Путь                   | Успех | Особое                                      |
| -------- | ---------------------- | ----- | ------------------------------------------- |
| `DELETE` | `/shares/:id`          | `204` | auth, владелец команды: отозвать ссылку     |
| `GET`    | `/shared/lists/:token` | `200` | без аутентификации: токен и есть полномочие |

```json
{
  "mode": "active",
  "list": { "title": "Подготовка MVP", "projectTitle": "Запуск приложения" },
  "items": [{ "title": "Создать репозиторий", "status": "done" }],
  "progress": { "total": 5, "done": 2, "percent": 40 },
  "memberListId": null
}
```

`mode`: `active` — список доступен; `revoked` — ссылка отозвана владельцем; `deleted` — список
удалён (в обоих случаях `list: null`, `items: []`). `memberListId` заполняется, если смотрящий
вошёл и состоит в команде, — клиент открывает ему полный список. Неизвестный токен — `404`.
Изменять задачи по публичной ссылке нельзя: эндпоинты редактирования требуют членства в команде.
