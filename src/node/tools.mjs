import { createNodeService } from './service.mjs';
import { nodeError } from './model.mjs';
import { readMethodNames } from './read-rpc.mjs';
import { MAX_TRANSACTIONS } from './address.mjs';
export const nodeToolSchemas = [
  { name: 'node_discover', mutating: false, description: 'Find same-user Bitcoin processes and default data directories. Candidates are not proof of RPC readiness; credentials and raw process arguments are excluded.', parameters: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'node_status', mutating: false, description: 'Read local Bitcoin node instances, readiness and verification evidence. Never returns RPC cookies or database passwords.', parameters: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: false } },
  { name: 'node_plan', mutating: false, description: 'Inspect resources and preview a node installation. Does not install or modify services.', parameters: { type: 'object', properties: { id: { type: 'string' }, network: { type: 'string', enum: ['mainnet', 'signet', 'testnet4', 'mutinynet', 'testnet'] }, datadir: { type: 'string' }, profile: { type: 'string', enum: ['full', 'pruned'] }, rpcPort: { type: 'integer', minimum: 1024, maximum: 65535 }, p2pPort: { type: 'integer', minimum: 1024, maximum: 65535 }, explorer: { type: 'boolean' } }, additionalProperties: false } },
  { name: 'node_rpc', mutating: false, description: 'Read the chain from a local Bitcoin node, read-only: blocks, headers, transactions (outputs with addresses and values) and whether an output is still unspent (gettxout). Compact answers. Leave id empty to use the mainnet node; when set it is an instance id from node_status or a network name, never a path. Needs txindex for getrawtransaction. gettxout returns null when the output is already spent. Never returns credentials and cannot change anything.', parameters: { type: 'object', properties: { id: { type: 'string' }, method: { type: 'string', enum: readMethodNames }, params: { type: 'array', items: {} } }, required: ['method'], additionalProperties: false } },
  { name: 'node_address', mutating: false, description: `Look up any Bitcoin address on the local nodes, read-only: balance, number of transactions and its latest transactions with date, amount received or sent, fee, inputs and outputs. The address decides which node is used (bc1, 1 and 3 are mainnet), so leave id empty unless asked for it. limit is how many transactions to return in full, newest first, 1 by default; olderTransactions lists the next ones in brief, up to ${MAX_TRANSACTIONS} in all. Received transactions carry receivedFrom, sent ones sentTo.`, parameters: { type: 'object', properties: { address: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: MAX_TRANSACTIONS }, id: { type: 'string' } }, required: ['address'], additionalProperties: false } },
  { name: 'node_action', mutating: true, serial: true, retryable: false, description: 'Request an approved node operation. Never self-approve. Dependencies need separate administrative authentication. Data is preserved.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['install', 'connect', 'adopt', 'start', 'stop', 'restart', 'update', 'uninstall'] }, id: { type: 'string' }, network: { type: 'string', enum: ['mainnet', 'signet', 'testnet4', 'mutinynet', 'testnet'] }, datadir: { type: 'string' }, profile: { type: 'string', enum: ['full', 'pruned'] }, rpcPort: { type: 'integer', minimum: 1024, maximum: 65535 }, p2pPort: { type: 'integer', minimum: 1024, maximum: 65535 }, explorer: { type: 'boolean' } }, required: ['action', 'id'], additionalProperties: false } },
];
export async function nodeToolCall(service, name, args, { approved = false } = {}) {
  if (name === 'node_discover') return service.discover();
  if (name === 'node_status') return args.id ? service.status(args.id) : service.list();
  if (name === 'node_plan') return service.plan(args);
  if (name === 'node_rpc') return service.read(args);
  if (name === 'node_address') return service.address(args);
  if (name !== 'node_action' || !approved) throw nodeError('NODE_APPROVAL_REQUIRED');
  const { action, ...input } = args;
  if (action === 'install') return service.install(input, { confirmed: true });
  if (action === 'connect' || action === 'adopt') return service.connect(input, { confirmed: true, adopt: action === 'adopt' });
  if (action === 'update') return service.update(input.id, { confirmed: true });
  return service.control(input.id, action, { confirmed: true });
}
export function nodeTools(service = createNodeService()) {
  return nodeToolSchemas.map(schema => ({ ...schema, run: (args, execution = {}) => { if (schema.mutating && typeof execution.approve !== 'function') throw nodeError('NODE_APPROVAL_REQUIRED'); return nodeToolCall(service, schema.name, args, { approved: schema.mutating === true }); } }));
}
