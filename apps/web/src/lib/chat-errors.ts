import { ApiError } from './api';

export function errorMessage(cause: unknown, ru: boolean) {
  const error = cause instanceof ApiError ? cause : null;
  switch (error?.code) {
    case 'MODEL_CONTEXT_LIMIT': return ru ? 'История, файлы и текст ссылок превышают лимит модели. Уберите часть вложений или начните новый диалог.'
      : 'The conversation, files and linked text exceed the model context limit. Remove attachments or start a new conversation.';
    case 'MODEL_CONTENT_FILTER': return ru ? 'Фильтр модели заблокировал запрос или ответ. Измените сообщение.' : 'The model filtered the request or response. Edit the message.';
    case 'MODEL_INVALID_ATTACHMENT': return ru ? 'Модель не смогла прочитать вложение. Проверьте формат и содержимое файла.' : 'The model could not read an attachment. Check the file format and contents.';
    case 'AUTH_REQUIRED': return ru ? 'Войдите в аккаунт заново, чтобы продолжить диалог.' : 'Sign in again to continue chatting.';
    case 'API_KEY_INACTIVE': return ru ? 'Ключ недоступен. Выберите другой ключ в настройках чата.' : 'Key unavailable. Select another key in chat settings.';
    case 'API_KEY_EXPIRED': return ru ? 'Срок действия API-ключа истёк. Замените ключ в настройках чата.' : 'The API key expired. Replace it in chat settings.';
    case 'KEY_CONCURRENCY_LIMIT': return ru ? 'По этому ключу уже выполняется максимум запросов. Дождитесь завершения одного из них.' : 'This key has reached its concurrent request limit. Wait for a request to finish.';
    case 'MODEL_BUSY':
    case 'UPSTREAM_BUSY': return ru ? 'Модель занята. Повторите запрос позже или выберите другую модель.' : 'The model is busy. Retry later or choose another model.';
    case 'MODEL_DATABASE_TIMEOUT': return ru ? 'Сервис моделей не успел получить данные. Повторите запрос позже.' : 'The model service timed out loading data. Retry later.';
    case 'AI_UPLOAD_TIMEOUT': return ru ? 'Сервер не успел получить запрос целиком. Проверьте соединение и размер файлов.' : 'The upload timed out. Check your connection and file sizes.';
    case 'CHAT_INVALID_RESPONSE': return ru ? 'Сервер вернул ответ в неожиданном формате. Повторите запрос.' : 'The server returned an unexpected response format. Retry the request.';
    case 'CHAT_FILE_UNSUPPORTED': return ru ? `Формат файла «${error.message}» не поддерживается.` : `The format of “${error.message}” is unsupported.`;
    case 'CHAT_FILE_UNREADABLE': return ru ? `Не удалось прочитать файл «${error.message}».` : `Could not read “${error.message}”.`;
    case 'CHAT_FILE_MISSING': return ru ? `Файл «${error.message}» недоступен. Уберите его из контекста и прикрепите заново.`
      : `“${error.message}” is unavailable. Remove it from context and attach it again.`;
    case 'CHAT_ATTACHMENT_REJECTED': return ru ? 'Модель отклонила запрос с файлами. Выберите другую модель или уберите файл из контекста.'
      : 'The model rejected the request with files. Choose another model or remove the file from context.';
  }
  switch (error?.status) {
    case 401: return ru ? 'Проверьте API-ключ Ksapi в настройках чата.' : 'Check your Ksapi API key in chat settings.';
    case 402: return ru ? 'Недостаточно средств на балансе ключа.' : 'The API key has insufficient balance.';
    case 403: return ru ? 'Доступ по этому ключу ограничен. Проверьте его статус.' : 'Access is restricted for this API key. Check its status.';
    case 413: return ru ? 'Запрос с файлами и историей превышает допустимый размер. Лимит Ksapi — 32 МБ.' : 'The request with files and history is too large. The Ksapi limit is 32 MB.';
    case 429: return ru ? 'Достигнут лимит запросов. Попробуйте чуть позже.' : 'Request limit reached. Try again shortly.';
  }
  switch (error?.code) {
    case 'CHAT_OUTPUT_LIMIT': return ru ? 'Модель достигла лимита ответа.' : 'The model reached its response limit.';
    case 'CHAT_EMPTY_RESPONSE': return ru ? 'Модель вернула пустой ответ.' : 'The model returned an empty response.';
    case 'CHAT_STREAM_INTERRUPTED': return ru ? 'Ответ прервался. Попробуйте ещё раз.' : 'The response was interrupted. Try again.';
    case 'CHAT_NETWORK_FAILED': return ru ? 'Не удалось подключиться к Ksapi. Проверьте соединение и повторите запрос.' : 'Could not connect to Ksapi. Check your connection and retry.';
    case 'MODEL_NOT_AVAILABLE':
    case 'MODEL_NOT_PRICED': return ru ? 'Эта модель сейчас недоступна по вашему ключу. Выберите другую модель.' : 'This model is currently unavailable for your key. Choose another model.';
    case 'MODEL_REQUEST_REJECTED': return ru
      ? `Провайдер отклонил запрос (HTTP ${error.status}). Более точная причина недоступна. Проверьте вложения или выберите другую модель.`
      : `The provider rejected the request (HTTP ${error.status}). No further details are available. Check attachments or choose another model.`;
    case 'INVALID_REQUEST_LIMIT': return ru ? 'Запрошенный лимит ответа недопустим для этого запроса.' : 'The requested output limit is invalid for this request.';
    case 'UPSTREAM_TIMEOUT': return ru ? 'Модель не ответила вовремя. Повторите запрос.' : 'The model did not respond in time. Retry the request.';
    case 'MODEL_UNAVAILABLE':
    case 'UPSTREAM_UNAVAILABLE':
    case 'UPSTREAM_BUDGET_UNAVAILABLE': return ru ? 'Провайдер модели временно недоступен. Попробуйте позже или выберите другую модель.' : 'The model provider is temporarily unavailable. Try again later or choose another model.';
    case 'CHAT_RESPONSE_FAILED':
    case 'MODEL_RESPONSE_FAILED': return ru ? 'Провайдер прервал генерацию без уточнения причины. Повторите запрос или выберите другую модель.' : 'The provider stopped generation without a specific reason. Retry or choose another model.';
    case 'UPSTREAM_INVALID_RESPONSE': return ru ? 'Провайдер не смог вернуть ответ модели. Повторите запрос или выберите другую модель.' : 'The provider could not return a model response. Retry or choose another model.';
  }
  if (error) {
    const code = /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code) ? error.code : '';
    const detail = [error.status ? `HTTP ${error.status}` : '', code].filter(Boolean).join(', ');
    return (ru ? 'Сервер отклонил запрос' : 'The server rejected the request') + (detail ? ` (${detail}).` : '.');
  }
  if (cause instanceof TypeError && /fetch|network/i.test(cause.message)) {
    return ru ? 'Не удалось связаться с сервером. Проверьте соединение.' : 'Could not reach the server. Check your connection.';
  }
  return ru ? 'В чате произошла непредвиденная ошибка. Обновите страницу и повторите запрос.' : 'An unexpected chat error occurred. Reload the page and retry.';
}
