import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import releaseNetwork from "../mobile/plugins/release-network.cjs";
import {
  checkAbis, checkContent, checkManifest, checkSignature, EXPORTED_COMPONENTS, hasSignatureData, PERMISSIONS, readZip, report,
} from "../scripts/mobile/check-apk.mjs";
import {
  gradleArguments, keystorePath, keytoolInstructions, parseAbis, parseArguments, prefixMapScript, releaseSigning, signArguments,
} from "../scripts/mobile/build-apk.mjs";

const PACKAGE = "io.github.bc1edi.bitcode";
const { hideDevServerAddress, refuseCleartext } = releaseNetwork;

// The shape of the output of `aapt2 dump xmltree`.
function manifest({ pkg = PACKAGE, name = "1.2.3", code = 10203, min = 24, target = 36, permissions = PERMISSIONS, application = {}, components = [] } = {}) {
  const android = (key, value) => `A: http://schemas.android.com/apk/res/android:${key}(0x01010000)=${typeof value === "string" ? `"${value}" (Raw: "${value}")` : value}`;
  const attributes = { allowBackup: false, usesCleartextTraffic: false, ...application };
  const defaults = [
    { kind: "activity", name: `${PACKAGE}.MainActivity`, exported: true },
    { kind: "receiver", name: "androidx.profileinstaller.ProfileInstallReceiver", exported: true, permission: "android.permission.DUMP" },
    { kind: "service", name: "expo.modules.bitcodelink.LinkService", exported: false },
  ];
  return [
    "N: android=http://schemas.android.com/apk/res/android (line=2)",
    "  E: manifest (line=2)",
    `    ${android("versionCode", code)}`,
    `    ${android("versionName", name)}`,
    `    A: package="${pkg}" (Raw: "${pkg}")`,
    "      E: uses-sdk (line=7)",
    `        ${android("minSdkVersion", min)}`,
    `        ${android("targetSdkVersion", target)}`,
    ...permissions.flatMap(permission => ["      E: uses-permission (line=11)", `        ${android("name", permission)}`]),
    "      E: application (line=51)",
    ...Object.entries(attributes).filter(([, value]) => value !== undefined).map(([key, value]) => `        ${android(key, value)}`),
    ...[...defaults, ...components].flatMap(component => [
      `          E: ${component.kind} (line=75)`,
      `            ${android("name", component.name)}`,
      ...(component.exported === undefined ? [] : [`            ${android("exported", component.exported)}`]),
      ...(component.permission ? [`            ${android("permission", component.permission)}`] : []),
      ...(component.intentFilter ? ["              E: intent-filter (line=80)", "                  E: action (line=81)", `                    ${android("name", "android.intent.action.VIEW")}`] : []),
    ]),
  ].join("\n");
}

const problems = options => checkManifest(manifest(options), "1.2.3");

test("a manifest as intended passes", () => {
  assert.deepEqual(problems(), []);
  assert.deepEqual(checkManifest(manifest(), "1.2.3-beta.1"), []);
  assert.deepEqual(problems({ application: { debuggable: false } }), []);
});

test("usage reporting to Google is refused", () => {
  const reporting = [
    { kind: "service", name: "com.google.android.datatransport.runtime.backends.TransportBackendDiscovery", exported: false },
    { kind: "receiver", name: "com.google.android.datatransport.runtime.scheduling.jobscheduling.AlarmManagerSchedulerBroadcastReceiver", exported: false },
    { kind: "provider", name: "com.google.firebase.provider.FirebaseInitProvider", exported: false },
    { kind: "service", name: "com.google.firebase.components.ComponentDiscoveryService", exported: false },
  ];
  for (const component of reporting) {
    assert.deepEqual(problems({ components: [component] }), [`usage reporting in the manifest: ${component.kind} ${component.name}`]);
  }
  // The meta-data through which ML Kit finds its own parts carries the firebase name and stays.
  const registrar = [
    "          E: service (line=90)",
    '            A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.google.mlkit.common.internal.MlKitComponentDiscoveryService" (Raw: "")',
    "              E: meta-data (line=91)",
    '                A: http://schemas.android.com/apk/res/android:name(0x01010003)="com.google.firebase.components:com.google.mlkit.VisionRegistrar" (Raw: "")',
  ].join("\n");
  assert.deepEqual(checkManifest(`${manifest()}\n${registrar}`, "1.2.3"), []);
  const backend = registrar.replace("com.google.firebase.components:com.google.mlkit.VisionRegistrar", "backend:com.google.android.datatransport.cct.CctBackendFactory");
  assert.match(checkManifest(`${manifest()}\n${backend}`, "1.2.3")[0], /^usage reporting in the manifest: meta-data backend:/);
});

