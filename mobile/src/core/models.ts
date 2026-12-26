import type { ChatOptions, Model, ModelList } from './types.ts';

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: 'Anthropic',
  groq: 'Groq',
  kimi: 'Kimi',
  'kimi-code': 'Kimi Code',
  llamacpp: 'llama.cpp',
  lmstudio: 'LM Studio',
  ollama: 'Ollama',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  qvac: 'QVAC',
  vllm: 'vLLM',
};

export const modelName = (id: string) => id.slice(id.indexOf('/') + 1);

export function providerName(id: string): string {
  const provider = id.slice(0, id.indexOf('/'));
  return Object.hasOwn(PROVIDER_NAMES, provider) ? (PROVIDER_NAMES[provider] as string) : provider;
}

/** The model that answers, whether chosen or left to the computer. Null when it is not known or cannot be used. */
export function usedModel(list: ModelList | null, { sat, model }: ChatOptions): Pick<Model, 'id'> & { place: Model['place'] | null } | null {
  if (model !== null) return { id: model, place: list?.models.find(({ id }) => id === model)?.place ?? null };
  if (!list) return null;
  return sat ? list.satDefaults[sat] : list.default;
}

/** The models whose name or provider contains every word of the query. */
export function searchModels(models: Model[], query: string): Model[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter(({ id }) => {
    const text = `${id} ${providerName(id)}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
