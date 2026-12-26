// Invented projects and chats of the fake Desktop. Nothing here comes from a real computer.
const HOUR = 3_600_000;

const MARKDOWN_ANSWER = `## Cosa ho cambiato

Il modulo di contatto ora **controlla l'indirizzo email** prima di inviare.

1. Nuova funzione \`isEmail\` in \`src/form.js\`
2. Messaggio di errore accanto al campo
3. Due test in più

\`\`\`js
export function isEmail(value) {
  return /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(value.trim());
}
\`\`\`

| Test | Esito |
| --- | --- |
| indirizzo valido | passa |
| indirizzo senza dominio | passa |

> La grafica della pagina non è cambiata.

Dettagli in [MDN](https://developer.mozilla.org/docs/Web/HTML/Element/input/email).`;

export const STREAMED_ANSWER = `Ho letto i file del progetto.

- La pagina principale è \`index.html\`
- Gli stili stanno in \`styles.css\`
- Non ci sono test per il carrello

Se vuoi, **aggiungo i test del carrello** e li eseguo: è un intervento piccolo, di circa venti righe.`;

export const MODELS = [
  { id: 'ollama/qwen3-coder:30b', place: 'computer' },
  { id: 'ollama/gpt-oss:20b', place: 'computer' },
  { id: 'anthropic/claude-sonnet-4-6', place: 'cloud' },
];

export const PROJECTS = [
  { key: 'site', name: 'sito-vetrina' },
  { key: 'shop', name: 'gestionale-magazzino' },
  { key: 'notes', name: 'appunti' },
];

const user = content => ({ role: 'user', content });
const assistant = content => ({ role: 'assistant', content });

export const CHATS = [
  {
    chatId: 'chat-contact-form', project: 'site', name: "Controlla l'email nel modulo di contatto", mode: 'assisted', sat: 'script', age: HOUR / 6,
    messages: [user('Nel modulo di contatto accetta solo indirizzi email veri, con un test.'), assistant(MARKDOWN_ANSWER)],
    lastOutcome: 'success',
  },
  {
    chatId: 'chat-nightly-report', project: 'shop', name: 'Riepilogo notturno delle scorte', mode: 'unattended', age: 7 * HOUR,
    messages: [user('Ogni notte scrivi il riepilogo delle scorte sotto soglia.'), assistant('Riepilogo scritto: **3 articoli** sotto soglia (viti M4, nastro, etichette).')],
    lastOutcome: 'success',
  },
  {
    chatId: 'chat-update-deps', project: 'shop', name: 'Aggiorna le dipendenze del gestionale', mode: 'manual', sat: 'hash', age: 2 * HOUR,
    messages: [user('Aggiorna le dipendenze e dimmi se i test passano.')],
    pending: 'command',
  },
  {
    chatId: 'chat-shopping-list', project: 'notes', name: 'Appunti per la riunione di lunedì', mode: 'manual', age: 26 * HOUR,
    messages: [user('Riassumi i miei appunti in cinque punti.'), assistant('1. Scadenze\n2. Preventivo\n3. Fornitori\n4. Sito\n5. Ferie')],
    lastOutcome: 'cancelled',
  },
];
