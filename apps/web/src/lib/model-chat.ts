import { ApiError, api } from './api';
import type { Protocol } from './store';

export type ChatFamily = 'chatgpt' | 'claude' | 'gemini';
type ChatProtocol = Exclude<Protocol, 'IMAGES' | 'VIDEOS'>;
export type ChatTurn = { role: 'user' | 'assistant'; content: string };

export interface ChatModel {
  id: string;
  family: ChatFamily;
  protocol: ChatProtocol;
}

export const chatKeyStorage = (userId: string) => `ksapi:model-chat:key:${userId}`;

export async function loadChatModels(key: string, signal: AbortSignal): Promise<ChatModel[]> {
  const { data } = await api<{ data: { id: string; protocols: Protocol[] }[] }>('/v1/models', {
    headers: { authorization: `Bearer ${key}` }, credentials: 'omit', redirect: 'error', signal,
  });
  const models: ChatModel[] = [];
  for (const { id, protocols } of data) {
    if (protocols.includes('ANTHROPIC')) models.push({ id, family: 'claude', protocol: 'ANTHROPIC' });
    if (protocols.includes('GEMINI') && !/(?:^|-)(?:image|tts|audio|live|embedding)(?:-|$)/i.test(id)) {
      models.push({ id, family: 'gemini', protocol: 'GEMINI' });
    }
    if (/^(?:gpt-|chatgpt-|o\d(?:-|$))/i.test(id) && !/(?:^|-)(?:image|tts|audio|realtime|transcribe)(?:-|$)/i.test(id)) {
      if (protocols.includes('OPENAI')) models.push({ id, family: 'chatgpt', protocol: 'OPENAI' });
      else if (protocols.includes('OPENAI_CHAT')) models.push({ id, family: 'chatgpt', protocol: 'OPENAI_CHAT' });
    }
  }
  return models;
}

function buildRequest({ id, protocol }: ChatModel, messages: ChatTurn[]) {
  const outputLimit = 4096;
  switch (protocol) {
    case 'OPENAI':
      return { path: '/v1/responses', body: { model: id, input: messages, max_output_tokens: outputLimit, stream: true, store: false } };
    case 'OPENAI_CHAT':
      return { path: '/v1/chat/completions', body: { model: id, messages, max_completion_tokens: outputLimit, stream: true } };
    case 'ANTHROPIC':
      return { path: '/v1/messages', body: { model: id, messages, max_tokens: outputLimit, stream: true } };
    case 'GEMINI':
      return {
        path: `/v1beta/models/${encodeURIComponent(id)}:streamGenerateContent?alt=sse`,
        body: {
          contents: messages.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })),
          generationConfig: { maxOutputTokens: outputLimit },
        },
      };
  }
}

type TextPart = { type?: string; text?: string; thought?: boolean };
type ResponseData = {
  type?: string;
  error?: { message?: string };
  message?: string;
  delta?: string | { type?: string; text?: string; stop_reason?: string };
  refusal?: string;
  output?: { content?: (TextPart & { refusal?: string })[] }[];
  response?: ResponseData;
  content?: TextPart[];
  content_block?: TextPart;
  choices?: { delta?: { content?: string; refusal?: string }; message?: { content?: string; refusal?: string }; finish_reason?: string }[];
  candidates?: { content?: { parts?: TextPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

function getText(body: ResponseData, protocol: ChatProtocol) {
  switch (protocol) {
    case 'OPENAI':
      return body.output?.flatMap(item => item.content ?? []).map(part => part.text ?? part.refusal ?? '').join('') ?? '';
    case 'OPENAI_CHAT':
      return body.choices?.[0]?.message?.content ?? body.choices?.[0]?.message?.refusal ?? '';
    case 'ANTHROPIC':
      return body.content?.filter(part => part.type === 'text').map(part => part.text).join('') ?? '';
    case 'GEMINI':
      return body.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text).join('') ?? '';
  }
}

export async function streamChat(
  key: string, model: ChatModel, messages: ChatTurn[], signal: AbortSignal, onText: (text: string) => void,
): Promise<'complete' | 'truncated'> {
  const { path, body } = buildRequest(model, messages);
  const headers = new Headers({ authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'text/event-stream' });
  if (model.protocol === 'ANTHROPIC') headers.set('anthropic-version', '2023-06-01');
  const response = await fetch(path, {
    method: 'POST', headers, body: JSON.stringify(body), credentials: 'omit', redirect: 'error', signal,
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new ApiError(response.status, 'CHAT_REQUEST_FAILED', failure?.error?.message ?? response.statusText);
  }

  let text = '';
  let terminal = false;
  let truncated = false;
  function append(delta: string | undefined) {
    if (!delta) return;
    text += delta;
    onText(text);
  }

  function readFrame(frame: string) {
    const lines = frame.split(/\r?\n/);
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data.trim()) return;
    if (data.trim() === '[DONE]') { terminal = true; return; }
    const event = JSON.parse(data) as ResponseData;
    const type = event.type ?? lines.find(line => line.startsWith('event:'))?.slice(6).trim();
    if (event.error || type === 'error' || type === 'response.failed') {
      throw new ApiError(502, 'CHAT_RESPONSE_FAILED', event.error?.message ?? event.response?.error?.message ?? event.message ?? '');
    }
    switch (model.protocol) {
      case 'OPENAI':
        if ((type === 'response.output_text.delta' || type === 'response.refusal.delta') && typeof event.delta === 'string') append(event.delta);
        if (type === 'response.completed' || type === 'response.incomplete') {
          terminal = true;
          truncated = type === 'response.incomplete';
          if (!text && event.response) append(getText(event.response, model.protocol));
        }
        break;
      case 'OPENAI_CHAT': {
        const choice = event.choices?.[0];
        append(choice?.delta?.content ?? choice?.delta?.refusal);
        truncated ||= choice?.finish_reason === 'length';
        break;
      }
      case 'ANTHROPIC':
        if (type === 'content_block_start' && event.content_block?.type === 'text') append(event.content_block.text);
        if (typeof event.delta === 'object') {
          if (event.delta.type === 'text_delta') append(event.delta.text);
          truncated ||= event.delta.stop_reason === 'max_tokens';
        }
        if (type === 'message_stop') terminal = true;
        break;
      case 'GEMINI':
        append(getText(event, model.protocol));
        terminal ||= !!(event.candidates?.[0]?.finishReason || event.promptFeedback?.blockReason);
        truncated ||= event.candidates?.[0]?.finishReason === 'MAX_TOKENS';
        break;
    }
  }

  if (response.headers.get('content-type')?.includes('application/json')) {
    append(getText(await response.json() as ResponseData, model.protocol));
  } else if (response.body && response.headers.get('content-type')?.includes('text/event-stream')) {
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const frames = (pending + value).split(/\r?\n\r?\n/);
        pending = frames.pop() ?? '';
        for (const frame of frames) readFrame(frame);
      }
      if (pending) readFrame(pending);
    } finally { await reader.cancel().catch(() => undefined); }
    if (!terminal) throw new ApiError(502, 'CHAT_STREAM_INTERRUPTED', '');
  }

  if (!text.trim()) throw new ApiError(502, truncated ? 'CHAT_OUTPUT_LIMIT' : 'CHAT_EMPTY_RESPONSE', '');
  return truncated ? 'truncated' : 'complete';
}
