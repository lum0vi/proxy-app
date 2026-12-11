import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';

const pageByteLimit = 512 * 1024;
const pageTextLimit = 12_000;
const redirectLimit = 4;
const urlLimit = 2048;
export const chatLinkConcurrency = 12;
let pendingLookups = 0;

const blockedV4 = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) blockedV4.addSubnet(address, bits);
blockedV4.addAddress('168.63.129.16');

const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  blockedV6.addSubnet(address, bits, 'ipv6');
}

export function isPublicChatAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address);
  return family === 6 && globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
}

const hostnameOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');

function publicUrl(input: string, previous?: URL) {
  const url = new URL(input, previous);
  url.hash = '';
  const hostname = hostnameOf(url);
  if (url.href.length > urlLimit || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port
    || !hostname || (!isIP(hostname) && (!hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal|home\.arpa)$/i.test(hostname)))) {
    throw new BlockedLinkError();
  }
  return url;
}

class BlockedLinkError extends Error {}

async function publicAddress(url: URL, signal: AbortSignal) {
  const hostname = hostnameOf(url);
  if (isIP(hostname)) {
    if (!isPublicChatAddress(hostname)) throw new BlockedLinkError();
    return hostname;
  }
  signal.throwIfAborted();
  if (pendingLookups >= chatLinkConcurrency) throw new Error('Public host lookup capacity reached');
  pendingLookups++;
  const resolved = Promise.resolve().then(() => lookup(hostname, { all: true, order: 'ipv4first' }))
    .finally(() => { pendingLookups--; });
  let abort: () => void = () => undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    const records = await Promise.race([resolved, cancelled]);
    const addresses = records.map(record => record.address);
    if (addresses.some(address => !isPublicChatAddress(address))) throw new BlockedLinkError();
    if (!addresses.length) throw new Error('Public host did not resolve');
    return addresses[0]!;
  } finally { signal.removeEventListener('abort', abort); }
}

function download(url: URL, address: string, signal: AbortSignal): Promise<IncomingMessage> {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    // Keep the original host for TLS and Host while connecting to the checked address.
    const upstream = request(url, {
      agent: false, signal, family: isIP(address),
      lookup: (_host, _options, callback) => callback(null, address, isIP(address)),
      headers: { accept: 'text/html, application/xhtml+xml, text/plain;q=0.9', 'accept-encoding': 'identity', 'user-agent': 'KsapiChat/1.0' },
    }, resolve);
    upstream.once('error', reject);
    upstream.end();
  });
}

type HtmlNode = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const ignored = new Set(['script', 'style', 'template', 'noscript', 'svg', 'iframe', 'nav', 'footer', 'form']);
const blocks = new Set(['p', 'div', 'section', 'article', 'li', 'td', 'th', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote']);
const normalize = (text: string) => text.replace(/[\t \u00a0\r]+/g, ' ').replace(/ *\n[ \n]*/g, '\n').trim();
const attr = (element: Element, name: string) => element.attrs.find(attribute => attribute.name === name)?.value;
const child = (parent: DefaultTreeAdapterTypes.ParentNode | undefined, tag: string) =>
  parent?.childNodes.find((node): node is Element => 'tagName' in node && node.tagName === tag);

function skip(element: Element) {
  return ignored.has(element.tagName) || attr(element, 'hidden') !== undefined || attr(element, 'aria-hidden') === 'true'
    || attr(element, 'role') === 'navigation';
}

function pageText(body: Element) {
  const nodes: HtmlNode[] = [body];
  let main: Element | undefined;
  const articles: Element[] = [];
  while (nodes.length) {
    const node = nodes.pop()!;
    if (!('tagName' in node) || skip(node)) continue;
    if (attr(node, 'id') === 'mw-content-text') return visibleText(node) || visibleText(body);
    if (node.tagName === 'main' || attr(node, 'role') === 'main') main ??= node;
    if (node.tagName === 'article') articles.push(node);
    for (const child of node.childNodes) nodes.push(child);
  }
  const primary = main ?? (articles.length === 1 ? articles[0] : undefined);
  return (primary && visibleText(primary)) || visibleText(body);
}

function visibleText(root: HtmlNode) {
  const parts: string[] = [];
  const nodes: (HtmlNode | '\n')[] = [root];
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node === '\n') parts.push(node);
    else if ('value' in node) parts.push(node.value);
    else if ('childNodes' in node) {
      if ('tagName' in node) {
        if (skip(node)) continue;
        if (blocks.has(node.tagName)) {
          parts.push('\n');
          nodes.push('\n');
        }
      }
      for (let index = node.childNodes.length - 1; index >= 0; index--) nodes.push(node.childNodes[index]!);
    }
  }
  return normalize(parts.join(''));
}

