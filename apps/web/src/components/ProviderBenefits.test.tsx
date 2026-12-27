import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PreferencesProvider } from '../lib/preferences';
import type { ModelRate } from '../lib/store';
import { catalogGroups, featured, filterGroups, savings, matchesModel, setupUrl } from '../lib/model-pricing';
import { ModelGroups, ModelRates } from './ModelRates';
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
      rate('gemini-3.1-pro', '0.40', '2.40'),
      rate('gpt-6-luna', '0.01', '0.05'),
      rate('claude-opus-5-5', '1.92', '9.60'),
      rate('gpt-6.1-sol', '0.2', '1'),
    ]);
    expect(html.match(/href="\/models[^"]*"/g)).toEqual(['href="/models/claude"', 'href="/models/gpt"', 'href="/models/gemini"', 'href="/models"']);
    expect(html.match(/<h3>.*?<\/h3>/g)).toEqual([
      '<h3>Claude</h3>', '<h3>GPT</h3>', '<h3>Gemini</h3>',
    ]);
    expect(html.match(/[\d,]+ USD/g)).toEqual(['1,92 USD', '4,00 USD', '9,60 USD', '20,00 USD', '0,20 USD', '2,00 USD', '1,00 USD', '10,00 USD', '0,40 USD', '2,00 USD', '2,40 USD', '12,00 USD']);
    expect(html.match(/Экономия \d+%/g)).toEqual(['Экономия 52%', 'Экономия 90%', 'Экономия 80%']);
    expect(html.match(/<s>/g)).toHaveLength(6);
    expect(html.match(/provider-benefit spotlight/g)).toHaveLength(3);
  });

  it('never substitutes other models or stale prices for missing or unavailable rates', () => {
    const html = renderComparison([rate('gpt-6-astra', '1', '5'), rate('claude-opus-5-5', '2', '10', false)]);
    expect(html).not.toContain('USD');
    expect(html.match(/<strong>—<\/strong>/g)).toHaveLength(6);
  });
});

describe('model pricing', () => {
  const opus = { ...rate('claude-opus-5-5', '4', '20'), protocol: 'ANTHROPIC' as const, cachedInputPerMillion: '0.2' };
  it('uses the smaller of the two discounts and never advertises negative savings', () => {
    const official = featured.find(f => f.name === 'Claude')!.official;
    expect(savings({ ...opus, inputPerMillion: '1', outputPerMillion: '15' }, official)).toBe(25);
    expect(savings({ ...opus, outputPerMillion: '12' }, official)).toBe(0);
    expect(savings({ ...opus, outputPerMillion: '21' }, official)).toBe(0);
  });

  it.each([true, false])('keeps families together without spotlight in the full catalog, table=%s', table => {
    const gpt = rate('gpt-6.1-sol', '2', '10');
    const groups = catalogGroups({
      models: [gpt, opus, rate('gpt-6-luna', '1', '5'), rate('claude-haiku-5', '1', '5')],
      unpricedModels: [{ model: 'claude-test', protocol: 'ANTHROPIC' }],
    });
    expect(groups.map(g => g.name)).toEqual(['Claude', 'GPT']);
    expect(groups[0]?.items.map(item => item.model)).toEqual(['claude-opus-5-5', 'claude-haiku-5', 'claude-test']);
    expect(filterGroups(groups, 'GPT', 'luna')[0]?.items).toHaveLength(1);
    expect(filterGroups(groups, '', 'opus 5.5')).toEqual([{ name: 'Claude', items: [opus] }]);
    const html = renderToStaticMarkup(<MemoryRouter><PreferencesProvider>
      <ModelGroups groups={groups} table={table} price={String}/>
    </PreferencesProvider></MemoryRouter>);
    expect(html).not.toContain('spotlight');
    expect(html.indexOf('Claude Test')).toBeLessThan(html.indexOf('GPT-6.1 Sol'));
    if (table) {
      expect(html.match(/<table>/g)).toHaveLength(2);
      expect(html).not.toContain('Копировать');
      expect(html.match(/<th>/g)).toHaveLength(6);
    }
  });

  it('searches by exact ID or formatted name and connects with the exact ID', () => {
    expect(matchesModel(opus, 'OPUS 5.5')).toBe(true);
    expect(matchesModel(opus, 'claude-opus-5-5')).toBe(true);
    expect(matchesModel(opus, 'opus 4')).toBe(false);
    expect(setupUrl(opus)).toBe('/setup?model=ANTHROPIC%2Fclaude-opus-5-5#setup-claude-1');
  });

  it.each([true, false])('renders media rates, unavailable and pending prices in table mode %s', table => {
    const image = { ...rate('test-image', '0', '0'), protocol: 'IMAGES' as const, perRequest: '0.12' };
    const html = renderToStaticMarkup(<MemoryRouter><PreferencesProvider>
      <ModelRates items={[opus, image, { ...opus, model: 'offline', available: false }, { model: 'pending', protocol: 'GEMINI' }]} table={table} price={v => '$' + v}/>
    </PreferencesProvider></MemoryRouter>);
    expect(html).toContain('$0.12');
    expect(html).toContain('$20');
    expect(html).toContain('Недоступна');
    expect(html).not.toContain('ANTHROPIC%2Foffline');
    expect(html).toContain('Pending');
  });
});
