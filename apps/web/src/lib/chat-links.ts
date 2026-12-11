import { api, ApiError } from './api';
import type { ChatFile } from './chat-files';

type LinkStatus = 'metadata' | 'blocked' | 'unavailable' | 'unsupported' | 'empty' | 'timeout';
export type ChatLinkIssue = { url: string; status: LinkStatus | 'session' | 'busy' | 'excerpt'; httpStatus?: number };
type ChatLinkResult =
  | { url: string; status: 'read' | 'metadata'; finalUrl: string; title: string; text: string; truncated: boolean }
  | { url: string; status: Exclude<LinkStatus, 'metadata'>; httpStatus?: number };

export const chatLinksPerMessage = 3;

export function findChatLinks(text: string) {
  const urls = new Set<string>();
  for (const match of text.matchAll(/(?<![\p{L}\p{N}_@./-])(?:https?:\/\/|www\.|(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}\/)[^\s<>"'`]+/giu)) {
    if (match[0].length > 2048) continue;
    let value = match[0].replace(/[.,!?;:…»”]+$/, '');
    // Keep balanced delimiters in paths and strip surrounding punctuation.
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
      while (value.endsWith(close) && value.split(close).length > value.split(open).length) value = value.slice(0, -1);
    }
    try {
      const url = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value);
      url.hash = '';
      if (url.href.length <= 2048) urls.add(url.href);
    } catch { /* Leave malformed URLs as ordinary message text. */ }
    if (urls.size > chatLinksPerMessage) break;
  }
  return { urls: [...urls].slice(0, chatLinksPerMessage), limited: urls.size > chatLinksPerMessage };
}

// Existing conversations store the fetched JSON after a one-line description.
export function chatPagePreview(file: ChatFile) {
  const page = JSON.parse(file.data.slice(file.data.indexOf('\n') + 1)) as { title: string; text: string };
  return [page.title, page.text].filter(Boolean).join('\n\n');
}

export async function loadChatLinks(urls: string[], signal: AbortSignal) {
  const files: ChatFile[] = [];
  const issues: ChatLinkIssue[] = [];
  try {
    const { results } = await api<{ results: ChatLinkResult[] }>('/api/chat/links', {
      method: 'POST', body: JSON.stringify({ urls }), redirect: 'error', signal,
    });
    for (const result of results) {
      if (!('finalUrl' in result)) {
        issues.push(result);
        continue;
      }
      const { finalUrl, title, text, truncated } = result;
      if (result.status === 'metadata') issues.push({ url: result.url, status: 'metadata' });
      else if (truncated) issues.push({ url: result.url, status: 'excerpt' });
      const scope = result.status === 'metadata' ? 'Only page metadata was available.' : 'Retrieved public webpage text.';
      files.push({
        id: crypto.randomUUID(), name: result.url, mimeType: 'text/plain', webSource: true,
        data: scope + '\n' + JSON.stringify({ url: finalUrl, title, text, truncated }),
      });
    }
  } catch (error) {
    signal.throwIfAborted();
    const status = error instanceof ApiError ? error.status : 0;
    return { files: [], issues: urls.map((url): ChatLinkIssue => ({
      url, status: status === 401 ? 'session' : status === 429 ? 'busy' : 'unavailable', httpStatus: status || undefined,
    })) };
  }
  return { files, issues };
}

export function linkIssueText(status: ChatLinkIssue['status'], ru: boolean) {
  switch (status) {
    case 'excerpt': return ru ? 'Модели передана только часть страницы.' : 'Only part of the page was sent to the model.';
    case 'session': return ru ? 'Чтобы открыть ссылку, войдите в аккаунт заново.' : 'Sign in again to open the link.';
    case 'busy': return ru ? 'Слишком много запросов на чтение страниц. Повторите позже.' : 'Too many page requests. Retry later.';
    case 'metadata': return ru ? 'Получены только заголовок или описание страницы.' : 'Only the page title or description was available.';
    case 'blocked': return ru ? 'Чат открывает только публичные ссылки HTTP и HTTPS.' : 'Chat can only open public HTTP and HTTPS links.';
    case 'unsupported': return ru ? 'Формат страницы не удалось прочитать.' : 'The page format could not be read.';
    case 'empty': return ru ? 'На странице нет доступного текста.' : 'The page has no readable text.';
    case 'timeout': return ru ? 'Страница не ответила вовремя.' : 'The page did not respond in time.';
    default: return ru ? 'Не удалось открыть страницу.' : 'Could not open the page.';
  }
}
