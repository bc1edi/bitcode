// Any app can open a link of the scheme bitcode, so what a link carries is only a request.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const routes = new URL('../src/app/', import.meta.url);

test('a link chooses what to open and never what a screen claims', () => {
  const found = {};
  for (const name of readdirSync(routes, { recursive: true }).filter((file) => file.endsWith('.tsx'))) {
    const source = readFileSync(new URL(name.split('/').map(encodeURIComponent).join('/'), routes), 'utf8');
    const parameters = [...source.matchAll(/const \{([^}]*)\} = use(?:Local|Global)SearchParams/g)].map(([, names]) => names.trim());
    if (/use(?:Local|Global)SearchParams/.test(source)) found[name] = parameters.join();
  }
  assert.deepEqual(found, { 'chat/[chatId].tsx': 'chatId', 'new.tsx': 'sat', 'wallet/asset/[id].tsx': 'id', 'wallet/movement/[id].tsx': 'id', 'wallet/servers.tsx': 'purpose' });
});
