import { MIMEType } from 'node:util';

export function mediaType(value: string | null): string | undefined {
  if (!value) return undefined;
  try { return new MIMEType(value).essence; }
  catch { return undefined; }
}

export function isJsonMediaType(value: string | undefined): boolean {
  return value === 'application/json'
    || Boolean(value?.startsWith('application/') && value.length > 'application/+json'.length && value.endsWith('+json'));
}
