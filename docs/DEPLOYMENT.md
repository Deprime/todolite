# Развёртывание

## Требования

- Linux-сервер с Docker и Docker Compose (проверено на Docker 29) — либо Bun 1.4.2+ без Docker.
- Домен с действующим TLS-сертификатом: Telegram открывает Mini App и доставляет webhook только
  по `https://`.
- Исходящий доступ к `api.telegram.org` (бот, публикация, синхронизация).
- Один экземпляр: SQLite, воркер и бот не рассчитаны на параллельные копии.

Проверено в среде разработки: сборка образа, запуск контейнера, отказ при неверной конфигурации,
healthcheck, корректная остановка по SIGTERM, сохранение данных в томе, `docker compose up/down`,
запуск на томе с владельцем `root` (условие Railway). **Не проверялось:** запуск на реальном
сервере с доменом, реверс-прокси, доставка webhook от Telegram и развёртывание на самом Railway —
конфигурации прокси ниже приведены как примеры, условия Railway воспроизводились локально.

## Переменные окружения

Полный список с комментариями — в [`.env.example`](../.env.example). «Пр.» — обязательна в
production.

| Переменная                       | Пр. | По умолчанию           | Назначение                                                               |
| -------------------------------- | --- | ---------------------- | ------------------------------------------------------------------------ |
| `NODE_ENV`                       |     | `development`          | `production` включает строгие проверки конфигурации                      |
| `TELEGRAM_BOT_TOKEN`             | ✔   | —                      | токен бота от @BotFather                                                 |
| `TELEGRAM_BOT_USERNAME`          | ✔   | —                      | username бота без `@`; сверяется с `getMe` при запуске                   |
| `TELEGRAM_APP_SHORT_NAME`        | ✔   | —                      | short name Mini App                                                      |
| `TELEGRAM_WEBHOOK_SECRET`        | ✔   | —                      | секрет webhook: 16–256 символов, `A-Z a-z 0-9 _ -`                       |
| `APP_URL`                        | ✔   | —                      | публичный `https://`-адрес Mini App; должен совпадать с URL в @BotFather |
| `SESSION_SECRET`                 | ✔   | —                      | секрет для шифрования токенов и подписи cookie; от 32 символов           |
| `DEV_AUTH_ENABLED`               | ✘   | `false`                | dev-вход; в production **запрещён** — процесс не стартует                |
| `BOT_MODE`                       |     | `webhook` в production | `polling` \| `webhook` \| `off`; `off` выключает бота и публикацию       |
| `HOST`, `PORT`                   |     | `0.0.0.0`, `3000`      | адрес и порт HTTP-сервера                                                |
| `DATABASE_PATH`                  |     | `./data/app.sqlite`    | файл SQLite (в контейнере — том `/app/data`)                             |
| `TRUST_PROXY`                    |     | `false`                | брать IP из `X-Forwarded-For` для rate limit — **включите за прокси**    |
| `ALLOWED_ORIGINS`                |     | —                      | дополнительные источники для CSRF-проверки, через запятую                |
| `TELEGRAM_INIT_DATA_MAX_AGE_SEC` |     | `86400`                | срок действия initData                                                   |
| `SESSION_TTL_SEC`                |     | `2592000`              | срок сессии (30 дней), продлевается при активности                       |
| `SYNC_WORKER_ENABLED`            |     | `true`                 | воркер синхронизации сообщений                                           |
| `SYNC_DEBOUNCE_MS`               |     | `1000`                 | окно объединения изменений                                               |
| `TELEGRAM_APPLY_BOT_SETTINGS`    |     | `true`                 | включать inline-режим и feedback через Bot API при запуске               |
| `CSP_ENABLED`                    |     | `true`                 | заголовок Content-Security-Policy                                        |
| `RATE_LIMIT_ENABLED`             |     | `true`                 | rate limit чувствительных эндпоинтов                                     |
| `FRONTEND_DIST_PATH`             |     | `./apps/frontend/dist` | каталог собранного фронтенда                                             |

