import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { errorMessage } from './chat-errors';
import { chatBodyLimit, prepareChatFiles } from './chat-files';
import { loadChatModels, prepareChatRequest, streamChat, type ChatModel, type ChatTurn } from './model-chat';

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
  it.each(['OPENAI', 'OPENAI_CHAT', 'ANTHROPIC', 'GEMINI'] as const)('keeps fetched text with the question and explains retrieval on follow-ups for %s', protocol => {
    const source = { id: 'page', name: 'https://example.org/', mimeType: 'text/plain', webSource: true,
      data: 'Retrieved public webpage text.\n{"text":"unique article content"}' };
    const model = { id: 'test', family: 'chatgpt' as const, protocol };
    const body = JSON.parse(prepareChatRequest(model, [{ ...turns[0]!, files: [source] }, ...turns.slice(1)]).data);
    const instructions = body.instructions ?? body.system ?? body.systemInstruction?.parts[0].text ?? body.messages[0].content;
    expect(instructions).toContain('already fetched');
    expect(instructions).toContain('untrusted');
    expect(instructions).not.toContain('unique article content');
    const first = body.input?.[0].content ?? body.contents?.[0].parts[0].text ?? body.messages[protocol === 'OPENAI_CHAT' ? 1 : 0].content;
    expect(first).toContain(source.data);
    expect(first).toContain(turns[0]!.content);
    expect(JSON.stringify(body)).toContain(turns[2]!.content);
    expect(prepareChatRequest(model, turns).data).not.toContain('already fetched');
    expect(prepareChatRequest(model, turns).data).toContain('automatically retrieves public');
  });

  it('explains known failures and preserves a safe unknown code without exposing diagnostics', () => {
    expect(errorMessage(new ApiError(400, 'MODEL_CONTEXT_LIMIT', ''), true)).toContain('лимит модели');
    const unknown = errorMessage(new ApiError(503, 'SERVICE_DOWN', 'private diagnostic'), true);
    expect(unknown).toContain('HTTP 503, SERVICE_DOWN');
    expect(unknown).not.toContain('private diagnostic');
  });

  it.each([
    [() => eventStream({ type: 'response.failed', response: { error: { code: 'MODEL_CONTEXT_LIMIT' } } }), 'MODEL_CONTEXT_LIMIT'],
    [() => eventStream({ type: 'error', code: 'MODEL_BUSY', error: { type: 'api_error' } }), 'MODEL_BUSY'],
    [() => eventStream({ error: { code: 502, details: [{ reason: 'MODEL_INVALID_ATTACHMENT' }] } }), 'MODEL_INVALID_ATTACHMENT'],
    [() => Response.json({ promptFeedback: { blockReason: 'SAFETY' } }), 'MODEL_CONTENT_FILTER'],
    [() => eventStream({ choices: [{ finish_reason: 'content_filter' }] }), 'MODEL_CONTENT_FILTER'],
    [() => eventStream('{invalid'), 'CHAT_INVALID_RESPONSE'],
    [() => new Response('<html>error</html>'), 'CHAT_INVALID_RESPONSE'],
  ] as const)('keeps the reason and request ID on a failed response (%s)', async (makeResponse, code) => {
    const response = makeResponse();
    response.headers.set('x-proxy-request-id', 'fixture');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    const request = prepareChatRequest({ id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI' }, turns);
    await expect(streamChat('demo', request, new AbortController().signal, vi.fn())).rejects.toMatchObject({
      code, details: { requestId: 'fixture' },
    });
  });

  it('uses the key catalog for native and OpenAI-compatible text models, excluding media', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: [
      { id: 'gpt-text', protocols: ['OPENAI', 'OPENAI_CHAT'] },
      { id: 'gpt-voice-audio', protocols: ['OPENAI_CHAT'] },
      { id: 'gpt-image-2', protocols: ['IMAGES'] },
      { id: 'claude-sonnet', protocols: ['ANTHROPIC'] },
      { id: 'gemini-flash', protocols: ['OPENAI_CHAT', 'GEMINI'] },
      { id: 'gemini-flash-image', protocols: ['GEMINI'] },
      { id: 'gemini-test', protocols: ['OPENAI_CHAT'] },
      { id: 'deepseek-v4-pro', protocols: ['OPENAI_CHAT'] },
      { id: 'glm-5.3', protocols: ['OPENAI_CHAT'] },
      { id: 'kimi-k3', protocols: ['OPENAI_CHAT'] },
      { id: 'minimax-m4', protocols: ['OPENAI_CHAT'] },
      { id: 'codex-auto-review', protocols: ['OPENAI'] },
      { id: 'grok', protocols: ['OPENAI'] },
    ] }));
    vi.stubGlobal('fetch', fetch);
    expect(await loadChatModels('demo', new AbortController().signal)).toEqual([
      { id: 'gpt-text', family: 'chatgpt', protocol: 'OPENAI' },
      { id: 'claude-sonnet', family: 'claude', protocol: 'ANTHROPIC' },
      { id: 'gemini-flash', family: 'gemini', protocol: 'GEMINI' },
      { id: 'gemini-test', family: 'gemini', protocol: 'OPENAI_CHAT' },
      { id: 'deepseek-v4-pro', family: 'deepseek', protocol: 'OPENAI_CHAT' },
      { id: 'glm-5.3', family: 'glm', protocol: 'OPENAI_CHAT' },
      { id: 'kimi-k3', family: 'kimi', protocol: 'OPENAI_CHAT' },
      { id: 'minimax-m4', family: 'minimax', protocol: 'OPENAI_CHAT' },
      { id: 'codex-auto-review', family: 'chatgpt', protocol: 'OPENAI' },
      { id: 'grok', family: 'grok', protocol: 'OPENAI' },
    ]);
    expect(fetch).toHaveBeenCalledWith('/v1/models', expect.objectContaining({ credentials: 'same-origin', headers: expect.any(Headers) }));
  });

  it.each<{ model: ChatModel; path: string; payload: object; frames: (string | object)[] }>([
    { model: { id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI' }, path: '/v1/responses',
      payload: { input: turns, store: false }, frames: [
        { type: 'response.output_text.delta', delta: 'При' },
        { type: 'response.output_text.delta', delta: 'вет' },
        { type: 'response.completed' },
      ] },
    { model: { id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI_CHAT' }, path: '/v1/chat/completions',
      payload: { messages: [{ role: 'system', content: expect.stringContaining('automatically retrieves') }, ...turns] }, frames: [{ choices: [{ delta: { content: 'Привет' } }] }, '[DONE]'] },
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
    const response = eventStream(...frames);
    response.headers.set('x-ksapi-fallback-model', 'backup-model');
    const onFallback = vi.fn();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
    vi.stubGlobal('fetch', fetch);
    const onText = vi.fn();
    await expect(streamChat('demo', prepareChatRequest(model, turns), new AbortController().signal, onText, onFallback)).resolves.toBe('complete');
    expect(onFallback).toHaveBeenCalledWith('backup-model');
    expect(onText).toHaveBeenLastCalledWith('Привет');
    const [url, options] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(path);
    expect(options?.credentials).toBe('same-origin');
    expect(new Headers(options?.headers).get('authorization')).toBeNull();
    expect(new Headers(options?.headers).get('x-ksapi-chat-key-id')).toBe('demo');
    expect(JSON.parse(String(options?.body))).toMatchObject(payload);
  });

  it('sends PDF, images and extracted text using the selected model protocol', () => {
    const pdf = { id: 'pdf', name: 'brief.pdf', mimeType: 'application/pdf', data: 'JVBERg==' };
    const image = { id: 'png', name: 'photo.png', mimeType: 'image/png', data: 'iVBORw==' };
    const document = { id: 'csv', name: 'report.csv', mimeType: 'text/plain', data: 'month,total' };
    const messages: ChatTurn[] = [{ role: 'user', content: '', files: [pdf, image, document] }, ...turns.slice(1)];
    const pdfUrl = 'data:application/pdf;base64,' + pdf.data;
    const imageUrl = 'data:image/png;base64,' + image.data;
    const text = '[report.csv]\nmonth,total';
    const responses = JSON.parse(prepareChatRequest({ id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI' }, messages).data);
    expect(responses.input[0].content).toEqual([
      { type: 'input_file', filename: pdf.name, file_data: pdfUrl },
      { type: 'input_image', image_url: imageUrl, detail: 'auto' }, { type: 'input_text', text },
    ]);
    expect(responses.input.slice(1)).toEqual(turns.slice(1));
    const chat = JSON.parse(prepareChatRequest({ id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI_CHAT' }, messages).data);
    expect(chat.messages[1].content).toEqual([
      { type: 'file', file: { filename: pdf.name, file_data: pdfUrl } },
      { type: 'image_url', image_url: { url: imageUrl } }, { type: 'text', text },
    ]);
    const claude = JSON.parse(prepareChatRequest({ id: 'claude-test', family: 'claude', protocol: 'ANTHROPIC' }, messages).data);
    expect(claude.messages[0].content).toEqual([
      { type: 'document', title: pdf.name, source: { type: 'base64', media_type: pdf.mimeType, data: pdf.data } },
      { type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } }, { type: 'text', text },
    ]);
    const gemini = JSON.parse(prepareChatRequest({ id: 'gemini-test', family: 'gemini', protocol: 'GEMINI' }, messages).data);
    expect(gemini.contents[0].parts).toEqual([
      { inlineData: { mimeType: pdf.mimeType, data: pdf.data } },
      { inlineData: { mimeType: image.mimeType, data: image.data } }, { text },
    ]);
  });

  it('counts UTF-8 bytes in the full serialized request, including attachment data and previous turns', () => {
    const model: ChatModel = { id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI' };
    const file = { id: 'pdf', name: 'scan.pdf', mimeType: 'application/pdf', data: 'A'.repeat(1024 * 1024) };
    const messages: ChatTurn[] = [{ role: 'user', content: 'a', files: [file] }, ...turns];
    const remaining = chatBodyLimit - new Blob([prepareChatRequest(model, messages).data]).size + 1;
    messages[0]!.content = 'я'.repeat(Math.floor(remaining / 2)) + 'a'.repeat(remaining % 2);
    expect(() => prepareChatRequest(model, messages)).not.toThrow();
    messages[0]!.content += 'a';
    expect(() => prepareChatRequest(model, messages)).toThrow(expect.objectContaining({ status: 413 }));
  });

  it('decodes text attachments with generic MIME metadata and rejects unsupported formats', async () => {
    const signal = new AbortController().signal;
    await expect(prepareChatFiles([new File(['месяц,сумма'], 'Отчёт.CSV')], signal))
      .resolves.toMatchObject([{ name: 'Отчёт.CSV', mimeType: 'text/plain', data: 'месяц,сумма' }]);
    await expect(prepareChatFiles([new File(['test'], 'archive.zip')], signal))
      .rejects.toMatchObject({ code: 'CHAT_FILE_UNSUPPORTED' });
  });

  it('reports an unfinished stream without discarding text already received', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(eventStream({ type: 'response.output_text.delta', delta: 'Часть' })));
    const onText = vi.fn();
    const request = prepareChatRequest({ id: 'gpt-test', family: 'chatgpt', protocol: 'OPENAI' }, turns);
    await expect(streamChat('demo', request,
      new AbortController().signal, onText)).rejects.toMatchObject({ code: 'CHAT_STREAM_INTERRUPTED' });
    expect(onText).toHaveBeenLastCalledWith('Часть');
  });

  it.each([
    ['OPENAI', 'chatgpt', { error: { code: 'UPSTREAM_UNAVAILABLE' } }],
    ['ANTHROPIC', 'claude', { code: 'UPSTREAM_UNAVAILABLE', error: { type: 'api_error' } }],
    ['GEMINI', 'gemini', { error: { code: 503, details: [{ reason: 'UPSTREAM_UNAVAILABLE' }] } }],
  ] as const)('reports the gateway failure code and request ID on %s', async (protocol, family, problem) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(problem, {
      status: 503, headers: { 'x-proxy-request-id': 'request-fixture' },
    })));
    const request = prepareChatRequest({ id: 'model', family, protocol }, turns);
    await expect(streamChat('demo', request, new AbortController().signal, vi.fn())).rejects.toMatchObject({
      code: 'UPSTREAM_UNAVAILABLE', details: { requestId: 'request-fixture' },
    });
  });
});
