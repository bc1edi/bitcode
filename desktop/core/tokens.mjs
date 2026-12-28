// Verifying a token: only a person at the Desktop window can do it. The reading rules are in src/rgb/tokens.mjs.
import { contractId, isRecognised, readComparisons, verificationOf } from '../../src/rgb/tokens.mjs';
import { atomicJSON, fail } from './primitives.mjs';

/** The comparisons a person made, saved by full contract ID. */
export function createTokenVerifications({ file, now = Date.now }) {
  const read = () => readComparisons(file);
  const save = compared => atomicJSON(file, { version: 1, tokens: [...compared].map(([assetId, at]) => ({ assetId, method: 'compared', at })) });
  function assertHuman(origin) { if (!/^ui:\d+$/.test(origin || '')) throw fail('FORBIDDEN_ORIGIN'); }
  function assertToken(assetId) { if (!contractId(assetId)) throw fail('INVALID_PARAMS', 'Unknown token'); }

  function verify({ assetId, publishedId }, origin) {
    assertHuman(origin); assertToken(assetId);
    const published = contractId(publishedId);
    if (!published) return { result: 'incomplete', verification: null };
    if (published !== contractId(assetId)) return { result: 'different', verification: null };
    if (isRecognised(assetId)) return { result: 'same', verification: verificationOf(assetId) };
    const compared = read().set(assetId, now());
    save(compared);
    return { result: 'same', verification: verificationOf(assetId, { compared }) };
  }
  function forget({ assetId }, origin) {
    assertHuman(origin); assertToken(assetId);
    const compared = read();
    if (compared.delete(assetId)) save(compared);
    return { verification: null };
  }
  return { read, methods: { 'wallet.verifyToken': verify, 'wallet.unverifyToken': forget } };
}
