import { describe, expect, it } from 'vitest';
import { filterChoices, modelChoices, modelFamily } from './credential-models';

const pools = [
  { id: 'a', name: 'Main', protocol: 'OPENAI', baseUrl: 'https://a.invalid' },
  { id: 'b', name: 'Backup', protocol: 'OPENAI', baseUrl: 'https://b.invalid' },
];
const rate = { poolId: 'a', active: true, inputPerMillion: '0.1', outputPerMillion: '0', cachedInputPerMillion: '0',
  perRequest: '0', perSecond: '0' };
const rates = [
  { ...rate, model: 'gpt-test' }, { ...rate, model: 'anthropic/claude-test' },
  { ...rate, poolId: 'b', model: 'gpt-test' }, { ...rate, model: 'retired', active: false },
  { ...rate, model: 'unpriced', inputPerMillion: '0' },
];

describe('admin model selection', () => {
  it('distinguishes channels with the same model ID and only offers active positive rates', () => {
    expect(modelChoices(pools, rates, '').map(({ pool }) => pool.id)).toEqual(['a', 'a', 'b']);
    expect(modelChoices(pools, rates, 'b').map(({ model }) => model)).toEqual(['gpt-test']);
  });

  it('searches family, channel and exact model names independently of case', () => {
    const choices = modelChoices(pools, rates, '');
    expect(filterChoices(choices, '  OPENAI   backup ', '')[0]?.pool.id).toBe('b');
    expect(filterChoices(choices, 'клод', '')[0]?.model).toBe('anthropic/claude-test');
    expect(filterChoices(choices, 'test', 'GPT')).toHaveLength(2);
    expect(filterChoices(choices, 'beta', 'Claude')).toHaveLength(0);
    expect(modelFamily('gpt-image-2', 'IMAGES')).toBe('Images');
    expect(modelFamily('video-a', 'VIDEOS')).toBe('Videos');
    expect(modelFamily('custom', 'GEMINI')).toBe('Gemini');
  });
});
