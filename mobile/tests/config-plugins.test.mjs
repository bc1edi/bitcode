import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** The manifest that prebuild writes, computed without writing it. An `android` folder already there is its starting point. */
function generatedManifest() {
  const cli = path.join(root, 'node_modules/expo/bin/cli');
  const output = execFileSync(process.execPath, [cli, 'config', '--type', 'introspect', '--json'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1' },
  });
  return JSON.parse(output)._internal.modResults.android.manifest.manifest;
}

test('a new text size or density recreates the activity', () => {
  const activity = generatedManifest().application[0].activity.find(({ $ }) => $['android:name'] === '.MainActivity');
  const handled = activity.$['android:configChanges'].split('|');
  assert.deepEqual(handled.filter((change) => ['fontScale', 'density'].includes(change)), []);
});
