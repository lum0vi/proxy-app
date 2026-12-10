import { describe, expect, it } from 'vitest';
import { pageMetadata, renderSeoHead, structuredData } from './seo';

describe('search metadata and navigation boundaries', () => {
  it('gives each public route its own production canonical, including slash variants', () => {
    expect(pageMetadata('/tokens/').canonical).toBe('https://ksapi.ru/tokens');
    expect(pageMetadata('/').canonical).toBe('https://ksapi.ru/');
    expect(pageMetadata('/docs').title).not.toBe(pageMetadata('/').title);
    expect(renderSeoHead('/tokens')).not.toContain('localhost');
  });

  it.each(['/login', '/register', '/password-reset', '/admin/users', '/dashboard/keys/123/setup', '/dashboard/chat', '/not-a-page', '/docs/missing', '/api/keys'])(
    'does not leave public metadata or structured data on %s', path => {
      const head = renderSeoHead(path);
      expect(head).toContain('noindex, nofollow');
      expect(head).not.toContain('rel="canonical"');
      expect(head).not.toContain('og:');
      expect(structuredData(path)).toBeNull();
    },
  );

  it('keeps canonical URLs stable when the user switches languages', () => {
    expect(pageMetadata('/api-keys', 'en').canonical).toBe(pageMetadata('/api-keys', 'ru').canonical);
    expect(renderSeoHead('/api-keys', 'en')).toContain('Buy an API key');
    expect(renderSeoHead('/api-keys', 'ru')).toContain('Купить API-ключ');
    expect(structuredData('/api-keys', 'en')?.['@graph'].find(node => node['@type'] === 'WebPage')).toMatchObject({ inLanguage: 'en' });
  });
});
