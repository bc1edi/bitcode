#!/usr/bin/env node
// Checks a release APK of the Android app before it is handed to anyone, then writes SHA256SUMS.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { androidVersionCode } from '../version.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const BUILD_TOOLS_VERSION = '36.0.0';
const MIN_SDK = 24;
const TARGET_SDK = 36;
const PACKAGE = 'io.github.bc1edi.bitcode';

// Exact lists: a library that adds or drops an entry must be looked at before the next release.
export const PERMISSIONS = [
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CAMERA',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING',
  'android.permission.HIDE_OVERLAY_WINDOWS',
  'android.permission.INTERNET',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.USE_BIOMETRIC',
  'android.permission.USE_FINGERPRINT',
  `${PACKAGE}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`,
];
// "kind name", followed by the permission that guards it, when there is one.
export const EXPORTED_COMPONENTS = [
  `activity ${PACKAGE}.MainActivity`,
  'receiver androidx.profileinstaller.ProfileInstallReceiver android.permission.DUMP',
];

// Addresses of test setups and the invented data of the gallery and of the fake Desktop.
const TEST_MARKERS = [
  '10.0.2.2', '10.0.3.2',
  'bitcode://preview', 'bottega-online', 'fattura-parser', 'Pulizia notturna dei log', 'sito-vetrina', 'gestionale-magazzino',
];
const PRIVATE_ADDRESS = /(?<![\d.])(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?![\d.])/g;
const SECRETS = [
  ['private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\s+[A-Za-z0-9+/]{40}/],
  ['nostr secret key', /nsec1[02-9ac-hj-np-z]{58}/],
  ['extended private key', /[xt]prv[1-9A-HJ-NP-Za-km-z]{100}/],
  ['API key', /(?<![A-Za-z0-9])(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}|ghp_[A-Za-z0-9]{36}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})/],
];
const KEY_FILE = /\.(?:jks|keystore|p12|pfx|pem|key)$/i;

/** Entries of a zip archive, read from its central directory. */
export function readZip(buffer) {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip archive');
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const entries = [];
  for (let index = 0; index < count; index++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('damaged zip archive');
    const method = buffer.readUInt16LE(offset + 10);
    const size = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + size);
    entries.push({ name, size, data: () => (method === 0 ? raw : inflateRawSync(raw)) });
    offset += 46 + nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  return entries;
}

/** Tree of the output of `aapt2 dump xmltree`. */
export function parseXmlTree(text) {
  const root = { name: '', attributes: {}, children: [] };
  const stack = [{ depth: -1, node: root }];
  for (const line of text.split('\n')) {
    const element = line.match(/^(\s*)E: (\S+)/);
    if (element) {
      const depth = element[1].length;
      while (stack.at(-1).depth >= depth) stack.pop();
      const node = { name: element[2], attributes: {}, children: [] };
      stack.at(-1).node.children.push(node);
      stack.push({ depth, node });
      continue;
    }
    const attribute = line.match(/^\s*A: (?:\S*:)?([A-Za-z]+)(?:\(0x[0-9a-f]+\))?=(.*)$/);
    if (attribute) stack.at(-1).node.attributes[attribute[1]] = attribute[2].startsWith('"') ? attribute[2].slice(1, attribute[2].indexOf('"', 1)) : attribute[2];
  }
  return root;
}

function compareLists(label, actual, expected) {
  const added = actual.filter(item => !expected.includes(item)).map(item => `unexpected ${label}: ${item}`);
  const missing = expected.filter(item => !actual.includes(item)).map(item => `missing ${label}: ${item}`);
  return [...added, ...missing];
}

const COMPONENTS = ['activity', 'activity-alias', 'service', 'receiver', 'provider'];

/** Usage reporting to Google, which ML Kit brings along and the app leaves out. */
function reportingEntries(node) {
  const { name = '' } = node.attributes;
  const reports = /datatransport/i.test(name) || (COMPONENTS.includes(node.name) && /firebase/i.test(name));
  return [...(reports ? [`usage reporting in the manifest: ${node.name} ${name}`] : []), ...node.children.flatMap(reportingEntries)];
}

