import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** The manifest that prebuild writes, computed without writing it. */
function generatedManifest() {
  const cli = path.join(root, 'node_modules/expo/bin/cli');
  const output = execFileSync(process.execPath, [cli, 'config', '--type', 'introspect', '--json'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1' },
  });
  return JSON.parse(output)._internal.modResults.android.manifest.manifest;
}

test('a new text size keeps the activity, a new density recreates it', () => {
  const activity = generatedManifest().application[0].activity.find(({ $ }) => $['android:name'] === '.MainActivity');
  const handled = activity.$['android:configChanges'].split('|');
  for (const change of ['fontScale', 'orientation', 'screenSize', 'uiMode']) {
    assert.ok(handled.includes(change), `${change} is missing from ${handled.join('|')}`);
  }
  // React Native would keep the old layout when the size and the density change together.
  assert.ok(!handled.includes('density'), handled.join('|'));
});
