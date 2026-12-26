export interface ModelPool {
  id: string;
  name: string;
  protocol: string;
  baseUrl: string;
}

export interface ModelSelection {
  poolId: string;
  allowedModels: string[] | null;
}

interface Rate {
  poolId: string;
  model: string;
  active: boolean;
  inputPerMillion: string;
  outputPerMillion: string;
  cachedInputPerMillion: string;
  perRequest: string;
  perSecond: string;
}

// Family names are only for display and search. Always send the exact model ID.
export function modelFamily(model: string, protocol: string) {
  if (protocol === 'IMAGES') return 'Images';
  if (protocol === 'VIDEOS') return 'Videos';
  const id = model.split('/').pop()?.toLowerCase() ?? '';
  if (/^(gpt|chatgpt|codex|o\d)([._-]|$)/.test(id)) return 'GPT';
  if (id.startsWith('claude')) return 'Claude';
  if (id.startsWith('gemini')) return 'Gemini';
  if (id.startsWith('grok')) return 'Grok';
  if (id.startsWith('deepseek')) return 'DeepSeek';
  if (id.startsWith('kimi')) return 'Kimi';
  if (id.startsWith('glm')) return 'GLM';
  if (id.startsWith('minimax')) return 'MiniMax';
  if (id.startsWith('qwen')) return 'Qwen';
  if (id.startsWith('llama')) return 'Llama';
  if (id.startsWith('mistral')) return 'Mistral';
  if (protocol === 'GEMINI') return 'Gemini';
  if (protocol === 'ANTHROPIC') return 'Claude';
  return 'API';
}

const aliases: Record<string, string> = {
  GPT: 'openai chatgpt codex гпт кодекс', Claude: 'anthropic клод клауд', Gemini: 'google джемини',
  Grok: 'xai грок', DeepSeek: 'дипсик', Kimi: 'moonshot кими', GLM: 'zhipu zai', MiniMax: 'минимакс', Images: 'изображения картинки', Videos: 'видео',
};

export function modelChoices(pools: ModelPool[], rates: Rate[], poolId: string) {
  const byId = new Map(pools.map(pool => [pool.id, pool]));
  return rates.flatMap(rate => {
    const pool = byId.get(rate.poolId);
    if (!pool || (poolId && pool.id !== poolId) || !rate.active ||
      ![rate.inputPerMillion, rate.cachedInputPerMillion, rate.outputPerMillion, rate.perRequest, rate.perSecond]
        .some(value => Number(value) > 0)) return [];
    const family = modelFamily(rate.model, pool.protocol);
    return [{ pool, model: rate.model, family,
      search: [family, aliases[family], rate.model, pool.name].join(' ').toLowerCase() }];
  });
}

export function filterChoices(choices: ReturnType<typeof modelChoices>, query: string, family: string) {
  const words = query.toLowerCase().trim().split(/\s+/);
  return choices.filter(choice => (!family || choice.family === family) && words.every(word => choice.search.includes(word)));
}