test("each manifest check fails on its own", () => {
  const cases = [
    [{ pkg: "com.example.app" }, /^package:/],
    [{ name: "1.2.2" }, /^versionName:/],
    [{ code: 10202 }, /^versionCode:/],
    [{ min: 23 }, /^minSdkVersion:/],
    [{ target: 35 }, /^targetSdkVersion:/],
    [{ permissions: [...PERMISSIONS, "android.permission.RECORD_AUDIO"] }, /^unexpected permission: android.permission.RECORD_AUDIO$/],
    [{ permissions: PERMISSIONS.slice(1) }, /^missing permission:/],
    [{ application: { allowBackup: true } }, /^allowBackup:/],
    [{ application: { allowBackup: undefined } }, /^allowBackup:/],
    [{ application: { usesCleartextTraffic: true } }, /^usesCleartextTraffic:/],
    [{ application: { usesCleartextTraffic: undefined } }, /^usesCleartextTraffic:/],
    [{ application: { networkSecurityConfig: "@0x7f140001" } }, /^networkSecurityConfig/],
    [{ application: { debuggable: true } }, /^debuggable:/],
    [{ application: { testOnly: true } }, /^testOnly:/],
    [{ components: [{ kind: "provider", name: "x.Files", exported: true }] }, /^unexpected exported component: provider x.Files$/],
    [{ components: [{ kind: "activity", name: "x.Implicit", intentFilter: true }] }, /^unexpected exported component: activity x.Implicit$/],
  ];
  for (const [options, expected] of cases) {
    const found = problems(options);
    assert.equal(found.length, 1, `${JSON.stringify(options)}: ${found}`);
    assert.match(found[0], expected);
  }
  assert.ok(EXPORTED_COMPONENTS.length === 2);
  assert.deepEqual(checkManifest("", "1.2.3"), ["the manifest cannot be read"]);
});

