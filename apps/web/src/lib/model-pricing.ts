import { modelFamily } from './credential-models';
import type { Locale } from './preferences';
import { money, type ModelOption, type ModelRate, type Product } from './store';

// Standard, uncached prices in USD / 1M tokens for short prompts. Verified 2026-12-27.
export const families = [
  { name: 'Claude', featuredId: 'claude-opus-5-5',
    official: { inputPerMillion: 4, outputPerMillion: 20, url: 'https://platform.claude.com/docs/en/about-claude/pricing' },
    maker: 'Anthropic', ru: 'Анализ документов, программирование и автоматизация сложных задач.', en: 'Document analysis, programming and complex workflows.' },
  { name: 'GPT', featuredId: 'gpt-6.1-sol',
    official: { inputPerMillion: 2, outputPerMillion: 10, url: 'https://developers.openai.com/api/docs/models/gpt-6.1-sol' },
    maker: 'OpenAI', ru: 'Диалоги, генерация текста, разработка и работа с данными.', en: 'Chat, writing, software development and data analysis.' },
  { name: 'Gemini', featuredId: 'gemini-3.1-pro',
    official: { inputPerMillion: 2, outputPerMillion: 12, url: 'https://aistudio.google.com/docs/pricing#gemini-3.1-pro-preview' },
    maker: 'Google', ru: 'Работа с длинными текстами, поиск идей и анализ информации.', en: 'Long documents, research and brainstorming.' },
  { name: 'DeepSeek', maker: 'DeepSeek', ru: 'Логические задачи, математика и генерация кода.', en: 'Reasoning, mathematics and code generation.' },
  { name: 'Grok', maker: 'xAI', ru: 'Диалоговые помощники, рассуждения и работа с текстом.', en: 'Assistants, reasoning and writing.' },
  { name: 'Kimi', maker: 'Moonshot AI', ru: 'Обработка документов, анализ данных и программирование.', en: 'Documents, data analysis and programming.' },
  { name: 'GLM', maker: 'Z.ai', ru: 'Диалоги, разработка и автоматизация задач.', en: 'Chat, coding and automation.' },
  { name: 'MiniMax', maker: 'MiniMax', ru: 'Написание текстов и создание AI-агентов.', en: 'Writing and AI agents.' },
  { name: 'Images', maker: 'KsApi', ru: 'Создание изображений по описанию. Стоимость указана за одно изображение.', en: 'Generate images from prompts. Prices are per image.' },
] as const;

export const featured = families.filter(f => 'featuredId' in f);
export const familyUrl = (name: string) => '/models/' + name.toLowerCase();
export const familyOf = (item: ModelOption) => modelFamily(item.model, item.protocol);
export const isMedia = (item: ModelOption) => item.protocol === 'IMAGES' || item.protocol === 'VIDEOS';

export function modelName(id: string) {
  const name = id.split('/').pop() || id;
  return name.replace(/^(claude-[a-z]+-)(\d+)-(\d)(?=-|$)/i, '$1$2.$3')
    .split('-').map(part => families.find(f => f.name.toLowerCase() === part.toLowerCase())?.name
      ?? part.charAt(0).toUpperCase() + part.slice(1)).join(' ').replace(/^GPT (\d)/, 'GPT-$1');
}

const tasks = [
  [/^claude-(opus|fable)/, 'Сложные задачи и программирование', 'Complex tasks and coding'],
  [/^claude-sonnet/, 'Работа с текстами и кодом', 'Writing and coding'],
  [/^claude-haiku|flash|luna/, 'Быстрые ответы на повседневные запросы', 'Quick replies to everyday questions'],
  [/^gemini-.*-pro/, 'Анализ документов и длинного контекста', 'Documents and long-context analysis'],
  [/^gpt-.*-sol/, 'Диалоги, анализ данных и код', 'Chat, data analysis and coding'],
  [/^codex-/, 'Проверка кода', 'Code review'],
] as const;

export function modelTask(item: ModelOption, ru: boolean) {
  const match = tasks.find(([pattern]) => pattern.test(item.model));
  return match?.[ru ? 1 : 2];
}

export function matchesModel(item: ModelOption, query: string) {
  const family = familyOf(item);
  const text = [item.model, modelName(item.model), family, families.find(f => f.name === family)?.maker].join(' ').toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word));
}

export function savings(rate: ModelRate, official: typeof featured[number]['official']) {
  const ratio = Math.max(Number(rate.inputPerMillion) / official.inputPerMillion,
    Number(rate.outputPerMillion) / official.outputPerMillion);
  // A single badge must hold for both input and output, regardless of their mix.
  return Math.max(0, Math.floor(100 * (1 - ratio) + 1e-8));
}

export type CatalogItem = ModelRate | ModelOption;
export const available = (item: CatalogItem) => 'available' in item && item.available;
const featuredIds = new Set<string>(featured.map(f => f.featuredId));
const familyOrder = new Map<string, number>(families.map((f, index) => [f.name, index]));
const collator = new Intl.Collator('en', { numeric: true });

export function catalogGroups(product?: Pick<Product, 'models' | 'unpricedModels'>) {
  const groups = new Map<string, CatalogItem[]>();
  if (product) for (const item of [...product.models, ...product.unpricedModels]) {
    const name = familyOf(item);
    const group = groups.get(name);
    if (group) group.push(item);
    else groups.set(name, [item]);
  }
  return [...groups].sort(([a], [b]) => (familyOrder.get(a) ?? families.length) - (familyOrder.get(b) ?? families.length))
    .map(([name, items]) => ({ name, items: items.sort((a, b) =>
      Number(available(b)) - Number(available(a)) || Number(featuredIds.has(b.model)) - Number(featuredIds.has(a.model))
      || collator.compare(b.model, a.model)) }));
}

export function filterGroups(groups: ReturnType<typeof catalogGroups>, family: string, query: string) {
  const selected = family ? groups.filter(group => group.name === family) : groups;
  if (!query.trim()) return selected;
  return selected.map(group => ({ ...group, items: group.items.filter(item => matchesModel(item, query)) }))
    .filter(group => group.items.length > 0);
}

export function familyLabel(name: string, ru: boolean) {
  if (ru && name === 'Images') return 'Изображения';
  if (ru && name === 'Videos') return 'Видео';
  return name;
}

export function setupUrl(item: ModelOption) {
  const client = item.protocol === 'ANTHROPIC' ? 'claude' : item.protocol === 'OPENAI' ? 'codex' : 'curl';
  return '/setup?model=' + encodeURIComponent(item.protocol + '/' + item.model) + '#setup-' + client + '-1';
}

export function catalogPrice(locale: Locale, usdToRub: number) {
  return (value: string | number) => {
    const amount = Number(value) * (usdToRub || 1);
    return money(amount, locale, usdToRub ? 'RUB' : 'USD', usdToRub && amount >= 1 ? 2 : 8);
  };
}
