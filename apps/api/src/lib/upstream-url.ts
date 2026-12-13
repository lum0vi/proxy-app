import { config } from '../config.js';

// Use the same policy on admin input, discovery and the request path.
// Database rows may predate the current validation rules.
export function upstreamOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && !(config.NODE_ENV !== 'production' && url.protocol === 'http:')) return;
    if (url.username || url.password || value.includes('?') || value.includes('#')) return;
    return url.origin;
  } catch { return; }
}
