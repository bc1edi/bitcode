// A stand-in for a model provider: an OpenAI compatible Chat Completions server on loopback whose answers
// depend on a keyword in the last message of the user, so that the end to end run needs no model and no network.
import { createServer } from 'node:http';

export const ANSWER_END = 'Fine della risposta di prova.';
export const APPROVED_END = 'Comando eseguito dopo la conferma.';
export const APPROVAL_COMMAND = 'touch approvato.txt';

const PIECE_MS = 700;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** What the last message of the user asks for. */
function plan(messages) {
  const last = messages.findLastIndex(message => message.role === 'user');
  const text = JSON.stringify(messages[last]?.content ?? '');
  const answered = messages.slice(last + 1).some(message => message.role === 'tool');
  if (text.includes('APPROVA')) {
    if (answered) return { pieces: [APPROVED_END] };
    return { tool: { name: 'bash', arguments: JSON.stringify({ command: APPROVAL_COMMAND }) } };
  }
  // Long enough to be stopped from the phone.
  if (text.includes('LENTO')) return { pieces: Array.from({ length: 300 }, (_, i) => `Riga lenta ${i + 1}.\n\n`) };
  return { pieces: ['Primo pezzo della risposta.\n\n', ...Array.from({ length: 8 }, (_, i) => `Pezzo numero ${i + 2}.\n\n`), ANSWER_END] };
}

export async function startModel({ pieceMs = PIECE_MS } = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const { messages } = JSON.parse(body);
    requests.push(messages);
    const { pieces = [], tool } = plan(messages);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    if (tool) send({ tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: tool }] });
    for (const piece of pieces) {
      if (res.destroyed) return;
      send({ content: piece });
      await sleep(pieceMs);
    }
    send({}, tool ? 'tool_calls' : 'stop');
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    baseURL: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    close: () => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); },
  };
}