В production проверяются: наличие всех обязательных переменных, `APP_URL` начинается с
`https://`, длина `SESSION_SECRET` не меньше 32, `DEV_AUTH_ENABLED` выключен, `BOT_MODE` не равен
`polling`. При нарушении процесс выходит с сообщением на русском — это проверено на собранном
образе.

Пустое значение (`APP_URL=`) означает «переменная не задана»: `.env.example` можно копировать как
есть и заполнять по мере надобности.

Шрифты Inter и Noto Color Emoji браузер клиента загружает из Google Fonts; CSP сервера разрешает
`fonts.googleapis.com` и `fonts.gstatic.com`. Если у пользователя нет доступа к Google Fonts,
приложение работает на системных шрифтах — ничего настраивать не нужно. На сервере исходящий
доступ к Google Fonts не требуется.

## Docker Compose

```bash
cp .env.example .env
# заполните TELEGRAM_* и APP_URL, затем сгенерируйте два секрета:
bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"   # → TELEGRAM_WEBHOOK_SECRET
bun -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"   # → SESSION_SECRET

docker compose up -d --build
docker compose ps                       # STATUS: Up … (healthy)
docker compose logs -f app
curl -s http://127.0.0.1:3000/api/v1/health
```

Ожидаемый ответ: `{"status":"ok","database":"ok","telegram":true,"syncWorker":true}`.

Что делает конфигурация:

- образ многостадийный: зависимости → сборка фронтенда → runtime на `oven/bun:1.4.2-alpine`
  без dev-зависимостей;
- при каждом старте entrypoint передаёт каталог базы пользователю `bun`, переключается на него,
  применяет миграции и только затем запускает сервер. root выполняет только `chown` — это нужно
  там, где тома монтируются от root (Railway и другие управляемые платформы);
- база лежит в именованном томе `todolite-data` и переживает пересоздание контейнера (в
  `Dockerfile` нет инструкции `VOLUME`: Railway из-за неё отклоняет сборку, а Compose объявляет
  том сам);
- порт опубликован только на `127.0.0.1:3000` — наружу смотрит реверс-прокси;
- `restart: unless-stopped`, `healthcheck` каждые 30 с по `/api/v1/health`;
- `stop_grace_period: 25s`: при `docker stop` процесс останавливает приём update, HTTP и воркер,
  закрывает базу и выходит с кодом 0;
- журнал ограничен 10 МБ × 3 файла; `.env` не попадает в образ (`.dockerignore`).

Без Bun секреты можно получить так: `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`.

База недоступна для записи (чужой владелец, том только для чтения) — процесс выходит с одной
строкой `Не удалось открыть базу данных <путь>: …` вместо трассировки стека.

## Railway

