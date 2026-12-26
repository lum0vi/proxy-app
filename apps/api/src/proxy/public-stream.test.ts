import { describe, expect, it, vi } from 'vitest';
import { EventBufferBudget, PublicEventStream } from './public-stream.js';
import { isJsonMediaType, mediaType } from './response-type.js';

describe('provider response boundaries', () => {
  it.each(['OPENAI', 'OPENAI_CHAT', 'ANTHROPIC', 'GEMINI'] as const)('reports safe %s stream error categories', protocol => {
    const stream = new PublicEventStream(protocol);
    const error = { code: 'context_length_exceeded', message: 'private provider diagnostic' };
    const body = protocol === 'OPENAI' ? { type: 'response.failed', response: { error } } : { error };
    const output = [...stream.push(Buffer.from('data: ' + JSON.stringify(body) + '\n\n'))].join('');
    expect(output).toContain('MODEL_CONTEXT_LIMIT');
    expect(output).not.toContain('private provider diagnostic');
  });

  it('accepts JSON media types and parses the SSE essence independently of parameters', () => {
    expect(isJsonMediaType(mediaType('application/json; charset=utf-8'))).toBe(true);
    expect(isJsonMediaType(mediaType('Application/Problem+JSON'))).toBe(true);
    expect(mediaType('TEXT/EVENT-STREAM; charset=utf-8')).toBe('text/event-stream');
    expect(isJsonMediaType(mediaType('text/html; charset=utf-8'))).toBe(false);
    expect(isJsonMediaType(mediaType('application/xml'))).toBe(false);
    expect(mediaType('invalid')).toBeUndefined();
  });

  it('preserves UTF-8 and event delimiters split across transport chunks', () => {
    const stream = new PublicEventStream();
    const bytes = Buffer.from('data: Привет\r\n\r\ndata: [DONE]\n\n');
    const output = [...bytes].flatMap(byte => [...stream.push(Uint8Array.of(byte))]);
    expect(output).toEqual(['data: Привет\r\n\r\n', 'data: [DONE]\n\n']);
    expect([...stream.finish()]).toEqual([]);
  });

  it('rejects complete and partial frames over the byte limit before processing them', () => {
    const observe = vi.fn();
    const stream = new PublicEventStream(undefined, observe, new EventBufferBudget(32 * 1024), 12);
    expect(() => [...stream.push(Buffer.from('data: example\n\n'))]).toThrow('exceeds');
    expect([...stream.push(Buffer.from('data: examp'))]).toEqual([]);
    expect(() => [...stream.push(Buffer.from('le\n\n'))]).toThrow('exceeds');
    expect(observe).not.toHaveBeenCalled();
    stream.close();
  });

  it('shares the buffer budget across streams and releases it after downstream cancellation', () => {
    const budget = new EventBufferBudget(16 * 1024);
    const first = new PublicEventStream(undefined, undefined, budget);
    const second = new PublicEventStream(undefined, undefined, budget);
    expect([...first.push(Buffer.from('data: partial'))]).toEqual([]);
    const inFlight = first.push(Buffer.from('\n\n'))[Symbol.iterator]();
    expect(inFlight.next().value).toBe('data: partial\n\n');
    expect(() => [...second.push(Buffer.from('data: another\n\n'))]).toThrow('budget exhausted');
    inFlight.return?.();
    expect([...second.push(Buffer.from('data: another\n\n'))]).toEqual(['data: another\n\n']);
  });
});
