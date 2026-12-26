import { PassThrough } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { App } from './App';
import { AuthProvider } from './lib/auth';
import { PreferencesProvider } from './lib/preferences';

export { publicPages, renderSeoHead, SITE_URL } from './lib/seo';

// Render the same components for every visitor, without API calls or credentials.
// Waiting for allReady also includes lazy-loaded public setup instructions.
export function renderPage(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let html = '';
    let failed = false;
    const output = new PassThrough();
    const fail = (error: unknown) => { failed = true; clearTimeout(timeout); reject(error); };
    const timeout = setTimeout(() => { fail(new Error(`Prerender timed out for ${path}`)); stream.abort(); }, 30_000);
    output.on('data', chunk => { html += chunk.toString(); });
    output.on('error', fail);
    output.on('end', () => { clearTimeout(timeout); if (!failed) resolve(html); });
    const stream = renderToPipeableStream(
      <StaticRouter location={path}><PreferencesProvider><AuthProvider><App/></AuthProvider></PreferencesProvider></StaticRouter>,
      { onAllReady() { stream.pipe(output); }, onShellError: fail, onError: fail },
    );
  });
}
