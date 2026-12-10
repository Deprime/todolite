/**
 * Страница Mini App прототипа (этап 0): обычный HTML без сборки — это одноразовый инструмент.
 * `deepLinkBase` — https://t.me/<bot>/<app>, `startParamPrefix` — начало startapp-параметра.
 */
export function renderPrototypePage(deepLinkBase: string, startParamPrefix: string): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<title>TodoLite — прототип публикации</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 16px; padding-bottom: calc(24px + env(safe-area-inset-bottom));
         font: 15px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 20px 0 8px; opacity: .8; }
  button { display: block; width: 100%; margin: 0 0 8px; padding: 13px 14px; border: 0; border-radius: 12px;
           font: inherit; font-weight: 600; text-align: left; cursor: pointer;
           background: #2aabee; color: #fff; }
  button[disabled] { opacity: .5; cursor: default; }
  .ghost { background: rgba(128, 128, 128, .18); color: inherit; }
  #env, #note { font-size: 13px; opacity: .75; }
  ul, ol { margin: 0; padding-left: 20px; }
  li { margin: 3px 0; }
  li.pending { opacity: .55; }
  li.event { font: 12px/1.4 ui-monospace, Consolas, monospace; word-break: break-word; }
  output { display: block; white-space: pre-wrap; font: 12px/1.4 ui-monospace, Consolas, monospace;
           background: rgba(128, 128, 128, .15); border-radius: 8px; padding: 8px; margin-top: 12px; }
</style>
</head>
<body>
<h1>🧪 Прототип публикации</h1>
<p id="env"></p>
<p id="note"></p>

<h2>Шаги</h2>
<button id="share-prepared">1. Поделиться через shareMessage (prepared message)</button>
<button id="share-inline">2. Поделиться через switchInlineQuery</button>
<button id="deep-link">3. Открыть Mini App по deep link</button>
<button id="edit" class="ghost">4. Обновить опубликованные сообщения</button>
<button id="refresh" class="ghost">5. Обновить журнал</button>
<output id="output"></output>

<h2>Подтверждено</h2>
<ul id="checks"></ul>

<h2>События на сервере</h2>
<ol id="events"></ol>

<script>
  (function () {
    var CHECKS = [
      ['prepared_saved', 'savePreparedInlineMessage сохранил сообщение'],
      ['share_message_callback', 'клиент сообщил результат shareMessage'],
      ['chosen_inline_result', 'бот получил chosen_inline_result'],
      ['inline_message_id', 'в chosen_inline_result есть inline_message_id'],
      ['message_edited', 'бот отредактировал опубликованное сообщение'],
      ['callback_registered', 'сообщение зарегистрировано через callback_query'],
      ['deep_link_opened', 'Mini App открыт по deep link']
    ];
    var tg = window.Telegram && window.Telegram.WebApp;
    var out = document.getElementById('output');
    var log = function (message) { out.textContent = new Date().toLocaleTimeString() + '  ' + message + '\\n' + out.textContent; };

    function draw(data) {
      var checks = document.getElementById('checks');
      checks.replaceChildren();
      CHECKS.forEach(function (entry) {
        var li = document.createElement('li');
        li.textContent = (data.checks[entry[0]] ? '✅ ' : '⬜ ') + entry[1];
        if (!data.checks[entry[0]]) li.className = 'pending';
        checks.append(li);
      });
      var events = document.getElementById('events');
      events.replaceChildren();
      data.events.forEach(function (event) {
        var li = document.createElement('li');
        li.className = 'event';
        li.textContent = event.at.slice(11, 19) + '  ' + event.type + '  ' + JSON.stringify(event.detail);
        events.append(li);
      });
    }

    function call(method, path, body) {
      return fetch(path, {
        method: method,
        headers: { 'content-type': 'application/json', 'x-telegram-init-data': tg ? tg.initData : '' },
        body: body === undefined ? undefined : JSON.stringify(body)
      }).then(function (response) {
        return response.json().then(function (data) { return { status: response.status, data: data }; });
      });
    }
    function report(step, outcome) { return call('POST', '/proto/report', { step: step, outcome: outcome }); }
    function refresh() { return call('GET', '/proto/state').then(function (result) { draw(result.data); }); }

    function nonce() { return call('POST', '/proto/nonce').then(function (result) { return result.data.nonce; }); }

    function run(step, action) {
      var button = step;
      button.disabled = true;
      log('… ' + button.textContent.replace(/^\\d+\\. /, ''));
      Promise.resolve().then(action)
        .then(function () { return refresh(); })
        .catch(function (error) { log('Ошибка: ' + (error && error.message ? error.message : error)); })
        .then(function () { button.disabled = false; });
    }

    if (!tg) {
      document.getElementById('env').textContent = 'Страница открыта не в Telegram.';
      document.getElementById('note').textContent =
        'Откройте её как Mini App по ссылке, выданной ботом, или через deep link.';
      document.getElementById('note').className = 'pending';
      ['share-prepared', 'share-inline', 'deep-link'].forEach(function (id) { document.getElementById(id).disabled = true; });
      return;
    }

    tg.ready();
    tg.expand();

    var startParam = tg.initDataUnsafe && tg.initDataUnsafe.start_param;
    document.getElementById('env').textContent =
      [tg.platform, 'версия ' + tg.version, startParam ? 'start_param: ' + startParam : 'без start_param'].join(' · ');
    if (startParam) report('opened_by_deep_link', { startParam: startParam, platform: tg.platform });

    document.getElementById('share-prepared').onclick = function () {
      run(this, function () {
        return nonce().then(function (value) {
          return call('POST', '/proto/prepare', { nonce: value });
        }).then(function (result) {
          if (result.status !== 200) throw new Error(result.data.error);
          log('prepared id: ' + result.data.id);
          if (typeof tg.shareMessage !== 'function') {
            return report('share_message', { supported: false, platform: tg.platform, version: tg.version });
          }
          return new Promise(function (resolve) {
            var settled = false;
            var done = function (outcome) {
              if (settled) return;
              settled = true;
              log('shareMessage → ' + JSON.stringify(outcome));
              report('share_message', { supported: true, platform: tg.platform, version: tg.version, outcome: outcome }).then(resolve, resolve);
            };
            try {
              // В разных версиях клиентов результат приходит в callback или в onError.
              tg.shareMessage(result.data.id, function (value) { done({ callback: value }); }, function (error) { done({ error: error }); });
            } catch (error) {
              done({ thrown: String(error) });
            }
            // Если клиент не ответил за 2 минуты — не оставлять кнопку заблокированной.
            setTimeout(function () { done({ timeout: true }); }, 120000);
          });
        });
      });
    };

    document.getElementById('share-inline').onclick = function () {
      run(this, function () {
        return nonce().then(function (value) {
          // Сначала выбор чата (личный или группа), затем подтверждение отправки.
          tg.switchInlineQuery('proto_' + value, ['users', 'groups']);
          log('switchInlineQuery отправлен: выберите чат и отправьте сообщение');
          return report('switch_inline_query', { platform: tg.platform, version: tg.version });
        });
      });
    };

    document.getElementById('deep-link').onclick = function () {
      run(this, function () {
        return nonce().then(function (value) {
          tg.openTelegramLink('${deepLinkBase}?startapp=${startParamPrefix}' + value);
          return report('open_deep_link', { nonce: value });
        });
      });
    };

    document.getElementById('edit').onclick = function () {
      run(this, function () {
        return call('POST', '/proto/edit', {}).then(function (result) {
          log('editMessageText: ' + JSON.stringify(result.data.results));
        });
      });
    };

    document.getElementById('refresh').onclick = function () { run(this, function () {}); };

    refresh().catch(function (error) { log('Ошибка: ' + error.message); });
    setInterval(function () { refresh().catch(function () {}); }, 3000);
  })();
</script>
</body>
</html>`;
}
