import type { Api } from 'grammy';

import { classifyTelegramError, type TelegramApi } from './telegram-api.js';

/**
 * TelegramApi implementation on top of grammy's API client. Every method converts errors to
 * TelegramApiError so the services never see grammy-specific classes.
 */
export function createGrammyTelegramApi(api: Api): TelegramApi {
  const call = async <T>(method: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      throw classifyTelegramError(error, method);
    }
  };
  /** For methods whose `true` result carries no information. */
  const callIgnoringResult = (method: string, run: () => Promise<unknown>): Promise<void> =>
    call(method, async () => {
      await run();
    });

  return {
    savePreparedInlineMessage: ({ userId, result }) =>
      call('savePreparedInlineMessage', () =>
        api.savePreparedInlineMessage(userId, result, {
          allow_user_chats: true,
          allow_group_chats: true,
        }),
      ),

    editMessageText: (target, text, replyMarkup) =>
      callIgnoringResult('editMessageText', () => {
        const other = replyMarkup ? { reply_markup: replyMarkup } : {};
        if (target.inlineMessageId !== undefined) {
          return api.editMessageTextInline(target.inlineMessageId, text, other);
        }
        if (target.chatId === undefined || target.messageId === undefined) {
          throw new TypeError('editMessageText requires inlineMessageId or chatId + messageId');
        }
        return api.editMessageText(target.chatId, target.messageId, text, other);
      }),

    // cache_time 0 + is_personal: the result is never cached by Telegram's servers, so every
    // chosen result refers to a fresh attempt of the user who requested it.
    answerInlineQuery: ({ inlineQueryId, results }) =>
      callIgnoringResult('answerInlineQuery', () =>
        api.answerInlineQuery(inlineQueryId, results, { cache_time: 0, is_personal: true }),
      ),

    answerCallbackQuery: (callbackQueryId, text) =>
      callIgnoringResult('answerCallbackQuery', () =>
        api.answerCallbackQuery(callbackQueryId, text ? { text } : {}),
      ),

    setMiniAppMenuButton: (text, url) =>
      callIgnoringResult('setChatMenuButton', () =>
        api.setChatMenuButton({
          menu_button: { type: 'web_app', text, web_app: { url } },
        }),
      ),

    applyBotSettings: ({ inlineQueryPlaceholder }) =>
      callIgnoringResult('setMySettings', () =>
        api.setMySettings({
          supports_inline_queries: true,
          inline_query_placeholder: inlineQueryPlaceholder,
          // 1 = receive every chosen inline result (Telegram still does not guarantee delivery).
          inline_feedback_share_denominator: 1,
        }),
      ),
  };
}
