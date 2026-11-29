import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadChatModels, streamChat, type ChatModel, type ChatTurn } from './model-chat';

afterEach(() => vi.unstubAllGlobals());

const turns: ChatTurn[] = [
  { role: 'user', content: 'Первый вопрос' },
  { role: 'assistant', content: 'Первый ответ' },
  { role: 'user', content: 'Уточнение' },
];

function eventStream(...frames: (string | object)[]) {
  const bytes = new TextEncoder().encode(frames.map(frame => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}`).join('\r\n\r\n'));
  const stream = new ReadableStream({
    start(controller) {
      for (let index = 0; index < bytes.length; index += 3) controller.enqueue(bytes.slice(index, index + 3));
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
}

describe('model chat', () => {
  it('uses the key catalog and excludes other families and media models', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: [
      { id: 'gpt-text', protocols: ['OPENAI', 'OPENAI_CHAT'] },
      { id: 'gpt-voice-audio', protocols: ['OPENAI_CHAT'] },
      { id: 'gpt-image-2', protocols: ['IMAGES'] },
      { id: 'claude-sonnet', protocols: ['ANTHROPIC'] },
      { id: 'gemini-flash', protocols: ['GEMINI'] },
      { id: 'gemini-flash-image', protocols: ['GEMINI'] },
      { id: 'grok', protocols: ['OPENAI'] },
    ] }));
    vi.stubGlobal('fetch', fetch);
    expect(await loadChatModels('demo', new AbortController().signal)).toEqual([
      { id: 'gpt-text', family: 'chatgpt', protocol: 'OPENAI' },
      { id: 'claude-sonnet', family: 'claude', protocol: 'ANTHROPIC' },
      { id: 'gemini-flash', family: 'gemini', protocol: 'GEMINI' },
    ]);
    expect(fetch).toHaveBeenCalledWith('/v1/models', expect.objectContaining({ credentials: 'omit' }));
  });

  it.each<{ model: ChatModel; path: string; payload: object; frames: (string | object)[] }>([
    { model: { id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI' }, path: '/v1/responses',
      payload: { input: turns, store: false }, frames: [
        { type: 'response.output_text.delta', delta: 'При' },
        { type: 'response.output_text.delta', delta: 'вет' },
        { type: 'response.completed' },
      ] },
    { model: { id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI_CHAT' }, path: '/v1/chat/completions',
      payload: { messages: turns }, frames: [{ choices: [{ delta: { content: 'Привет' } }] }, '[DONE]'] },
    { model: { id: 'claude-test', family: 'claude', protocol: 'ANTHROPIC' }, path: '/v1/messages',
      payload: { messages: turns }, frames: [
        { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Hidden' } },
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Привет' } },
        { type: 'message_stop' },
      ] },
    { model: { id: 'gemini-test', family: 'gemini', protocol: 'GEMINI' }, path: '/v1beta/models/gemini-test:streamGenerateContent?alt=sse',
      payload: { contents: turns.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })) },
      frames: [{ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Hidden', thought: true }, { text: 'Привет' }] } }] }] },
  ])('sends context and reads the $model.protocol stream', async ({ model, path, payload, frames }) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(eventStream(...frames));
    vi.stubGlobal('fetch', fetch);
    const onText = vi.fn();
    await expect(streamChat('demo', model, turns, new AbortController().signal, onText)).resolves.toBe('complete');
    expect(onText).toHaveBeenLastCalledWith('Привет');
    const [url, options] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(path);
    expect(new Headers(options?.headers).get('authorization')).toBe('Bearer demo');
    expect(JSON.parse(String(options?.body))).toMatchObject(payload);
  });

  it('reports an unfinished stream without discarding text already received', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(eventStream({ type: 'response.output_text.delta', delta: 'Часть' })));
    const onText = vi.fn();
    await expect(streamChat('demo', { id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI' }, turns,
      new AbortController().signal, onText)).rejects.toMatchObject({ code: 'CHAT_STREAM_INTERRUPTED' });
    expect(onText).toHaveBeenLastCalledWith('Часть');
  });
});
