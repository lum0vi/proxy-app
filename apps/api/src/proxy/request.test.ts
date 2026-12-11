import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { prepareInference } from './request.js';

const pdf = 'data:application/pdf;base64,JVBERi0xLjc=';

function prepare(endpoint: string, content: object) {
  const message = { role: 'user', content: [content] };
  const body = endpoint === '/v1/responses' ? { input: [message] } : { messages: [message] };
  const request = { url: endpoint, headers: { 'content-type': 'application/json' }, body: { model: 'gpt-test', ...body } };
  return JSON.parse(prepareInference(request as FastifyRequest, endpoint, 'key-test').buffer.toString());
}

describe('inline chat files', () => {
  it('passes inline PDF blocks through both OpenAI endpoints', () => {
    const file = { filename: 'report.pdf', file_data: pdf };
    expect(prepare('/v1/responses', { type: 'input_file', ...file }).input[0].content)
      .toEqual([{ type: 'input_file', ...file }]);
    expect(prepare('/v1/chat/completions', { type: 'file', file }).messages[0].content)
      .toEqual([{ type: 'file', file }]);
  });

  it.each([
    ['/v1/responses', { type: 'input_file', file_id: 'file-shared' }],
    ['/v1/responses', { type: 'input_file', file_url: 'https://example.test/file.pdf' }],
    ['/v1/responses', { type: 'input_text', file_data: pdf }],
    ['/v1/chat/completions', { type: 'file', file: { file_data: pdf, file_id: 'file-shared' } }],
    ['/v1/chat/completions', { type: 'file', file: { file_data: 'not-base64' } }],
    ['/v1/messages', { type: 'input_file', file_data: pdf }],
  ])('continues to reject file references and unsupported inline blocks on %s', (endpoint, content) => {
    expect(() => prepare(endpoint, content)).toThrow(expect.objectContaining({ code: 'STORED_RESOURCE_NOT_SUPPORTED' }));
  });
});
