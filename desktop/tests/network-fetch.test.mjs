import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApprovalsArea } from '../core/controller/approvals.mjs';

function fixture(t, pull) {
  const destinations = [{ scheme: 'https', host: 'example.test', port: 443 }];
  const policies = new Map([['project', { network: { destinations } }]]);
  const { networkFetch } = createApprovalsArea({ dir: '.', policies });
  const run = { projectId: 'project', aborter: new AbortController() };
  const state = { run, cancelled: false };
  const body = new ReadableStream({ pull, cancel() { state.cancelled = true; } }, { highWaterMark: 0 });
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => {
    state.signal = signal;
    return { status: 200, body };
  });
  state.result = networkFetch(run, { url: 'https://example.test/' });
  return state;
}

test('networkFetch stops endless downloads on the first byte over 256 KiB', async t => {
  let reads = 0;
  const state = fixture(t, controller => {
    reads++;
    controller.enqueue(new Uint8Array(reads === 1 ? 256 * 1024 : 1));
  });
  await assert.rejects(state.result, { code: 'RESPONSE_TOO_LARGE' });
  assert.equal(reads, 2);
  assert.ok(state.signal.aborted && state.cancelled);
});

test('networkFetch accepts exactly 256 KiB and decodes split UTF-8', async t => {
  const bytes = new TextEncoder().encode('é'.repeat(128 * 1024));
  const state = fixture(t, controller => {
    controller.enqueue(bytes.subarray(0, 1));
    controller.enqueue(bytes.subarray(1));
    controller.close();
  });
  assert.equal(await state.result, `HTTP 200\n${'é'.repeat(128 * 1024)}`);
});

for (const timeout of [true, false]) {
  test(`networkFetch cancels stalled reads on ${timeout ? 'deadline' : 'run cancellation'}`, async t => {
    const original = AbortSignal.timeout;
    t.mock.method(AbortSignal, 'timeout', ms => {
      assert.equal(ms, 15_000);
      return original(timeout ? 30 : ms);
    });
    const state = fixture(t, () => {});
    const watchdog = setTimeout(() => state.run.aborter.abort(new Error('deadline missed')), 1000);
    t.after(() => clearTimeout(watchdog));
    if (!timeout) setImmediate(() => state.run.aborter.abort());
    await assert.rejects(state.result, { name: timeout ? 'TimeoutError' : 'AbortError' });
    assert.ok(state.signal.aborted && state.cancelled);
  });
}