export function checkManifest(xmlTree, version) {
  const manifest = parseXmlTree(xmlTree).children.find(node => node.name === 'manifest');
  if (!manifest) return ['the manifest cannot be read'];
  const problems = [];
  const expect = (label, actual, expected) => {
    if (String(actual) !== String(expected)) problems.push(`${label}: ${actual} (expected ${expected})`);
  };
  const child = name => manifest.children.find(node => node.name === name);
  const sdk = child('uses-sdk')?.attributes ?? {};
  const application = child('application');
  expect('package', manifest.attributes.package, PACKAGE);
  expect('versionName', manifest.attributes.versionName, version.split('-')[0]);
  expect('versionCode', manifest.attributes.versionCode, androidVersionCode(version));
  expect('minSdkVersion', sdk.minSdkVersion, MIN_SDK);
  expect('targetSdkVersion', sdk.targetSdkVersion, TARGET_SDK);
  const permissions = manifest.children.filter(node => node.name.startsWith('uses-permission')).map(node => node.attributes.name);
  problems.push(...compareLists('permission', permissions, PERMISSIONS));
  problems.push(...reportingEntries(manifest));
  if (!application) return [...problems, 'no application element'];

  const { allowBackup, usesCleartextTraffic, networkSecurityConfig, debuggable = 'false', testOnly = 'false' } = application.attributes;
  expect('allowBackup', allowBackup, 'false');
  expect('usesCleartextTraffic', usesCleartextTraffic, 'false');
  // A network security configuration can allow cleartext on its own.
  if (networkSecurityConfig !== undefined) problems.push('networkSecurityConfig is set');
  expect('debuggable', debuggable, 'false');
  expect('testOnly', testOnly, 'false');

  const exported = application.children
    .filter(node => COMPONENTS.includes(node.name))
    // Without the attribute, a component with an intent filter is reachable on older Android versions.
    .filter(node => (node.attributes.exported ?? String(node.children.some(item => item.name === 'intent-filter'))) !== 'false')
    .map(node => [node.name, node.attributes.name, node.attributes.permission].filter(Boolean).join(' '));
  problems.push(...compareLists('exported component', exported, EXPORTED_COMPONENTS));
  return problems;
}

// The files written from our sources and settings. Libraries carry private addresses in their own code.
const isOurs = name => name.startsWith('assets/') || name === 'resources.arsc' || name === 'AndroidManifest.xml';
// Android resources and the binary manifest may keep their strings in UTF-16, at either alignment.
const decodings = data => [data.toString('latin1'), data.toString('utf16le'), data.subarray(1).toString('utf16le')];

/** Test addresses, gallery, keys and paths of this computer inside the files of the APK. */
export function checkContent(entries, localPaths) {
  const problems = [];
  if (!entries.some(entry => entry.name === 'assets/index.android.bundle')) problems.push('no JavaScript bundle');
  for (const entry of entries) {
    if (KEY_FILE.test(entry.name)) problems.push(`key file in the APK: ${entry.name}`);
    const data = entry.data();
    const text = data.toString('latin1');
    for (const local of localPaths) if (text.includes(Buffer.from(local).toString('latin1'))) problems.push(`path of this computer in ${entry.name}: ${local}`);
    for (const [label, pattern] of SECRETS) if (pattern.test(text)) problems.push(`${label} in ${entry.name}`);
    if (!isOurs(entry.name)) continue;
    for (const marker of TEST_MARKERS) {
      if (data.includes(marker) || data.includes(Buffer.from(marker, 'utf16le'))) problems.push(`test data in ${entry.name}: ${marker}`);
    }
    const addresses = new Set(decodings(data).flatMap(decoded => decoded.match(PRIVATE_ADDRESS) ?? []));
    for (const address of addresses) if (!TEST_MARKERS.includes(address)) problems.push(`private address in ${entry.name}: ${address}`);
  }
  return problems;
}

export function checkAbis(entries, abis) {
  const found = [...new Set(entries.filter(entry => entry.name.startsWith('lib/')).map(entry => entry.name.split('/')[1]))];
  return compareLists('architecture', found, abis);
}

export const normalizeDigest = digest => String(digest).replaceAll(':', '').trim().toLowerCase();

/**
 * `verified` and `output` come from `apksigner verify --print-certs`; `hasSignature` tells whether the
 * file carries signature data at all, so that a damaged signature does not pass for an unsigned APK.
 */
export function checkSignature({ verified, output, hasSignature }, { unsigned = false, allowDebug = false, certificate } = {}) {
  if (unsigned) return verified || hasSignature ? ['the APK is signed, it must not be'] : [];
  if (!verified) return ['the APK has no valid signature'];
  const problems = [];
  const digests = [...output.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/g)].map(match => match[1]);
  if (!allowDebug && /CN=Android Debug\b/.test(output)) problems.push('signed with the debug key');
  if (!digests.length) problems.push('the certificate of the signer cannot be read');
  if (certificate !== undefined && !(digests.length === 1 && digests[0] === normalizeDigest(certificate))) {
    problems.push(`certificate SHA-256: ${digests.join(', ') || 'none'} (expected ${normalizeDigest(certificate)})`);
  }
  return problems;
}

export const hasSignatureData = (buffer, entries) =>
  buffer.includes('APK Sig Block 42') || entries.some(entry => /^META-INF\/.*\.(?:RSA|DSA|EC|SF)$/.test(entry.name));

