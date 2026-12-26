import { Decimal } from 'decimal.js';
import { z } from 'zod';
import type { Protocol } from '../proxy/protocols.js';

export const topApiOrigin = 'https://topapi.io';
export const topApiAccount = 'topapi';
export const topApiUnits = 500_000;
const million = 1_000_000;
const id = z.string().regex(/^[A-Za-z0-9._:/-]{1,200}$/);
const cost = z.number().finite().nonnegative();
const pricingRow = z.object({
  model_name: id, enable_groups: z.array(z.string()), supported_endpoint_types: z.array(z.string()),
  quota_type: z.number(), model_ratio: cost, completion_ratio: cost, cache_ratio: cost.nullish(),
  create_cache_ratio: cost.nullish(), model_price: cost, billing_expr: z.string().max(4096).nullish(),
  billing_mode: z.string().nullish(),
});
type Entry = z.infer<typeof pricingRow>;
const pricing = z.object({
  success: z.literal(true), data: z.array(pricingRow).min(1).max(2000),
  group_aliases: z.record(z.string(), z.string()).default({}),
  group_ratio: z.record(z.string(), cost),
});
const groupList = z.record(z.string(), z.object({ ratio: z.union([cost, z.string()]) }));
const channelSpecs: Record<string, [string, Protocol]> = {
  'Codex福利': ['codex', 'OPENAI'],
  'CC kiro': ['claude-kiro', 'ANTHROPIC'],
  'CC Max': ['claude-max', 'ANTHROPIC'],
  'CC满血': ['claude', 'ANTHROPIC'],
  'Gemini福利': ['gemini', 'OPENAI_CHAT'],
  'Grok畅享': ['grok', 'OPENAI'],
  '国模': ['cn', 'OPENAI_CHAT'],
  '特价国模': ['cn-value', 'OPENAI_CHAT'],
  '夯爆了【图】': ['images', 'IMAGES'],
};

export type TopRate = {
  model: string; input: string; cached: string; output: string; perRequest: string;
  mediaOptions: Record<string, number[]>; threshold: number | null; inputMultiplier: string; outputMultiplier: string; responsesOnly: boolean;
};
export type TopChannel = { group: string; slug: string; protocol: Protocol; name: string; ratio: number; rates: TopRate[] };

function unsupported(): never { throw new Error('TOPAPI_UNSUPPORTED_TARIFF'); }

// Parse only the two linear token tariff forms used by TopAPI. Expressions
// belong to a remote service and must never be evaluated as executable code.
function tokenTier(expr: string) {
  const match = /^tier\("[^"]{1,100}",\s*([^()]+)\)$/.exec(expr);
  if (!match) unsupported();
  const values = new Map<string, Decimal>();
  for (const term of match[1]!.split('+')) {
    const m = /^(p|c|cr|cc|cc1h)\s*\*\s*(\d{1,10}(?:\.\d{1,24})?)$/.exec(term.trim());
    if (!m || values.has(m[1]!)) unsupported();
    values.set(m[1]!, new Decimal(m[2]!));
  }
  const input = values.get('p'), output = values.get('c'), cached = values.get('cr');
  if (!input?.gt(0) || !output?.gt(0) || !cached) unsupported();
  return { input, output, cached, short: values.get('cc'), hour: values.get('cc1h') };
}

const imageBySize = 'v1:let size = lower(string(param("size") ?? "")); let dims = split(size, "x"); '
  + 'let edge = size matches "^[0-9]+x[0-9]+$" ? max(float(dims[0]), float(dims[1])) : 0; '
  + '(edge >= 3840 || size == "4k" ? tier("4K", 180000) : edge >= 2000 || size == "2k" ? tier("2K", 150000) : tier("1K", 100000)) * max(1, float(param("n") ?? 1))';
const imageByQuality = 'v1:param("quality") == "4K" || param("quality") == "4k" ? tier("4K", 250000) : '
  + 'param("quality") == "2K" || param("quality") == "2k" || param("quality") == "hd" || param("quality") == "high" ? tier("2K", 200000) : tier("1K", 150000)';