function zip(files, { deflate = false } = {}) {
  const locals = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflate ? deflateRawSync(Buffer.from(content)) : Buffer.from(content);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(deflate ? 8 : 0, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + Buffer.byteLength(name) + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const BUNDLE = "assets/index.android.bundle";
const LOCAL = ["/home/someone"];
const content = files => checkContent(readZip(zip({ [BUNDLE]: "http://example.com 1.2.3", ...files }, { deflate: true })), LOCAL);

test("a clean APK passes the content check", () => {
  assert.deepEqual(content({ "classes.dex": "10.0.2.2 -----BEGIN PRIVATE KEY----- /home/runner/work", "lib/arm64-v8a/a.so": "192.168.1.1" }), []);
});

test("test addresses, gallery, keys and local paths are found", () => {
  const key = `-----BEGIN EC PRIVATE KEY-----\n${"A".repeat(64)}\n`;
  const cases = [
    [{ [BUNDLE]: "https://10.0.2.2:7341" }, /^test data in .*: 10.0.2.2$/],
    [{ [BUNDLE]: "192.168.1.20" }, /^private address in .*: 192.168.1.20$/],
    [{ "assets/notes.json": "172.20.0.5" }, /^private address in assets\/notes.json/],
    [{ [BUNDLE]: "bitcode://preview?scene=chat" }, /^test data .*preview/],
    [{ [BUNDLE]: Buffer.from("bottega-online", "utf16le") }, /^test data .*bottega-online/],
    [{ "lib/arm64-v8a/a.so": "/home/someone/project/a.cpp" }, /^path of this computer in lib/],
    [{ "classes.dex": key }, /^private key in classes.dex$/],
    [{ [BUNDLE]: `nsec1${"q".repeat(58)}` }, /^nostr secret key/],
    [{ [BUNDLE]: `xprv${"a".repeat(107)}` }, /^extended private key/],
    [{ [BUNDLE]: `"sk-ant-${"a1".repeat(20)}"` }, /^API key/],
    [{ "assets/release.jks": "x" }, /^key file in the APK/],
  ];
  for (const [files, expected] of cases) {
    const found = content(files);
    assert.equal(found.length, 1, `${Object.keys(files)}: ${found}`);
    assert.match(found[0], expected);
  }
  assert.deepEqual(checkContent(readZip(zip({ "classes.dex": "" })), LOCAL), ["no JavaScript bundle"]);
  assert.throws(() => readZip(Buffer.alloc(64)), /not a zip/);
});

test("an address of this network in the resources or in the manifest is found", () => {
  const address = "172.19.0.1";
  for (const name of ["resources.arsc", "AndroidManifest.xml"]) {
    for (const data of [Buffer.from(address), Buffer.from(address, "utf16le"), Buffer.concat([Buffer.alloc(1), Buffer.from(address, "utf16le")])]) {
      assert.deepEqual(content({ [name]: data }), [`private address in ${name}: ${address}`]);
    }
    assert.deepEqual(content({ [name]: "localhost 8081" }), []);
  }
});

test("the release project refuses cleartext and carries no address of the build computer", () => {
  assert.equal(refuseCleartext({ $: {} }).$["android:usesCleartextTraffic"], "false");
  const gradle = hideDevServerAddress(GRADLE);
  assert.match(gradle, /\n {8}release \{\n {12}resValue "string", "react_native_dev_server_ip", "localhost"\n/);
  assert.equal(gradle.match(/resValue/g).length, 1);
  assert.equal(hideDevServerAddress(gradle), gradle);
  assert.match(releaseSigning(gradle, false), /signingConfig null/);
  assert.throws(() => hideDevServerAddress("buildTypes { release { } }"), /has changed/);
  const app = JSON.parse(readFileSync(new URL("../mobile/app.json", import.meta.url), "utf8"));
  assert.ok(app.expo.plugins.includes("./plugins/release-network.cjs"));
});

test("the architectures must be the ones asked for", () => {
  const entries = readZip(zip({ "lib/arm64-v8a/a.so": "", "lib/x86_64/a.so": "" }));
  assert.deepEqual(checkAbis(entries, ["arm64-v8a", "x86_64"]), []);
  assert.deepEqual(checkAbis(entries, ["arm64-v8a"]), ["unexpected architecture: x86_64"]);
  assert.deepEqual(checkAbis(entries, ["arm64-v8a", "x86_64", "x86"]), ["missing architecture: x86"]);
});

const DIGEST = "ab".repeat(32);
const signed = (dn = "CN=bitcode", digest = DIGEST) => ({ verified: true, hasSignature: true, output: `Signer #1 certificate DN: ${dn}\nSigner #1 certificate SHA-256 digest: ${digest}\n` });
const none = { verified: false, hasSignature: false, output: "DOES NOT VERIFY" };

test("each signature check fails when it must", () => {
  assert.deepEqual(checkSignature(signed(), { certificate: DIGEST.toUpperCase().match(/../g).join(":") }), []);
  assert.deepEqual(checkSignature(none, { unsigned: true }), []);
  assert.deepEqual(checkSignature(none), ["the APK has no valid signature"]);
  assert.deepEqual(checkSignature(signed(), { unsigned: true }), ["the APK is signed, it must not be"]);
  // A damaged signature is not the same as no signature.
  assert.equal(checkSignature({ ...none, hasSignature: true }, { unsigned: true }).length, 1);
  const debug = signed("CN=Android Debug, OU=Android");
  assert.deepEqual(checkSignature(debug), ["signed with the debug key"]);
  assert.deepEqual(checkSignature(debug, { allowDebug: true }), []);
  assert.match(checkSignature(signed(), { certificate: "cd".repeat(32) })[0], /^certificate SHA-256:/);
  assert.match(checkSignature({ verified: true, hasSignature: true, output: "" })[0], /cannot be read/);
  assert.equal(hasSignatureData(Buffer.from("APK Sig Block 42"), []), true);
  assert.equal(hasSignatureData(Buffer.alloc(8), [{ name: "META-INF/CERT.RSA" }]), true);
  assert.equal(hasSignatureData(Buffer.alloc(8), [{ name: "classes.dex" }]), false);
});

test("SHA256SUMS is written only for a signed APK that passed", t => {
  const folder = mkdtempSync(path.join(tmpdir(), "bitcode-apk-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const apk = path.join(folder, "app.apk"), sums = path.join(folder, "SHA256SUMS");
  const result = { problems: [], size: 1, sizes: [], sha256: DIGEST };
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  assert.equal(report(apk, { ...result, problems: ["allowBackup: true"] }), false);
  assert.equal(report(apk, result, { unsigned: true }), true);
  assert.equal(existsSync(sums), false);
  assert.equal(report(apk, result), true);
  assert.equal(readFileSync(sums, "utf8"), `${DIGEST}  app.apk\n`);
});

const GRADLE = `
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
`;

test("the release build loses the debug signature of the template", () => {
  const unsigned = releaseSigning(GRADLE, false);
  assert.equal(unsigned, GRADLE.replace(/(docs\/signed-apk-android\.\n\s+signingConfig )signingConfigs\.debug/, "$1null"));
  assert.notEqual(unsigned, GRADLE);
  assert.equal(releaseSigning(GRADLE, true), GRADLE);
  assert.throws(() => releaseSigning("buildTypes { release { } }", false), /has changed/);
});

test("arguments: arm64 by default, no password accepted", () => {
  assert.deepEqual(parseArguments([]), { command: "build", options: { abis: ["arm64-v8a"], debugSign: false, sdkDownload: false } });
  assert.deepEqual(parseArguments(["--abi", "arm64-v8a,x86_64", "--debug-sign"]).options, { abis: ["arm64-v8a", "x86_64"], debugSign: true, sdkDownload: false });
  assert.equal(parseArguments(["--sdk-download"]).options.sdkDownload, true);
  assert.ok(gradleArguments(["x86"]).includes("-Pandroid.builder.sdkDownload=false"));
  assert.ok(!gradleArguments(["x86"], { sdkDownload: true }).some(argument => argument.includes("sdkDownload")));
  assert.deepEqual(parseAbis("x86,x86"), ["x86"]);
  assert.throws(() => parseAbis("mips"), /architectures are/);
  assert.equal(parseArguments(["keytool"]).command, "keytool");
  assert.deepEqual(parseArguments(["sign", "--keystore", "/k.p12"]).options, { alias: "bitcode", keystore: "/k.p12" });
  for (const args of [["sign", "--ks-pass", "pass:secret-value"], ["sign", "--password=secret-value"], ["--sign"]]) {
    assert.throws(() => parseArguments(args), error => /^usage:/.test(error.message) && !error.message.includes("secret-value"));
  }
  const command = signArguments({ keystore: "/k.p12", alias: "bitcode", input: "in.apk", output: "out.apk" });
  assert.equal(command.some(argument => argument.includes("pass")), false);
  const instructions = keytoolInstructions();
  assert.match(instructions, /-keysize 4096/);
  assert.match(instructions, /-validity 10000/);
  assert.doesNotMatch(instructions, /-storepass|-keypass/);
});

test("a keystore inside a checkout of the repository is refused", t => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "bitcode-key-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const repository = path.join(folder, "repo"), worktree = path.join(repository, ".sats-build", "worktrees", "a");
  const scratch = path.join(repository, ".sats-build", "tmp-mobile");
  mkdirSync(worktree, { recursive: true });
  mkdirSync(scratch);
  const key = (...parts) => {
    const file = path.join(...parts);
    writeFileSync(file, "x");
    return file;
  };
  const checkouts = [worktree, repository];
  const outside = key(folder, "release.p12"), inside = key(repository, "release.p12"), throwaway = key(scratch, "test.p12");
  assert.equal(keystorePath(outside, checkouts), outside);
  assert.throws(() => keystorePath(inside, checkouts), /inside the repository/);
  assert.throws(() => keystorePath(throwaway, checkouts), /inside the repository/);
  assert.equal(keystorePath(throwaway, checkouts, { testKey: true }), throwaway);
  assert.throws(() => keystorePath(inside, checkouts, { testKey: true }), /inside the repository/);
  assert.throws(() => keystorePath(key(worktree, "w.p12"), checkouts, { testKey: true }), /inside the repository/);
  const link = path.join(folder, "link.p12");
  symlinkSync(inside, link);
  assert.throws(() => keystorePath(link, checkouts), /inside the repository/);
  assert.throws(() => keystorePath(path.join(folder, "none.p12"), checkouts), /no keystore/);
  assert.throws(() => keystorePath(undefined, checkouts), /--keystore/);
});

test("native code does not record the folders of this computer", () => {
  const script = prefixMapScript([["/home/a/repo", "/bitcode"], ["/home/a", "/home"]]);
  assert.ok(script.indexOf("=/home'") < script.indexOf("=/bitcode'"), "the more specific folder wins in Clang when it comes last");
  assert.match(script, /cmake\.cppFlags\.addAll/);
  assert.throws(() => prefixMapScript([["/home/a b", "/home"]]), /spaces/);
});
