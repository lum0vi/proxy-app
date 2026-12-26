import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { extractChatPage, isPublicChatAddress, readChatLink } from './chat-links.js';

const dnsLookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup: dnsLookup }));
vi.mock('node:https', () => ({ request: vi.fn() }));

const transport = vi.mocked(request);
const signal = () => new AbortController().signal;

function respond(status: number, headers: Record<string, string>, html = '') {
  transport.mockImplementationOnce((_url, options, onResponse) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      end() {
        options.lookup?.('example.test', {}, (_error, address, family) => {
          expect([address, family]).toEqual(['8.8.8.8', 4]);
        });
        const incoming = Object.assign(Readable.from([Buffer.from(html)]), { statusCode: status, headers });
        onResponse?.(incoming as unknown as IncomingMessage);
      },
    }) as unknown as ClientRequest;
  });
}

describe('chat link reader', () => {
  beforeEach(() => {
    transport.mockReset();
    dnsLookup.mockReset().mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
  });

  it('extracts readable text and entity values from HTML and skips scripts and navigation', () => {
    expect(extractChatPage('<title>News &amp; notes</title><nav>Menu</nav><main><h1>Title</h1><p>Hello &lt;world&gt;</p>'
      + '<script>ignored</script><div hidden>hidden</div></main>')).toEqual({
      title: 'News & notes', text: 'Title\nHello <world>', metadataOnly: false,
    });
    expect(extractChatPage('<title>Example</title><meta name="description" content="About the site"><div id="app"></div>'))
      .toEqual({ title: 'Example', text: 'About the site', metadataOnly: true });
  });

  it('connects to the checked public address and reads a redirected HTML page', async () => {
    respond(302, { location: '/article' });
    respond(200, { 'content-type': 'text/html; charset=utf-8' }, '<title>Сайт</title><p>Описание</p>');
    await expect(readChatLink('https://example.test/', signal())).resolves.toEqual({
      url: 'https://example.test/', status: 'read', finalUrl: 'https://example.test/article',
      title: 'Сайт', text: 'Описание', truncated: false,
    });
    expect(dnsLookup).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('prefers article content over Wikipedia language menus and reports HTTP failures', async () => {
    expect(extractChatPage('<main>Languages<div id="mw-content-text"><p>Первый iPhone</p></div></main>').text)
      .toBe('Первый iPhone');
    expect(extractChatPage('Menu<main><p>Article</p></main>Related').text).toBe('Article');
    respond(403, {}, 'private diagnostic');
    await expect(readChatLink('https://example.test/', signal())).resolves.toEqual({
      url: 'https://example.test/', status: 'unavailable', httpStatus: 403,
    });
  });

  it('rejects private DNS answers and checks redirect destinations before making a second request', async () => {
    dnsLookup.mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]);
    await expect(readChatLink('https://example.test/', signal())).resolves.toMatchObject({ status: 'blocked' });
    expect(transport).not.toHaveBeenCalled();
    respond(302, { location: 'https://127.0.0.1/' });
    await expect(readChatLink('https://example.test/', signal())).resolves.toMatchObject({ status: 'blocked' });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('rejects non-public IP families, unsupported protocols, credentials and alternate ports', async () => {
    expect(isPublicChatAddress('2600::')).toBe(true);
    for (const address of ['127.0.0.1', '169.254.169.254', '100.64.0.1', '168.63.129.16', '::1', '::ffff:127.0.0.1',
      'fd12::1', 'fe80::1', '2001:db8::1']) {
      expect(isPublicChatAddress(address)).toBe(false);
    }
    for (const url of ['file:///example', 'https://user:pass@example.test/', 'https://example.test:8443/']) {
      await expect(readChatLink(url, signal())).resolves.toMatchObject({ status: 'blocked' });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('caps the amount of webpage text sent back to chat', async () => {
    respond(200, { 'content-type': 'text/plain' }, 'a'.repeat(540_000));
    const result = await readChatLink('https://example.test/', signal());
    expect(result).toMatchObject({ status: 'read', truncated: true });
    expect('text' in result && result.text.length).toBe(12_000);
  });
});
