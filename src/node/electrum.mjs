import net from 'node:net';
import { nodeError } from './model.mjs';

const MAX_REPLY_CHARS = 8_000_000;

// The Electrum protocol is newline-delimited JSON-RPC: one request, one line back.
export function electrumRequest(instance, method, params = [], { timeout = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port: instance.ports.electrum });
    const chunks = []; let length = 0;
    const fail = (code, message) => { socket.destroy(); reject(nodeError(code, message)); };
    const notReady = () => fail('ELECTRS_NOT_READY', 'The local Electrum index (electrs) of this node did not answer.');
    socket.setEncoding('utf8');
    socket.setTimeout(timeout, notReady); socket.on('error', notReady); socket.on('end', notReady);
    socket.on('connect', () => socket.write(JSON.stringify({ id: 1, method, params }) + '\n'));
    socket.on('data', chunk => {
      chunks.push(chunk); length += chunk.length;
      if (length > MAX_REPLY_CHARS) return fail('ELECTRS_REPLY_TOO_LARGE', 'The answer of the local Electrum index is too large.');
      if (!chunk.includes('\n')) return;
      let reply; try { reply = JSON.parse(chunks.join('').split('\n')[0]); } catch { return notReady(); }
      if (reply.error) return fail('ELECTRS_ERROR', `Electrum ${method}: ${String(reply.error.message ?? reply.error).slice(0, 200)}`);
      socket.destroy(); resolve(reply.result);
    });
  });
}
