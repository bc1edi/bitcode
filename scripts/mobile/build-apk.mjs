#!/usr/bin/env node
// Builds the release APK of the Android app, unsigned, and signs it on request.
//
//   node scripts/mobile/build-apk.mjs [--abi arm64-v8a,x86_64] [--debug-sign] [--sdk-download]
//   node scripts/mobile/build-apk.mjs keytool
//   node scripts/mobile/build-apk.mjs sign --keystore PATH [--alias bitcode] [--apk APK]
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVersion, buildTool, BUILD_TOOLS_VERSION, checkApk, report, ROOT } from './check-apk.mjs';

export const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
const MOBILE = path.join(ROOT, 'mobile');
const ANDROID = path.join(MOBILE, 'android');
const OUTPUT = path.join(ROOT, 'artifacts', 'mobile');
const ALIAS = 'bitcode';
const TEST_KEY_FOLDER = path.join('.sats-build', 'tmp-mobile');

export const apkName = (version, abis, suffix = '') => `bitcode-android-${version}-${abis.join('+')}${suffix}.apk`;

/**
 * The Expo template signs release builds with its public debug key. Without a signature the APK
 * cannot be installed, so nobody hands it out by mistake.
 */
export function releaseSigning(gradle, debugSign) {
  const release = /(\n\s*release\s*\{[^{}]*?signingConfig\s+)signingConfigs\.debug\b/;
  if (!release.test(gradle)) throw new Error('the release block of android/app/build.gradle has changed: check how it is signed');
  return debugSign ? gradle : gradle.replace(release, '$1null');
}

export function parseAbis(list) {
  const abis = [...new Set(String(list).split(',').filter(Boolean))];
  const unknown = abis.filter(abi => !ABIS.includes(abi));
  if (unknown.length || !abis.length) throw new Error(`architectures are ${ABIS.join(', ')}: got "${list}"`);
  return abis;
}

const within = (folder, file) => {
  const relative = path.relative(folder, file);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
};

/**
 * A keystore inside a checkout of the repository can end up in a commit, a copy or an archive.
 * `testKey` allows throwaway keys in the ignored scratch folder, and nowhere else.
 */
export function keystorePath(keystore, checkouts, { testKey = false } = {}) {
  if (!keystore) throw new Error('give the keystore with --keystore PATH');
  if (!existsSync(keystore)) throw new Error(`no keystore at ${path.resolve(keystore)}`);
  const real = realpathSync(keystore);
  const roots = checkouts.map(folder => (existsSync(folder) ? realpathSync(folder) : folder));
  const holding = roots.filter(root => within(root, real));
  const scratch = testKey && holding.length && holding.every(root => within(path.join(root, TEST_KEY_FOLDER), real));
  if (holding.length && !scratch) throw new Error(`the keystore is inside the repository (${holding[0]}): move it elsewhere`);
  return real;
}

/** Every working tree of this repository, the main one included. */
function checkouts() {
  const list = execFileSync('git', ['-C', ROOT, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' });
  return [ROOT, ...list.split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length))];
}

function run(command, args, options) {
  console.log(`\n> ${path.basename(command)} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status ?? result.signal})`);
}

export const gradleArguments = (abis, { sdkDownload = false } = {}) => [
  'app:assembleRelease',
  '--console=plain',
  '--no-daemon',
  `-PreactNativeArchitectures=${abis.join(',')}`,
  '-Pandroid.enableMinifyInReleaseBuilds=true',
  `-Pandroid.buildToolsVersion=${BUILD_TOOLS_VERSION}`,
  // By default a build installs nothing on the computer. CI asks for the download.
  ...(sdkDownload ? [] : ['-Pandroid.builder.sdkDownload=false']),
];

/**
 * Gradle init script for the native code. Without it the libraries carry the folders of this
 * computer in their __FILE__ strings.
 */
export function prefixMapScript(folders) {
  const flags = [...folders]
    // Clang applies the last matching option first: the folders inside others go last.
    .sort((a, b) => a[0].length - b[0].length)
    .map(([folder, name]) => {
      if (/[\s'\\]/.test(folder)) throw new Error(`cannot build from a folder with spaces or quotes: ${folder}`);
      return `'-ffile-prefix-map=${folder}=${name}'`;
    });
  return `allprojects {
  afterEvaluate { project ->
    def cmake = project.extensions.findByName('android')?.defaultConfig?.externalNativeBuild?.cmake
    if (cmake == null) return
    def flags = [${flags.join(', ')}]
    cmake.cFlags.addAll(flags)
    cmake.cppFlags.addAll(flags)
  }
}
`;
}

const nativeFolders = () => {
  const home = homedir();
  return [
    [home, '/home'],
    [process.env.GRADLE_USER_HOME || path.join(home, '.gradle'), '/gradle'],
    [ROOT.replace(/\/$/, ''), '/bitcode'],
  ];
};

/** CMake keeps its flags between builds, and the libraries of React Native compile inside node_modules. */
function removeNativeBuilds() {
  const modules = path.join(MOBILE, 'node_modules');
  const folders = readdirSync(modules).flatMap(name =>
    name.startsWith('@') ? readdirSync(path.join(modules, name)).map(child => path.join(modules, name, child)) : [path.join(modules, name)]);
  const local = path.join(MOBILE, 'modules');
  if (existsSync(local)) folders.push(...readdirSync(local).map(name => path.join(local, name)));
  for (const folder of folders) {
    for (const output of ['.cxx', 'build']) rmSync(path.join(folder, 'android', output), { recursive: true, force: true });
  }
}

function build({ abis, debugSign, sdkDownload }) {
  if (!existsSync(path.join(MOBILE, 'node_modules'))) throw new Error('run "npm ci" in mobile/ first');
  buildTool('aapt2'); // fails now rather than after the build
  const env = { ...process.env, NODE_ENV: 'production', EXPO_NO_TELEMETRY: '1', EXPO_NO_GIT_STATUS: '1' };
  removeNativeBuilds();
  run('npx', ['--no-install', 'expo', 'prebuild', '--platform', 'android', '--clean', '--no-install'], { cwd: MOBILE, env });
  const gradleFile = path.join(ANDROID, 'app', 'build.gradle');
  writeFileSync(gradleFile, releaseSigning(readFileSync(gradleFile, 'utf8'), debugSign));
  const initScript = path.join(ANDROID, 'path-map.gradle');
  writeFileSync(initScript, prefixMapScript(nativeFolders()));
  run('./gradlew', [...gradleArguments(abis, { sdkDownload }), '--init-script', initScript], { cwd: ANDROID, env });

  const outputs = path.join(ANDROID, 'app', 'build', 'outputs');
  const built = path.join(outputs, 'apk', 'release', debugSign ? 'app-release.apk' : 'app-release-unsigned.apk');
  const mapping = path.join(outputs, 'mapping', 'release', 'mapping.txt');
  if (!existsSync(built)) throw new Error(`Gradle did not produce ${built}`);
  if (!existsSync(mapping)) throw new Error('R8 did not run: there is no mapping.txt');
  mkdirSync(OUTPUT, { recursive: true });
  const apk = path.join(OUTPUT, apkName(appVersion(), abis, debugSign ? '-debug-signed' : '-unsigned'));
  copyFileSync(built, apk);
  // Needed to read the stack traces of this build.
  copyFileSync(mapping, apk.replace(/\.apk$/, '.mapping.txt'));

  const options = debugSign ? { allowDebug: true } : { unsigned: true };
  // A debug build is for trying the app: no checksum file for it.
  return report(apk, checkApk(apk, { abis, ...options }), { unsigned: true });
}

export const signArguments = ({ keystore, alias, input, output }) =>
  // No password option: apksigner asks for it on the terminal, so it is never stored or listed.
  ['sign', '--ks', keystore, '--ks-key-alias', alias, '--v4-signing-enabled', 'false', '--out', output, input];

function sign({ keystore, alias, apk, certificate, testKey }) {
  const key = keystorePath(keystore, checkouts(), { testKey });
  const input = apk ? path.resolve(apk) : path.join(OUTPUT, apkName(appVersion(), ['arm64-v8a'], '-unsigned'));
  if (!existsSync(input)) throw new Error(`no APK at ${input}: build it first`);
  if (!input.endsWith('-unsigned.apk')) throw new Error('sign the APK whose name ends in -unsigned.apk');
  const output = input.replace(/-unsigned\.apk$/, '.apk');
  run(buildTool('apksigner'), signArguments({ keystore: key, alias, input, output }));
  const result = checkApk(output, { certificate });
  const passed = report(output, result);
  if (!passed) {
    rmSync(output);
    console.error(`removed ${output}`);
  }
  return passed;
}

export const keytoolInstructions = (keystore = '~/bitcode-keys/bitcode-release.p12') => `Create the signing key once, on your own computer, outside the repository:

  mkdir -p -m 700 ${path.posix.dirname(keystore)}
  keytool -genkeypair -v -storetype PKCS12 -keystore ${keystore} -alias ${ALIAS} \\
    -keyalg RSA -keysize 4096 -sigalg SHA256withRSA -validity 10000 -dname "CN=bitcode"

keytool asks for the password. Do not put it on the command line or in a file.
Keep two copies of the file and of the password in separate places. Without them, whoever
installed the app cannot update it.

Read the fingerprint of the certificate (it is public, publish it with the release):

  keytool -list -v -keystore ${keystore} -alias ${ALIAS}

Then build and sign:

  node scripts/mobile/build-apk.mjs
  node scripts/mobile/build-apk.mjs sign --keystore ${keystore}
`;

const USAGE = `usage: node scripts/mobile/build-apk.mjs [--abi LIST] [--debug-sign] [--sdk-download]
       node scripts/mobile/build-apk.mjs keytool
       node scripts/mobile/build-apk.mjs sign --keystore PATH [--alias NAME] [--apk APK] [--cert-sha256 HEX]`;

export function parseArguments(args) {
  const command = ['sign', 'keytool'].includes(args[0]) ? args[0] : 'build';
  const rest = command === 'build' ? args : args.slice(1);
  const options = command === 'sign' ? { alias: ALIAS } : command === 'build' ? { abis: ['arm64-v8a'], debugSign: false, sdkDownload: false } : {};
  const values = command === 'sign'
    ? { '--keystore': 'keystore', '--alias': 'alias', '--apk': 'apk', '--cert-sha256': 'certificate' }
    : command === 'build' ? { '--abi': 'abis' } : {};
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index];
    if (command === 'build' && arg === '--debug-sign') options.debugSign = true;
    else if (command === 'build' && arg === '--sdk-download') options.sdkDownload = true;
    else if (command === 'sign' && arg === '--test-key') options.testKey = true;
    else if (values[arg] && rest[index + 1]) options[values[arg]] = rest[++index];
    // The argument is not echoed: it could be a password typed in the wrong place.
    else throw new Error(USAGE);
  }
  if (command === 'build') options.abis = parseAbis(options.abis);
  return { command, options };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { command, options } = parseArguments(process.argv.slice(2));
    if (command === 'keytool') console.log(keytoolInstructions());
    else process.exitCode = (command === 'sign' ? sign(options) : build(options)) ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