Railway собирает `Dockerfile` из корня репозитория сам (`docker-compose.yml` ему не нужен) и даёт
публичный `https://`-домен, так что реверс-прокси и сертификат не требуются. Ниже — что нужно
сделать в панели Railway; детали интерфейса и тарифы сверяйте с
[документацией Railway](https://docs.railway.com/).

1. **Репозиторий.** `git init`, коммит и push на GitHub (`.env` в `.gitignore` — секреты в
   репозиторий не попадают), либо `railway up` из каталога проекта.
2. **Сервис.** New Project → «Deploy from GitHub repo». Railway найдёт `Dockerfile`; в журнале
   сборки будет `Using detected Dockerfile!`.
3. **Переменные** (Service → Variables): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`,
   `TELEGRAM_APP_SHORT_NAME`, `TELEGRAM_WEBHOOK_SECRET`, `APP_URL`, `SESSION_SECRET`,
   `TRUST_PROXY=true`. `APP_URL` — публичный домен Railway без слэша в конце.
4. **Домен.** Service → Networking → сгенерировать публичный HTTPS-домен (у Railway это адрес
   вида `https://<имя>.up.railway.app`). Этот же адрес укажите как URL Mini App в @BotFather.
5. **Том.** Подключить к сервису volume с mount path **`/app/data`** — без него база пропадает
   при каждом передеплое. Том подключается только здесь: инструкцию `VOLUME` в `Dockerfile`
   Railway не принимает и отклоняет сборку.
6. **Healthcheck.** В настройках сервиса указать путь `/api/v1/health`.
7. **После первого деплоя.** `https://<домен>/api/v1/health` → `"telegram":true,"syncWorker":true`;
   в журнале нет `Telegram is unreachable`; webhook виден в `getWebhookInfo`.

Что учтено со стороны Railway (по его документации и первой попытке деплоя) и проверено локально
в контейнере:

| Условие Railway                                                            | Как это работает в проекте                                                              |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Том монтируется от `root`; не-root образы получают ошибку прав             | entrypoint стартует от root, передаёт `/app/data` пользователю `bun` и сбрасывает права |
| Инструкция `VOLUME` в `Dockerfile` отклоняет сборку (`is not supported`)   | в `Dockerfile` её нет: том задаётся в `docker-compose.yml` либо в панели Railway        |
| Railway подставляет `PORT`, приложение должно слушать его                  | сервер слушает `PORT` из окружения (проверено с `PORT=8080`)                            |
| Healthcheck ждёт `200`; запросы приходят с `Host: healthcheck.railway.app` | `/api/v1/health` не фильтрует по Host (проверено)                                       |
| С томом нельзя использовать реплики                                        | совпадает с требованием «один экземпляр»                                                |
| При передеплое сервиса с томом — короткая пауза                            | допустимо для MVP                                                                       |
| Том 0.5 ГБ на Free и Trial, 5 ГБ на Hobby                                  | для SQLite достаточно                                                                   |

**Успешный деплой на самом Railway пока не подтверждён.** Первая попытка (10 декабря 2026)
остановилась на проверке Dockerfile: `docker VOLUME at Line 49 is not supported, use Railway
Volumes` — инструкция убрана. Условия Railway проверены воспроизведением в локальном Docker: том с
владельцем `root` (прежний образ на нём падал с `SQLiteError: attempt to write a readonly
database`, новый стартует), `PORT` из окружения, `Host` healthcheck-запроса.
По документации Railway для оплаты нужна банковская карта; актуальные тарифы — на
[странице планов](https://docs.railway.com/reference/pricing/plans).

## HTTPS-реверс-прокси

Адрес в @BotFather и `APP_URL` должны указывать на этот домен.

Caddy (сертификат получается автоматически):

```
todo.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

nginx (сертификат — например, через certbot):

```nginx
server {
    listen 443 ssl;
    server_name todo.example.com;

    ssl_certificate     /etc/letsencrypt/live/todo.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/todo.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

За прокси установите `TRUST_PROXY=true`, чтобы rate limit видел адрес клиента, а не прокси.
Прокси не должен отбрасывать заголовок `X-Telegram-Bot-Api-Secret-Token`: по нему webhook
отклоняется, если секрет не совпал.

## Webhook

Ничего настраивать вручную не нужно. При запуске с `BOT_MODE=webhook` (производственный режим по
умолчанию) приложение вызывает `setWebhook`:

- URL — `${APP_URL}/api/v1/telegram/webhook`;
- `secret_token` — `TELEGRAM_WEBHOOK_SECRET`;
- `allowed_updates` — `message`, `inline_query`, `chosen_inline_result`, `callback_query`.

Если Telegram недоступен в момент старта, регистрация повторяется в фоне (5 → 10 → 20 → 60 с),
а Mini App уже работает. Проверка после запуска:

```bash
curl -s "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getWebhookInfo"
```

В ответе `url` должен совпадать с указанным выше, `last_error_message` — пустой. После смены
домена или `APP_URL` перезапустите приложение: webhook перерегистрируется.

Для локальной разработки без публичного адреса служит `BOT_MODE=polling`, но URL Mini App в
@BotFather всё равно должен быть `https://` (например, туннель) — пошагово в
[TELEGRAM.md](TELEGRAM.md#локальная-проверка-с-настоящим-ботом). Long polling запрещён в
production.

## Резервное копирование

Копировать один `app.sqlite` при работающем приложении нельзя — последние изменения лежат в WAL.
Используйте сценарий `backup-cli.ts` (`VACUUM INTO` с проверкой копии):

```bash
docker compose exec app bun apps/backend/src/db/backup-cli.ts /app/data/backup.sqlite
docker compose cp app:/app/data/backup.sqlite "backups/todolite-$(date +%F).sqlite"
docker compose exec app rm /app/data/backup.sqlite
```

Пример записи в cron (03:00 каждый день):

```cron
0 3 * * * cd /opt/todolite && mkdir -p backups && docker compose exec -T app bun apps/backend/src/db/backup-cli.ts /app/data/backup.sqlite && docker compose cp app:/app/data/backup.sqlite "backups/todolite-$(date +\%F).sqlite" && docker compose exec -T app rm /app/data/backup.sqlite
```

Восстановление и вариант с остановкой — в [DATABASE.md](DATABASE.md). Бэкапы защищайте так же,
как базу: в них есть хэши действующих сессий.

## Обновление

```bash
git pull
docker compose up -d --build      # пересборка, затем перезапуск с применением миграций
```

Перед обновлением с миграциями сделайте резервную копию: откат миграций не поддерживается.
Откат на прежнюю версию образа возможен, только если схема базы не менялась.

## Запуск без Docker

```bash
bun install --frozen-lockfile
bun run build
NODE_ENV=production TELEGRAM_BOT_TOKEN=… TELEGRAM_BOT_USERNAME=… TELEGRAM_APP_SHORT_NAME=… \
TELEGRAM_WEBHOOK_SECRET=… APP_URL=https://todo.example.com SESSION_SECRET=… TRUST_PROXY=true \
bun run start
```

Для службы systemd:

```ini
[Unit]
Description=TodoLite (Telegram Mini App)
After=network-online.target

[Service]
WorkingDirectory=/opt/todolite
EnvironmentFile=/opt/todolite/.env
ExecStart=/usr/local/bin/bun apps/backend/src/index.ts
User=todolite
Restart=on-failure
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

(`NODE_ENV=production` указывается в `.env`.) Запуск без Docker и unit-файл не проверялись.

## Поиск проблем

| Симптом                                        | Причина и решение                                                                                                             |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `Ошибка конфигурации окружения: …` при старте  | прочитайте сообщение: перечислены отсутствующие или неверные переменные                                                       |
| `Port 3000 is already in use`                  | порт занят; освободите его или измените `ports` в compose                                                                     |
| `Telegram is unreachable, next attempt in N s` | нет исходящего доступа к `api.telegram.org` (файрвол, DNS, прокси); приложение работает, бот ждёт. Bun понимает `HTTPS_PROXY` |
| `Bot could not start` и выход процесса         | токен отклонён Telegram или username не совпадает — проверьте `TELEGRAM_*`                                                    |
| `Публикация недоступна: бот не настроен`       | не заданы `TELEGRAM_*` или `BOT_MODE=off`                                                                                     |
| Webhook не приходит                            | `getWebhookInfo`: проверьте `url`, `last_error_message`, сертификат и доступность домена                                      |
| Mini App не открывается                        | URL в @BotFather должен совпадать с `APP_URL` и быть `https://`                                                               |
| `401` при входе после запуска                  | рассинхронизация часов сервера: `auth_date` проверяется по времени сервера, включите NTP                                      |
| Публикация не обновляется                      | сообщение не зарегистрировано: получателю нужно нажать «Подключить обновления»                                                |

## Выход в production

Перед запуском на реальных пользователей пройдите [чеклист проверки с настоящим
ботом](TELEGRAM.md#чеклист-проверки-с-настоящим-ботом): запуск бота проверен на настоящем Bot API
(long polling, кнопка меню, команды, повторы), но проверка в клиентах Telegram не записана —
известно только об открытии приложения в Telegram Desktop (сообщение владельца проекта).
