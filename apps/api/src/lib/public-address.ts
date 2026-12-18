import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const urlLimit = 2048;
export const publicLookupLimit = 12;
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

export function publicUrl(input: string, previous?: URL) {
  const url = new URL(input, previous);
  url.hash = '';
  const hostname = hostnameOf(url);
  if (url.href.length > urlLimit || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port
    || !hostname || (!isIP(hostname) && (!hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal|home\.arpa)$/i.test(hostname)))) {
    throw new BlockedLinkError();
  }
  return url;
}

export class BlockedLinkError extends Error {}

export async function publicAddress(url: URL, signal: AbortSignal) {
  const hostname = hostnameOf(url);
  if (isIP(hostname)) {
    if (!isPublicChatAddress(hostname)) throw new BlockedLinkError();
    return hostname;
  }
  signal.throwIfAborted();
  if (pendingLookups >= publicLookupLimit) throw new Error('Public host lookup capacity reached');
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
