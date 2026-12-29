// What the controller does with a repeated or wrong approval decision.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Approvals } from '../core/primitives.mjs';
import { sessionIn, setup, until } from './helpers.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('failed attempts leave the genuine decision open and a repeated one is refused', async () => {
  const { c, root, events, workers } = setup();
  try {
    const { s } = await sessionIn(c, root, 'manual');
    await c.invoke('chat.submit', { sessionId: s.sessionId, text: 'create a file' }, 'ui:1');
    await until(() => workers.length);
    const lease = workers[0].request('mutation.acquire', { tool: 'write_file', args: { path: 'a.txt', content: 'hi\n' }, baseVersion: null });
    const approvals = () => events.filter(([channel]) => channel === 'approval').map(([, request]) => request);
    await until(() => approvals().length);
    const { id: requestId, digest, sessionId } = approvals()[0];
    const resolve = change => c.invoke('approval.resolve', { requestId, digest, sessionId, decision: 'deny', ...change }, 'ui:1');
    await assert.rejects(resolve({ digest: 'f'.repeat(64), decision: 'approve' }), { code: 'APPROVAL_DIGEST_MISMATCH' });
    await assert.rejects(resolve({ sessionId: 'other', decision: 'approve' }), { code: 'APPROVAL_WRONG_SESSION' });
    await assert.rejects(resolve({ decision: 'maybe' }), { code: 'INVALID_PARAMS' });
    const [genuine, repeated] = await Promise.allSettled([resolve(), resolve({ decision: 'approve' })]);
    assert.equal(genuine.value, true);
    assert.equal(repeated.reason.code, 'APPROVAL_CONSUMED');
    assert.match((await lease).error, /POLICY_DENIED/, 'the first decision stands');
  } finally { c.shutdown(); }
});

test('an observer that throws does not leave the run without its decision', async () => {
  const approvals = new Approvals({ emit: (_, request) => { if (request.status !== 'pending') throw new Error('disk full'); } });
  const decision = approvals.request({ sessionId: 's', runId: 'r', subject: { shell: 'ls' } });
  const [{ id, digest }] = approvals.list();
  assert.throws(() => approvals.resolve({ id, digest, sessionId: 's', decision: 'approve' }), /disk full/);
  assert.equal(await Promise.race([decision, wait(200).then(() => 'still waiting')]), true);
});