export function extractChatPage(html: string) {
  const root = child(parse(html), 'html');
  const head = child(root, 'head');
  const body = child(root, 'body');
  const titleNode = child(head, 'title');
  const meta = (name: string) => {
    const element = head?.childNodes.find((node): node is Element => 'tagName' in node && node.tagName === 'meta'
      && (attr(node, 'name') === name || attr(node, 'property') === name));
    return element ? normalize(attr(element, 'content') ?? '') : '';
  };
  const title = ((titleNode && visibleText(titleNode)) || meta('og:title')).slice(0, 300);
  const text = body ? pageText(body) : '';
  return { title, text: text || (meta('description') || meta('og:description')).slice(0, 1000), metadataOnly: !text };
}

export type ChatLinkResult =
  | { url: string; status: 'read' | 'metadata'; finalUrl: string; title: string; text: string; truncated: boolean }
  | { url: string; status: 'blocked' | 'unavailable' | 'unsupported' | 'empty' | 'timeout'; httpStatus?: number };

export async function readChatLink(input: string, signal: AbortSignal): Promise<ChatLinkResult> {
  try {
    let url = publicUrl(input);
    for (let redirects = 0; redirects <= redirectLimit; redirects++) {
      const address = await publicAddress(url, signal);
      const response = await download(url, address, signal);
      try {
        const status = response.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location && redirects < redirectLimit) {
          url = publicUrl(response.headers.location, url);
          continue;
        }
        if (status < 200 || status >= 300) return { url: input, status: 'unavailable', httpStatus: status };
        const contentType = response.headers['content-type'] ?? '';
        const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase();
        const encoding = response.headers['content-encoding'];
        if ((encoding && encoding !== 'identity') || !['text/html', 'application/xhtml+xml', 'text/plain'].includes(mediaType ?? '')) {
          return { url: input, status: 'unsupported' };
        }

        const chunks: Buffer[] = [];
        let length = 0;
        let truncated = false;
        for await (const chunk of response as AsyncIterable<Buffer>) {
          const bytes = chunk.subarray(0, pageByteLimit - length);
          chunks.push(bytes);
          length += bytes.length;
          if (bytes.length < chunk.length) {
            truncated = true;
            break;
          }
        }
        const bytes = Buffer.concat(chunks, length);
        const charset = /charset\s*=\s*['"]?([\w-]+)/i.exec(contentType)?.[1];
        let decoder: TextDecoder;
        try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
        const content = decoder.decode(bytes);
        const page = mediaType === 'text/plain' ? { title: '', text: content.trim(), metadataOnly: false } : extractChatPage(content);
        if (!page.title && !page.text) return { url: input, status: 'empty' };
        return {
          url: input, status: page.metadataOnly ? 'metadata' : 'read', finalUrl: url.href,
          title: page.title, text: page.text.slice(0, pageTextLimit), truncated: truncated || page.text.length > pageTextLimit,
        };
      } finally { response.destroy(); }
    }
  } catch (error) {
    if (signal.aborted) return { url: input, status: 'timeout' };
    if (error instanceof BlockedLinkError) return { url: input, status: 'blocked' };
  }
  return { url: input, status: 'unavailable' };
}
