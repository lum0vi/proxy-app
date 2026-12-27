import assert from 'node:assert/strict';
import { modelPaths } from './model-paths.mjs';

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:5187');
const request = path => fetch(new URL(path, origin), { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
const paths = ['/', '/api-keys', '/tokens', '/codex-api', '/setup', '/docs', '/offer', '/consent', '/terms', '/privacy', ...modelPaths];
for (const path of paths) {
  const response = await request(path);
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.doesNotMatch(response.headers.get('x-robots-tag') ?? '', /noindex/);
  const html = await response.text();
  assert.ok(html.includes(`href="https://ksapi.ru${path}"`), `${path}: production canonical`);
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1, `${path}: rendered H1`);
}
for (const path of paths.filter(path => path !== '/')) {
  for (const suffix of ['/', '/index.html']) {
    const response = await request(`${path}${suffix}?utm_source=seo-check`);
    assert.equal(response.status, 308, `${path}${suffix}: permanent redirect`);
    assert.equal(response.headers.get('location'), `${path}?utm_source=seo-check`);
  }
}
const index = await request('/index.html');
assert.equal(index.status, 308); assert.equal(index.headers.get('location'), '/');
const privacy = await request('/privacy');
assert.equal(privacy.status, 200);
const privacyHtml = await privacy.text();
assert.match(privacyHtml, /Политика вступает в силу \d{1,2} [а-яё]+ \d{4} года/);
assert.doesNotMatch(privacyHtml, /Проект от|ЗАПОЛНИТЬ/iu);
for (const path of ['/login', '/register', '/password-reset?token=example', '/dashboard', '/dashboard/keys/123/setup', '/admin/providers']) {
  const response = await request(path);
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get('x-robots-tag'), /noindex/);
  const html = await response.text();
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  assert.doesNotMatch(html, /rel="canonical"|data-prerendered/);
}
for (const path of ['/not-an-existing-page', '/docs/missing', '/assets/missing.js', '/app.html', '/404.html']) {
  const response = await request(path);
  assert.equal(response.status, 404, path);
  assert.match(response.headers.get('x-robots-tag'), /noindex/);
}
const robots = await request('/robots.txt');
assert.equal(robots.status, 200); assert.match(robots.headers.get('content-type'), /text\/plain/);
assert.match(await robots.text(), /Sitemap: https:\/\/ksapi.ru\/sitemap.xml/);
const sitemap = await request('/sitemap.xml');
assert.equal(sitemap.status, 200); assert.match(sitemap.headers.get('content-type'), /(?:text|application)\/xml/);
assert.equal((await sitemap.text()).match(/<loc>/g)?.length, paths.length);
const home = await (await request('/')).text();
const css = home.match(/href="(\/assets\/[^" ]+\.css)"/)?.[1];
assert.ok(css, 'stylesheet link');
const asset = await request(css);
assert.equal(asset.status, 200); assert.match(asset.headers.get('content-type'), /text\/css/);
const health = await request('/health/nginx');
assert.equal(health.status, 200); assert.equal(await health.text(), 'ok\n');
console.log('Nginx SEO checks passed: public HTML, redirects, private routes, real 404, robots, sitemap, assets and healthcheck.');
