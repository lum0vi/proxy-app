import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelPaths } from './model-paths.mjs';

// Inspect the shipped artifact, rather than only testing metadata helpers.
export async function checkSeo(dist) {
  const corePaths = ['/', '/api-keys', '/tokens', '/codex-api', '/setup', '/docs', '/offer', '/consent', '/terms', '/privacy'];
  const paths = [...corePaths, ...modelPaths];
  for (const file of [...paths.map(path => path === '/' ? 'index.html' : path.slice(1) + '/index.html'), 'openapi.yaml']) {
    const content = await readFile(resolve(dist, file), 'utf8');
    assert.doesNotMatch(content, /\bUSDT\b|\bTON\b|NOWPayments|криптовалют|криптооплат|блокчейн|кошел[ьеё]|₮/iu, file);
  }
  const titles = new Set();
  const descriptions = new Set();
  for (const path of paths) {
    const html = await readFile(resolve(dist, path === '/' ? 'index.html' : `${path.slice(1)}/index.html`), 'utf8');
    const title = html.match(/<title[^>]*>([^<]+)<\/title>/)?.[1];
    assert.ok(title?.includes('Ksapi'), `${path}: branded title`);
    assert.equal((html.match(/<title\b/g) ?? []).length, 1, `${path}: one title`);
    assert.ok(!titles.has(title), `${path}: unique title`);
    titles.add(title);
    const description = html.match(/<meta[^>]*name="description"[^>]*content="([^"]+)"/)?.[1];
    assert.ok(description && description.length >= 70 && description.length <= 200, `${path}: meaningful description`);
    assert.ok(!descriptions.has(description), `${path}: unique description`);
    descriptions.add(description);
    const canonicals = [...html.matchAll(/<link[^>]*rel="canonical"[^>]*href="([^"]+)"/g)];
    assert.equal(canonicals.length, 1, `${path}: one canonical`);
    assert.equal(canonicals[0][1], `https://ksapi.ru${path}`);
    assert.match(html, /name="robots" content="index, follow, max-image-preview:large"/);
    assert.doesNotMatch(html, /noindex|\[object Object\]|<!--\$!-->/, `${path}: no failed SSR or noindex`);
    assert.match(html, /<html lang="ru">/);
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, `${path}: one rendered heading`);
    const body = html.split('<body>')[1].replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, '');
    assert.ok(body.length > 1500, `${path}: useful content without JavaScript`);
    assert.ok(html.includes(`data-prerendered="${path}"`), `${path}: hydration marker`);
    const destinations = modelPaths.includes(path) ? paths : [...corePaths, '/models'];
    for (const destination of destinations.filter(p => p !== '/')) assert.ok(html.includes(`href="${destination}"`), `${path}: crawlable link to ${destination}`);
    const data = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)];
    assert.equal(data.length, 1, `${path}: one structured graph`);
    const graph = JSON.parse(data[0][1]);
    assert.equal(graph['@context'], 'https://schema.org');
    assert.equal(graph['@graph'].find(node => node['@type'] === 'WebPage')?.url, `https://ksapi.ru${path}`);
  }
  const sitemap = await readFile(resolve(dist, 'sitemap.xml'), 'utf8');
  assert.deepEqual([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]).sort(), paths.map(path => `https://ksapi.ru${path}`).sort());
  assert.match(sitemap, /xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9"/);
  const robots = await readFile(resolve(dist, 'robots.txt'), 'utf8');
  assert.match(robots, /Sitemap: https:\/\/ksapi.ru\/sitemap.xml/);
  assert.doesNotMatch(robots, /Disallow: \/(?:\s|$)|Disallow: \/assets/);
  for (const file of ['app.html', '404.html']) {
    const html = await readFile(resolve(dist, file), 'utf8');
    assert.match(html, /name="robots" content="noindex, nofollow"/);
    assert.doesNotMatch(html, /rel="canonical"|application\/ld\+json/);
  }
  const docs = await readFile(resolve(dist, 'docs/index.html'), 'utf8');
  assert.ok(docs.includes('$KSAPI_API_KEY'), 'Shell variables must survive template replacement');
  const setup = await readFile(resolve(dist, 'setup/index.html'), 'utf8');
  assert.match(setup, /Windows/); assert.match(setup, /macOS/); assert.match(setup, /Linux/);
  assert.match(setup, /config.toml/); // lazy setup component was fully rendered
  for (const [name, constant] of [['consent', 'REGISTRATION_CONSENT'], ['terms', 'REGISTRATION_AGREEMENT'], ['offer', 'CHECKOUT_OFFER']]) {
    const content = await readFile(new URL(`../src/content/${name}.md`, import.meta.url), 'utf8');
    const version = JSON.parse(await readFile(new URL(`../src/content/${name}-version.json`, import.meta.url), 'utf8'));
    const backend = await readFile(new URL(`../../api/src/legal/${name}.ts`, import.meta.url), 'utf8');
    assert.equal(createHash('sha256').update(content).digest('hex'), version.sha256, `${name}: displayed document hash matches UI version`);
    assert.ok(backend.includes(`${constant}_SHA256 = '${version.sha256}'`), `${name}: backend records the displayed document hash`);
    assert.ok(backend.includes(`${constant}_VERSION = '${version.version}'`), `${name}: frontend and backend versions match`);
  }
  for (const name of ['offer', 'consent', 'terms', 'privacy']) {
    const legal = await readFile(resolve(dist, `${name}/index.html`), 'utf8');
    assert.match(legal, /Колесников Иван Дмитриевич/);
    assert.match(legal, /ivan.kolesnikov143@mail.ru/);
    assert.doesNotMatch(legal, /\[полное ФИО\]|\[дата публикации\]/);
  }
  console.log(`SEO checks passed: ${paths.length} public HTML pages, sitemap, robots, private shell and 404.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await checkSeo(fileURLToPath(new URL('../dist', import.meta.url)));
}