/** Compressed bytes by category, the largest first. */
export function sizeReport(entries) {
  const sizes = new Map();
  for (const { name, size } of entries) {
    const group = name.startsWith('lib/') ? `native ${path.basename(name)}`
      : /^classes\d*\.dex$/.test(name) ? 'Java and Kotlin code (dex)'
      : name === 'assets/index.android.bundle' ? 'JavaScript bundle'
      : name.startsWith('res/') || name === 'resources.arsc' ? 'Android resources'
      : name.startsWith('assets/') ? 'assets'
      : 'other';
    sizes.set(group, (sizes.get(group) ?? 0) + size);
  }
  return [...sizes].sort((a, b) => b[1] - a[1]);
}

export function buildTool(name) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(homedir(), 'Android', 'Sdk');
  const installed = path.join(sdk, 'build-tools', BUILD_TOOLS_VERSION, name);
  if (existsSync(installed)) return installed;
  const versions = existsSync(path.join(sdk, 'build-tools')) ? readdirSync(path.join(sdk, 'build-tools')).join(', ') : 'none';
  throw new Error(`${name} of build-tools ${BUILD_TOOLS_VERSION} not found under ${sdk} (installed: ${versions}). Set ANDROID_HOME.`);
}

export const appVersion = () => JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

/** Paths that must not end up in a published file. */
export function localPaths() {
  const paths = [homedir(), ROOT.replace(/\/$/, ''), process.env.GRADLE_USER_HOME].filter(Boolean);
  return [...new Set(paths.flatMap(item => (existsSync(item) ? [item, realpathSync(item)] : [item])))];
}

export function checkApk(apk, { abis, ...signature } = {}) {
  const buffer = readFileSync(apk);
  const entries = readZip(buffer);
  const manifest = execFileSync(buildTool('aapt2'), ['dump', 'xmltree', '--file', 'AndroidManifest.xml', apk], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const signer = spawnSync(buildTool('apksigner'), ['verify', '--print-certs', apk], { encoding: 'utf8' });
  if (signer.error) throw signer.error;
  const result = { verified: signer.status === 0, output: `${signer.stdout}${signer.stderr}`, hasSignature: hasSignatureData(buffer, entries) };
  const problems = [
    ...checkManifest(manifest, appVersion()),
    ...checkContent(entries, localPaths()),
    ...(abis ? checkAbis(entries, abis) : []),
    ...checkSignature(result, signature),
  ];
  return {
    problems,
    size: buffer.length,
    sizes: sizeReport(entries),
    sha256: createHash('sha256').update(buffer).digest('hex'),
    certificate: result.verified ? result.output.match(/certificate SHA-256 digest: ([0-9a-f]{64})/)?.[1] : undefined,
  };
}

const megabytes = bytes => `${(bytes / 1e6).toFixed(1)} MB`;

/** Prints the result. SHA256SUMS is written only for a signed APK that passed every check. */
export function report(apk, result, { unsigned = false } = {}) {
  console.log(`\n${apk}\nsize: ${megabytes(result.size)} (${result.size} bytes)`);
  for (const [group, size] of result.sizes.slice(0, 12)) console.log(`  ${megabytes(size).padStart(8)}  ${group}`);
  if (result.certificate) console.log(`certificate SHA-256: ${result.certificate}`);
  console.log(`SHA-256: ${result.sha256}`);
  if (result.problems.length) {
    console.error(`\n${result.problems.length} check(s) failed:\n  ${result.problems.join('\n  ')}`);
    return false;
  }
  console.log('all checks passed');
  if (!unsigned) {
    const sums = path.join(path.dirname(apk), 'SHA256SUMS');
    writeFileSync(sums, `${result.sha256}  ${path.basename(apk)}\n`);
    console.log(`written: ${sums}`);
  }
  return true;
}

const USAGE = 'usage: node scripts/mobile/check-apk.mjs APK [--unsigned | --cert-sha256 HEX] [--allow-debug] [--abi LIST]';

export function main(args) {
  const options = {};
  let apk;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    const value = () => {
      if (!args[index + 1]) throw new Error(`${arg} needs a value\n${USAGE}`);
      return args[++index];
    };
    if (arg === '--unsigned') options.unsigned = true;
    else if (arg === '--allow-debug') options.allowDebug = true;
    else if (arg === '--cert-sha256') options.certificate = value();
    else if (arg === '--abi') options.abis = value().split(',');
    else if (arg.startsWith('-') || apk) throw new Error(USAGE);
    else apk = path.resolve(arg);
  }
  if (!apk) throw new Error(USAGE);
  // No checksum for a debug build: it is not one to publish.
  return report(apk, checkApk(apk, options), { unsigned: options.unsigned || options.allowDebug });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2)) ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
