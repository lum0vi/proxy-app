import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PreferencesProvider } from '../lib/preferences';
import { GettingStarted } from './GettingStarted';

function renderJourney() {
  return renderToStaticMarkup(<MemoryRouter><PreferencesProvider><GettingStarted/></PreferencesProvider></MemoryRouter>);
}

describe('getting started', () => {
  it('starts on the first of four steps with matching navigation controls', () => {
    const html = renderJourney();
    expect(html.match(/aria-controls="journey-preview"/g)).toHaveLength(4);
    expect(html.match(/class="journey-dot"/g)).toHaveLength(4);
    expect(html).toContain('Шаг 01 / 04');
    expect(html).toMatch(/aria-label="Предыдущий шаг" disabled/);
    expect(html).not.toMatch(/aria-label="Следующий шаг" disabled/);
    expect(html).toContain('href="/setup"');
  });

  it('links the entire sample form to registration without collecting any input', () => {
    const html = renderJourney();
    expect(html).toMatch(/<a [^>]*class="journey-form"[^>]*href="\/register"[^>]*>.*hello@example.com.*journey-submit.*?<\/a>/);
    expect(html).not.toContain('<input');
  });
});
