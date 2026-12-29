import type { Chat, Message, Model, ModelList, Project } from '../../core/types';

export const NOW = Date.now();
const MINUTE = 60_000;
const DAY = 86_400_000;

export const projects: Project[] = [
  { projectId: 'p1', name: 'bottega-online' },
  { projectId: 'p2', name: 'fattura-parser' },
  { projectId: 'p3', name: 'una-cartella-con-un-nome-davvero-molto-lungo-che-non-sta-su-una-riga' },
];

const local: Model = { id: 'ollama/qwen3-coder:30b', place: 'computer' };

export const models: ModelList = {
  default: local,
  satDefaults: { node: local, script: local, hash: local, merkle: local },
  models: [
    local,
    { id: 'ollama/gpt-oss:20b', place: 'computer' },
    { id: 'lmstudio/gemma3:12b', place: 'computer' },
    { id: 'anthropic/claude-sonnet-5-6', place: 'cloud' },
    { id: 'anthropic/claude-haiku-5-5', place: 'cloud' },
  ],
  truncated: false,
};

/** As with a key of OpenRouter, which offers hundreds of models. */
export const manyModels: ModelList = {
  ...models,
  models: [...models.models, ...Array.from({ length: 300 }, (_, index): Model => ({ id: `openrouter/vendor-${index % 20}/model-${index}-with-a-rather-long-name`, place: 'cloud' }))],
};

const base: Chat = { chatId: 'c1', projectId: 'p1', name: '', mode: 'manual', state: 'idle', runId: null, pending: [], canSend: true, updatedAt: NOW, lastRun: null, sat: null, shared: false, model: null };

export const chats: Chat[] = [
  { ...base, chatId: 'c1', name: 'Correggi il totale del carrello', mode: 'assisted', state: 'running', runId: 'r1', sat: 'script', updatedAt: NOW - MINUTE },
  { ...base, chatId: 'c2', projectId: 'p2', name: 'Aggiungi i test per le note di credito', state: 'awaiting_approval', runId: 'r2', sat: 'hash', pending: [{ kind: 'command', count: 2 }, { kind: 'patch', count: 1 }], updatedAt: NOW - 12 * MINUTE },
  { ...base, chatId: 'c3', projectId: 'p3', name: 'Spiegami come funziona il caricamento delle immagini e perché ogni tanto la pagina prodotto resta vuota', updatedAt: NOW - 95 * MINUTE },
  { ...base, chatId: 'c4', name: 'Aggiorna le dipendenze', sat: 'node', lastRun: { runId: 'r0', outcome: 'error', endedAt: NOW - DAY }, updatedAt: NOW - DAY },
  { ...base, chatId: 'c5', name: 'Pulizia notturna dei log', mode: 'unattended', canSend: false, updatedAt: NOW - 3 * DAY },
  { ...base, chatId: 'c6', projectId: 'p2', name: 'Leggi il PDF con pdfkit', updatedAt: NOW - 40 * DAY },
  ...Array.from({ length: 12 }, (_, index): Chat => ({ ...base, chatId: `x${index}`, name: `Bozza ${index + 1}`, updatedAt: NOW - (41 + index) * DAY })),
];

const FENCE = '```';

export const ANSWER = `Il totale sbaglia perché lo sconto viene applicato **dopo** l'IVA. Ho spostato il calcolo in \`cart/total.ts\`.

## Cosa cambia

1. Lo sconto si applica al prezzo netto.
2. L'IVA si calcola sul prezzo già scontato.
   - Vale anche per i prodotti con aliquota ridotta.
3. Gli arrotondamenti si fanno una volta sola, alla fine.

${FENCE}ts
export function total(items: Item[], discount: number) {
  const net = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const discounted = net * (1 - discount); // prima dell'IVA, così il totale corrisponde a quello della ricevuta
  return Math.round(discounted * (1 + VAT) * 100) / 100;
}
${FENCE}

| Carrello | Prima | Adesso |
| --- | --- | --- |
| 2 articoli, sconto 10% | 109,80 | 109,80 |
| 3 articoli con aliquota ridotta | 58,24 | 57,90 |

> I totali già salvati negli ordini non cambiano.

I test passano. La regola è descritta nella [guida dell'Agenzia](https://example.com/iva/sconti?anno=2026).`;

const LONG_CODE = Array.from({ length: 120 }, (_, index) => `  "voce_${index}": ${index * 7},`).join('\n');
export const LONG_ANSWER = Array.from({ length: 12 }, (_, index) => `## Parte ${index + 1}\n\n${ANSWER}`).join('\n\n') + `\n\n${FENCE}json\n{\n${LONG_CODE}\n}\n${FENCE}`;

export const messages: Message[] = [
  { role: 'user', text: 'Il totale del carrello è sbagliato quando c’è uno sconto. Puoi controllare?', truncated: false },
  { role: 'assistant', text: ANSWER, truncated: false },
  { role: 'user', text: 'Perfetto. Aggiungi un test per l’aliquota ridotta.', truncated: false },
];

export const chat: Chat = { ...chats[0]!, state: 'idle', runId: null };