function rateFor(row: Entry, protocol: Protocol, ratio: number): TopRate {
  const model = row.model_name;
  const price = (amount: Decimal.Value) => new Decimal(amount).mul(ratio).toFixed(8);
  const expr = row.billing_expr?.trim() ?? '';
  const endpoints = row.supported_endpoint_types;
  const result: TopRate = { model, input: '0', cached: '0', output: '0', perRequest: '0',
    mediaOptions: {}, threshold: null, inputMultiplier: '1', outputMultiplier: '1', responsesOnly: false };
  if ((row.billing_mode && row.billing_mode !== 'tiered_expr') || Boolean(row.billing_mode) !== Boolean(expr)) unsupported();

  if (protocol === 'IMAGES') {
    // The gateway accepts only the base generation here. size, quality and
    // image editing require separate rates and are rejected by validateMediaRate.
    if (row.quota_type !== 1 || !endpoints.includes('openai')) unsupported();
    // Reject changed conditions even when the last tier still matches.
    if (model.startsWith('gpt-image-')) {
      if (row.model_price !== 0.1 || expr !== imageBySize) unsupported();
    } else if (model === 'nano-banana-2' || model === 'nano-banana-2.1') {
      if (model === 'nano-banana-2' ? row.model_price !== 0.15 || expr !== imageByQuality : !row.model_price || expr) unsupported();
      result.mediaOptions.n = [1]; // flat fee, not a per-image multiplier
    } else unsupported();
    result.perRequest = price(row.model_price);
    return result;
  }

  if (row.quota_type !== 0 ||
    (protocol === 'OPENAI' && !endpoints.includes('openai-response')) ||
    (protocol === 'OPENAI_CHAT' && !endpoints.includes('openai')) ||
    (protocol === 'ANTHROPIC' && !endpoints.includes('anthropic'))) unsupported();
  result.responsesOnly = protocol === 'OPENAI' && !endpoints.includes('openai');
  if (expr) {
    const tiers = /^len\s*<=\s*(\d{1,9})\s*\?\s*(tier\(.+?\))\s*:\s*(tier\(.+\))$/.exec(expr);
    const base = tokenTier(tiers?.[2] ?? expr);
    const verifyWrites = (tier: ReturnType<typeof tokenTier>) => {
      if (protocol === 'ANTHROPIC' && (!tier.short?.eq(tier.input.mul('1.25')) || !tier.hour?.eq(tier.input.mul(2)))) unsupported();
    };
    verifyWrites(base);
    result.input = price(base.input);
    result.output = price(base.output);
    result.cached = price(base.cached);
    if (tiers) {
      const high = tokenTier(tiers[3]!);
      verifyWrites(high);
      const input = high.input.div(base.input), output = high.output.div(base.output);
      result.threshold = Number(tiers[1]);
      if (!result.threshold || !high.cached.eq(base.cached.mul(input)) || input.lt(1) || output.lt(1)
        || input.dp() > 4 || output.dp() > 4 || input.gt(1000) || output.gt(1000)) unsupported();
      result.inputMultiplier = input.toString();
      result.outputMultiplier = output.toString();
    }
  } else {
    if (protocol === 'ANTHROPIC' && row.create_cache_ratio != null && row.create_cache_ratio !== 1.25) unsupported();
    const base = new Decimal(row.model_ratio).mul(million).div(topApiUnits);
    result.input = price(base);
    result.cached = price(base.mul(row.cache_ratio ?? 1));
    result.output = price(base.mul(row.completion_ratio));
  }
  if (Number(result.input) <= 0 || Number(result.output) <= 0) unsupported();
  return result;
}

export function topApiPlan(prices: unknown, accountModels: unknown, accountGroups: unknown): TopChannel[] {
  const catalog = pricing.parse(prices);
  const groups = groupList.parse(accountGroups);
  const models = new Set(z.array(id).min(1).max(2000).parse(accountModels));
  const channels = new Map<string, TopChannel>();
  const seen = new Set<string>();
  for (const row of catalog.data) {
    if (!models.has(row.model_name)) continue;
    if (seen.has(row.model_name)) throw new Error('TOPAPI_DUPLICATE_MODEL');
    seen.add(row.model_name);
    const choices = row.enable_groups.flatMap(label => {
      const group = catalog.group_aliases[label] ?? label;
      if (!Object.hasOwn(channelSpecs, group) || !Object.hasOwn(groups, group)) return [];
      const [slug, protocol] = channelSpecs[group]!;
      const ratio = Number(groups[group]!.ratio);
      if (!(ratio > 0) || ratio !== catalog.group_ratio[label]) return [];
      return [{ slug, protocol, ratio, group }];
    }).sort((a, b) => a.ratio - b.ratio || a.slug.localeCompare(b.slug));
    const choice = choices[0];
    if (!choice) throw new Error('TOPAPI_UNSUPPORTED_GROUP');
    const { group, slug, ratio, protocol } = choice;
    let channel = channels.get(group);
    if (!channel) {
      channel = { group, slug: 'topapi-' + slug, name: 'ksapi-' + slug, protocol, ratio, rates: [] };
      channels.set(group, channel);
    }
    channel.rates.push(rateFor(row, protocol, ratio));
  }
  if (seen.size !== models.size) throw new Error('TOPAPI_INCOMPLETE_PRICING');
  const result = [...channels.values()].sort((a, b) => a.slug.localeCompare(b.slug));
  for (const channel of result) channel.rates.sort((a, b) => a.model.localeCompare(b.model));
  return result;
}
