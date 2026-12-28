import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandArgv, matchesPolicy } from '../core/controller/constants.mjs';

test('a project rule never covers a second line of the command', () => {
  const policy = { commands: [{ argvPrefix: ['npm', 'run'] }] };
  assert.equal(matchesPolicy(policy, commandArgv('npm run test')), true);
  assert.equal(matchesPolicy(policy, commandArgv('npm run test\nrm x')), false);
});
