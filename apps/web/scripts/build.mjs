import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { checkSeo } from './check-seo.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(root, 'dist');
await build({ root });
// Keep temporary SSR modules out of the public output, but within node_modules
// resolution range for React. No runtime Node server is needed in the gateway.
const cache = resolve(root, 'node_modules/.cache');
await mkdir(cache, { recursive: true });
const ssrDir = await mkdtemp(resolve(cache, 'ksapi-seo-'));
try {
  await build({ root, publicDir: false, build: { ssr: 'src/entry-server.tsx', outDir: ssrDir, emptyOutDir: true } });
  const { renderPage, publicPages, renderSeoHead, SITE_URL } = await import(pathToFileURL(resolve(ssrDir, 'entry-server.js')).href);
  const template = (await readFile(resolve(dist, 'index.html'), 'utf8'))
    .replace(/<meta\b[^>]*data-seo[^>]*>\s*/g, '').replace(/<title\b[^>]*data-seo[^>]*>[^<]*<\/title>\s*/g, '');
  const withHead = path => template.replace('<!--seo-head-->', renderSeoHead(path));
  await writeFile(resolve(dist, 'app.html'), withHead('/app.html'));
  for (const { path } of publicPages) {
    const htmlBody = await renderPage(path);
    // A replacement callback preserves literal $ in shell examples.
    const rendered = withHead(path).replace('<div id="root"></div>', () => `<div id="root" data-prerendered="${path}">${htmlBody}</div>`);
    const file = resolve(dist, path === '/' ? 'index.html' : `${path.slice(1)}/index.html`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, rendered);
    console.log(`Prerendered ${path}`);
  }
  const notFound = await renderPage('/404');
  await writeFile(resolve(dist, '404.html'), withHead('/404').replace('<div id="root"></div>', () => `<div id="root">${notFound}</div>`));
  await writeFile(resolve(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${publicPages.filter(page => !('noindex' in page && page.noindex)).map(({ path }) => `  <url><loc>${SITE_URL}${path === '/' ? '/' : path}</loc></url>`).join('\n')}\n</urlset>\n`);
  // Let crawlers see noindex on login/registration. Robots is not access control.
  await writeFile(resolve(dist, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /v1/\nDisallow: /v1beta/\nDisallow: /dashboard\nDisallow: /admin\nDisallow: /grafana\nDisallow: /health\nDisallow: /nginx_status\nDisallow: /metrics\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  await checkSeo(dist);
} finally {
  await rm(ssrDir, { recursive: true, force: true });
}
