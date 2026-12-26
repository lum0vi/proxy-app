import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PreferencesProvider } from '../lib/preferences';
import type { ModelRate } from '../lib/store';
import { ProviderBenefits } from './ProviderBenefits';

function rate(model: string, input: string, output: string, available = true): ModelRate {
  return {
    model, available, protocol: 'OPENAI', inputPerMillion: input, outputPerMillion: output,
    cachedInputPerMillion: '0', perRequest: '0', perSecond: '0', mediaOptions: {},
    longContextThreshold: null, longContextMultiplier: '1', peakMultiplier: '1',
  };
}

function renderComparison(models: ModelRate[]) {
  return renderToStaticMarkup(<MemoryRouter>
    <PreferencesProvider><ProviderBenefits models={models}/></PreferencesProvider>
  </MemoryRouter>);
}

describe('featured model rates', () => {
  it('uses the exact catalog IDs in display order, with separate input and output prices', () => {
    const html = renderComparison([
      rate('gemini-4-neon-high', '1', '1'),
      rate('gemini-4-neon', '3', '15'),
      rate('gpt-6-luna', '0.01', '0.05'),
      rate('claude-opus-5-5', '2', '10'),
      rate('gpt-6.3-astra', '1.25', '5'),
    ]);
    expect(html.match(/<h3>.*?<\/h3>/g)).toEqual([
      '<h3>GPT Astra 6.3</h3>', '<h3>Claude Opus 5.5</h3>', '<h3>Gemini Neon 4</h3>',
    ]);
    expect(html.match(/[\d,]+ USD/g)).toEqual(['1,25 USD', '5,00 USD', '2,00 USD', '10,00 USD', '3,00 USD', '15,00 USD']);
  });

  it('never substitutes other models or stale prices for missing or unavailable rates', () => {
    const html = renderComparison([rate('gpt-6-astra', '1', '5'), rate('claude-opus-5-5', '2', '10', false)]);
    expect(html).not.toContain('USD');
    expect(html.match(/<strong>—<\/strong>/g)).toHaveLength(6);
  });
});
