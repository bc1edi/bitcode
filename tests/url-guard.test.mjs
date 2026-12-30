import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import {
  classifyAddress,
  guardDestination,
  guardedFetch,
  isMetadataHost,
  isTrustedDestination,
  parseTrustedDestinations,
  UrlGuardError,
} from "../src/security/url-guard.mjs";

// ---- address classification ----

test("classifies public, private, loopback, link-local and reserved addresses", () => {
  assert.equal(classifyAddress("93.184.216.34").kind, "public");
  assert.equal(classifyAddress("8.8.8.8").kind, "public");
  assert.equal(classifyAddress("10.0.0.5").kind, "private");
  assert.equal(classifyAddress("172.16.3.4").kind, "private");
  assert.equal(classifyAddress("172.31.255.1").kind, "private");
  assert.equal(classifyAddress("192.168.1.1").kind, "private");
  assert.equal(classifyAddress("127.0.0.1").kind, "loopback");
  assert.equal(classifyAddress("169.254.10.10").kind, "link-local");
  assert.equal(classifyAddress("0.0.0.0").kind, "reserved");
  assert.equal(classifyAddress("224.0.0.1").kind, "reserved");
  assert.equal(classifyAddress("2001:db8::1").kind, "public");
  assert.equal(classifyAddress("fc00::1").kind, "private");
  assert.equal(classifyAddress("fd12::1").kind, "private");
  assert.equal(classifyAddress("fe80::1").kind, "link-local");
  assert.equal(classifyAddress("::1").kind, "loopback");
  assert.equal(classifyAddress("::").kind, "reserved");
  assert.equal(classifyAddress("not-an-ip").kind, "invalid");
});

test("cloud metadata addresses are always denied, including mapped IPv6", () => {
  for (const address of ["169.254.169.254", "169.254.170.2"]) {
    assert.equal(classifyAddress(address).kind, "metadata", address);
  }
  assert.equal(classifyAddress("fd00:ec2::254").kind, "metadata");
  assert.equal(classifyAddress("::ffff:169.254.169.254").kind, "metadata");
  assert.equal(classifyAddress("::ffff:169.254.170.2").kind, "metadata");
  assert.equal(classifyAddress("::ffff:7f00:1").kind, "loopback");
  assert.equal(classifyAddress("::ffff:10.0.0.1").kind, "private");
  assert.equal(classifyAddress("::ffff:a9fe:a9fe").kind, "metadata");
  assert.equal(classifyAddress("0:0:0:0:0:ffff:a9fe:a9fe").kind, "metadata");
  assert.equal(classifyAddress("::169.254.169.254").kind, "metadata");
  assert.equal(classifyAddress("::127.0.0.1").kind, "loopback");
  assert.equal(classifyAddress("::10.0.0.1").kind, "private");
  // IPv4-compatible loopback/private
  assert.equal(classifyAddress("::ffff:7f00:1").kind, "loopback");
  assert.equal(classifyAddress("::ffff:c0a8:101").kind, "private");
  assert.equal(classifyAddress("2002:a9fe:a9fe::1").kind, "reserved");
});

test("metadata hostnames are denied even as subdomains", () => {
  assert.equal(isMetadataHost("metadata.google.internal"), true);
  assert.equal(isMetadataHost("METADATA.GOOGLE.INTERNAL."), true);
  assert.equal(isMetadataHost("foo.metadata.google.internal"), true);
  assert.equal(isMetadataHost("example.com"), false);
  assert.equal(isMetadataHost("metadata.google.internal.evil.com"), false);
});

// ---- trusted destinations ----

test("trusted destination parsing accepts host:port and origins, never wildcards", () => {
  const entries = ["localhost:3000", "https://example.com", "http://127.0.0.1", "https://bad.example/path", "*", "example.org"];
  const trusted = parseTrustedDestinations(entries);
  assert.deepEqual(trusted, [
    { host: "localhost", scheme: null, port: "3000" },
    { host: "example.com", scheme: "https:", port: null },
    { host: "127.0.0.1", scheme: "http:", port: null },
    { host: "example.org", scheme: null, port: null },
  ]);
  assert.deepEqual(parseTrustedDestinations("localhost:3000"), []);
  assert.deepEqual(parseTrustedDestinations(null), []);
  assert.deepEqual(parseTrustedDestinations(["ftp://x", "http://user:pw@host", "http://bad?x=1", "http://bad#frag"]), []);
  // host:port matches any scheme on exactly that port
  assert.equal(isTrustedDestination(new URL("http://localhost:3000/x"), trusted), true);
  assert.equal(isTrustedDestination(new URL("https://localhost:3000/x"), trusted), true);
  assert.equal(isTrustedDestination(new URL("http://localhost:3001/x"), trusted), false);
  // Origin-form entries pin scheme and default port
  assert.equal(isTrustedDestination(new URL("https://example.com/x"), trusted), true);
  assert.equal(isTrustedDestination(new URL("http://example.com/x"), trusted), false);
  assert.equal(isTrustedDestination(new URL("https://example.com:8443/x"), trusted), false);
  // Bare host: default ports only, both schemes
  assert.equal(isTrustedDestination(new URL("http://example.org/x"), trusted), true);
  assert.equal(isTrustedDestination(new URL("https://example.org/x"), trusted), true);
  assert.equal(isTrustedDestination(new URL("http://example.org:8080/x"), trusted), false);
  // Same host with a trailing dot is the same destination
  assert.equal(isTrustedDestination(new URL("http://localhost.:3000/x"), trusted), true);
  // Never trust a wildcard entry
  assert.equal(trusted.some(t => t.host.includes("*")), false);
  assert.equal(isTrustedDestination(new URL("http://anything.test/x"), trusted), false);
});

// ---- injected DNS + HTTP fixtures ----

const LOCAL = { address: "127.0.0.1", family: 4 };

function fakeLookup(map) {
  return async (hostname) => (map[hostname] ?? map["*"]).map(entry => ({ address: entry, family: entry.includes(":") ? 6 : 4 }));
}

async function listen(server) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

async function withServer(handler, run) {
  const server = http.createServer(handler);
  const origin = await listen(server);
  try { return await run(origin); } finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
}

// ---- gate behaviour ----

test("unapproved public destination is refused when no approval channel exists", async () => {
  const lookup = fakeLookup({ "example.com": ["93.184.216.34"] });
  await assert.rejects(
    guardDestination("https://example.com/page", { trusted: [], lookup }),
    err => err instanceof UrlGuardError && err.code === "UNAPPROVED",
  );
  // Explicit approval lets it through, and the prompt carries the full URL.
  const questions = [];
  const decision = await guardDestination("https://example.com/page", { trusted: [], lookup, approve: async url => { questions.push(url); return true; } });
  assert.equal(decision.approved, true);
  assert.deepEqual(questions, ["https://example.com/page"]);
  await assert.rejects(
    guardDestination("https://example.com/page", { trusted: [], lookup, approve: async () => false }),
    err => err.code === "UNAPPROVED",
  );
});

test("private and loopback targets are refused unless exactly trusted", async () => {
  const lookup = fakeLookup({ "*": ["127.0.0.1"] });
  await assert.rejects(guardDestination("http://localhost:3000/api", { lookup, approve: () => true }), err => err.code === "PRIVATE_ADDRESS");
  await assert.rejects(guardDestination("http://10.1.2.3:8080/", { lookup }), err => err.code === "PRIVATE_ADDRESS");
  const trusted = parseTrustedDestinations(["localhost:3000"]);
  const allowed = await guardDestination("http://localhost:3000/api", { trusted, lookup });
  assert.equal(allowed.trusted, true);
  // Wrong port on the same host stays refused
  await assert.rejects(guardDestination("http://localhost:3001/api", { trusted, lookup, approve: () => true }), err => err.code === "PRIVATE_ADDRESS");
});

test("a hostname answering with both public and private addresses is refused", async () => {
  const lookup = async () => [
    { address: "93.184.216.34", family: 4 },
    { address: "10.0.0.9", family: 4 },
  ];
  await assert.rejects(guardDestination("https://mixed.example", { lookup, approve: () => true }), err => err.code === "PRIVATE_ADDRESS");
});

test("cloud metadata is blocked even when the user lists it as trusted", async () => {
  const lookup = fakeLookup({ "*": ["169.254.169.254"] });
  const trusted = parseTrustedDestinations(["169.254.169.254", "localhost:80"]);
  await assert.rejects(guardDestination("http://169.254.169.254/latest/meta-data/", { trusted, lookup }), err => err.code === "METADATA");
  const v6 = fakeLookup({ "*": ["fd00:ec2::254"] });
  await assert.rejects(guardDestination("http://[fd00:ec2::254]/", { trusted: parseTrustedDestinations(["[fd00:ec2::254]:80"]), lookup: v6 }), err => err.code === "METADATA");
  const mapped = fakeLookup({ "*": ["::ffff:169.254.170.2"] });
  await assert.rejects(guardDestination("http://[::ffff:169.254.170.2]/", { lookup: mapped }), err => err.code === "METADATA");
  const byName = fakeLookup({ "metadata.google.internal": ["169.254.169.254"], "*": ["93.184.216.34"] });
  await assert.rejects(guardDestination("http://metadata.google.internal/computeMetadata/v1/", { lookup: byName }), err => err.code === "METADATA");
  await assert.rejects(guardDestination("http://169.254.169.254/", { lookup: byName }), err => err.code === "METADATA");
  // Odd spellings the URL parser normalizes are caught too.
  await assert.rejects(guardDestination("http://2852039166/", { lookup: byName }), err => err.code === "METADATA");
  await assert.rejects(guardDestination("http://0177.0.0.1:3000/", { lookup: fakeLookup({ "*": ["127.0.0.1"] }) }), err => err.code === "PRIVATE_ADDRESS");
});

test("DNS answers are all resolved and one private answer blocks a public-looking name", async () => {
  const seen = [];
  const lookup = async (hostname) => {
    seen.push(hostname);
    return [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }];
  };
  await assert.rejects(guardDestination("https://rebind.example/", { lookup, approve: () => true }), err => err.code === "PRIVATE_ADDRESS");
  assert.deepEqual(seen, ["rebind.example"]);
});

test("localOnly only permits trusted loopback destinations", async () => {
  const lookup = fakeLookup({ "localhost": ["127.0.0.1"], "*": ["93.184.216.34"] });
  const trusted = parseTrustedDestinations(["localhost:3000", "example.com"]);
  const ok = await guardDestination("http://localhost:3000/api", { trusted, lookup, localOnly: true });
  assert.equal(ok.trusted, true);
  await assert.rejects(guardDestination("http://localhost:3000/api", { trusted: [], lookup, localOnly: true }), err => err.code === "LOCAL_ONLY");
  await assert.rejects(guardDestination("https://example.com/", { trusted, lookup, localOnly: true }), err => err.code === "LOCAL_ONLY");
  await assert.rejects(guardDestination("https://unlisted.example/", { trusted, lookup, localOnly: true, approve: async () => true }), err => err.code === "LOCAL_ONLY");
});

// A fake transport proves which addresses the guard pinned without opening
// real sockets: the guard must hand the transport exactly the addresses it
// classified, and must never reach a second hop that failed validation.
function fakeTransport(responder) {
  const calls = [];
  const transport = async (url, addresses) => {
    calls.push({ url: url.toString(), addresses: addresses.map(a => a.address) });
    const reply = responder(url);
    return {
      statusCode: reply.status ?? 200,
      headers: reply.headers ?? { "content-type": "text/plain" },
      destroy() {},
    };
  };
  return { transport, calls };
}

test("guardedFetch pins validated addresses to the transport and blocks private redirect hops", async () => {
  const { transport, calls } = fakeTransport(url => {
    if (url.pathname === "/redirect-private") return { status: 302, headers: { location: "http://127.0.0.1:1/secret" } };
    if (url.pathname === "/redirect-metadata") return { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } };
    if (url.pathname === "/redirect-public") return { status: 302, headers: { location: "http://public.test/next" } };
    return { status: 200 };
  });
  const trusted = parseTrustedDestinations(["public.test", "127.0.0.1:80"]);

  // Mixed public + loopback DNS answers: refused before the transport runs.
  const mixed = async () => [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }];
  await assert.rejects(guardedFetch("http://public.test/x", { trusted, lookup: mixed, transport }), err => err.code === "PRIVATE_ADDRESS");
  assert.equal(calls.length, 0);

  // Two public answers: both are pinned and handed to the transport together.
  const two = async () => [{ address: "93.184.216.34", family: 4 }, { address: "93.184.216.35", family: 4 }];
  const res = await guardedFetch("http://public.test/x", { trusted, lookup: two, transport });
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0].addresses, ["93.184.216.34", "93.184.216.35"]);

  // A redirect hop to loopback or metadata is validated and refused before dialling.
  calls.length = 0;
  const single = async () => [{ address: "93.184.216.34", family: 4 }];
  await assert.rejects(guardedFetch("http://public.test/redirect-private", { trusted, lookup: single, transport }), err => err.code === "PRIVATE_ADDRESS");
  await assert.rejects(guardedFetch("http://public.test/redirect-metadata", { trusted, lookup: single, transport }), err => err.code === "METADATA");
  assert.deepEqual(calls.map(c => c.url), ["http://public.test/redirect-private", "http://public.test/redirect-metadata"]);

  // A redirect to a trusted public host re-validates and dials the second hop.
  calls.length = 0;
  const ok = await guardedFetch("http://public.test/redirect-public", { trusted, lookup: single, transport });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls.map(c => c.url), ["http://public.test/redirect-public", "http://public.test/next"]);
  assert.deepEqual(ok.hops, ["http://public.test/redirect-public", "http://public.test/next"]);
});

test("guardedFetch prompts with the full URL for unlisted public destinations and never for trusted ones", async () => {
  const { transport, calls } = fakeTransport(() => ({ status: 200 }));
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const questions = [];

  // Trusted: no prompt at all.
  const trusted = parseTrustedDestinations(["example.com"]);
  const quiet = await guardedFetch("https://example.com/doc", { trusted, lookup, transport, approve: async () => { questions.push("asked"); return true; } });
  assert.equal(quiet.status, 200);
  assert.deepEqual(questions, []);

  // Unlisted public destination: exactly one prompt carrying the full URL.
  const asked = [];
  const res = await guardedFetch("http://unlisted.test/doc?q=1&x=2", {
    lookup, transport, approve: async url => { asked.push(url); return true; },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(asked, ["http://unlisted.test/doc?q=1&x=2"]);

  // Denial and absence of a prompt channel both refuse before connecting.
  await assert.rejects(guardedFetch("http://unlisted.test/doc", { lookup, transport, approve: async () => false }), err => err.code === "UNAPPROVED");
  await assert.rejects(guardedFetch("http://unlisted.test/doc", { lookup, transport }), err => err.code === "UNAPPROVED");
  assert.equal(calls.length, 2);
});

test("guardedFetch stops redirect loops and excessive redirect chains", async () => {
  const { transport } = fakeTransport(url => ({ status: 302, headers: { location: url.pathname === "/a" ? "/b" : "/a" } }));
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const trusted = parseTrustedDestinations(["loop.test"]);
  await assert.rejects(guardedFetch("http://loop.test/a", { trusted, lookup, transport }), err => err.code === "REDIRECT_LOOP");
  const { transport: chain } = fakeTransport(url => ({ status: 302, headers: { location: `/hop/${Number(url.pathname.split("/").pop() || 0) + 1}` } }));
  await assert.rejects(guardedFetch("http://loop.test/hop/0", { trusted, lookup, transport: chain, maxRedirects: 3 }), err => err.code === "REDIRECTS");
});

test("bad URLs are refused before any connection", async () => {
  let called = 0;
  const lookup = async () => { called++; return [LOCAL]; };
  for (const bad of ["file:///etc/passwd", "ftp://example.com/x", "http://user:pw@example.com/"]) {
    await assert.rejects(guardedFetch(bad, { lookup }), err => err instanceof UrlGuardError);
  }
  await assert.rejects(guardedFetch("http://", { lookup }), err => err.code === "INVALID_URL");
  assert.equal(called, 0);
});

// ---- web_fetch tool integration ----

const testHome = mkdtempSync(path.join(os.tmpdir(), "bc-urlguard-home-"));
const previousHome = process.env.BITCODE_HOME;
process.env.BITCODE_HOME = testHome;
test.after(() => {
  if (previousHome === undefined) delete process.env.BITCODE_HOME;
  else process.env.BITCODE_HOME = previousHome;
  rmSync(testHome, { recursive: true, force: true });
});
const { workspaceTools } = await import("../src/workspace-tools.mjs");
const { saveConfig } = await import("../src/config.mjs");

// The sandbox has no DNS and no external network, so integration tests
// inject both. The lookup answers with a public address for any name that is
// not localhost/127.0.0.1, so unlisted names are classified exactly like a
// real public host; the transport then dials the local test server on the
// port the URL names. `dialed` records the addresses the guard pinned.
function harness() {
  const dialed = [];
  const lookup = async hostname => [{ address: hostname === "localhost" || hostname === "127.0.0.1" ? "127.0.0.1" : "93.184.216.34", family: 4 }];
  const transport = async (url, addresses, { headers }) => {
    dialed.push({ url: url.toString(), addresses: addresses.map(a => a.address) });
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: "127.0.0.1", port: Number(url.port) || 80, path: url.pathname + url.search, method: "GET", headers }, resolve);
      req.on("error", reject);
      req.end();
    });
  };
  const tool = workspaceTools({ urlGuard: { lookup, transport } }).find(t => t.name === "web_fetch");
  return { tool, dialed };
}

async function fakeServer(handler) {
  const server = http.createServer(handler);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return { server, port: server.address().port, origin: `http://127.0.0.1:${server.address().port}`, stop: async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); } };
}

test("web_fetch refuses an unlisted public URL when it cannot ask the user, and never connects", async () => {
  saveConfig({});
  let hits = 0;
  const srv = await fakeServer((_req, res) => { hits++; res.end("secret"); });
  try {
    const { tool, dialed } = harness();
    await assert.rejects(tool.run({ url: `http://unlisted.test:${srv.port}/x` }, {}), err => err.code === "UNAPPROVED");
    assert.equal(dialed.length, 0, "no connection may be opened");
    assert.equal(hits, 0);
  } finally { await srv.stop(); }
});

test("web_fetch allows an allowlisted localhost dev server without prompting", async () => {
  const srv = await fakeServer((req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end(`dev ${req.url}`); });
  saveConfig({ webFetch: { trusted: [`localhost:${srv.port}`] } });
  const { tool, dialed } = harness();
  const questions = [];
  try {
    const text = await tool.run({ url: `http://localhost:${srv.port}/health` }, { hooks: { askUser: async q => { questions.push(q); return "n"; } } });
    assert.match(text, /^Source: http:\/\/localhost:\d+\/health/);
    assert.match(text, /dev \/health/);
    assert.deepEqual(questions, []);
    assert.deepEqual(dialed[0].addresses, ["127.0.0.1"]);
  } finally { await srv.stop(); }
});

test("web_fetch in one-shot -p mode (no hooks.askUser) only fetches allowlisted destinations", async () => {
  const srv = await fakeServer((_req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("allowlisted"); });
  saveConfig({ webFetch: { trusted: [`localhost:${srv.port}`] } });
  const { tool, dialed } = harness();
  try {
    // One-shot execution has no hooks at all: only the allowlist can authorize.
    assert.match(await tool.run({ url: `http://localhost:${srv.port}/` }, {}), /allowlisted/);
    await assert.rejects(tool.run({ url: `http://unlisted.test:${srv.port}/` }, {}), err => err.code === "UNAPPROVED");
    await assert.rejects(tool.run({ url: `http://localhost:${srv.port + 1}/` }, {}), err => err.code === "UNAPPROVED");
    assert.equal(dialed.length, 1);
  } finally { await srv.stop(); }
});

test("web_fetch localOnly permits only trusted loopback and honours limits.localOnly", async () => {
  const srv = await fakeServer((_req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("local"); });
  try {
    saveConfig({ localOnly: true, webFetch: { trusted: [`localhost:${srv.port}`] } });
    const local = harness();
    assert.match(await local.tool.run({ url: `http://localhost:${srv.port}/` }, {}), /local/);
    await assert.rejects(local.tool.run({ url: `http://localhost:${srv.port + 1}/` }, {}), err => err.code === "LOCAL_ONLY");
    await assert.rejects(local.tool.run({ url: `http://unlisted.test:${srv.port}/` }, { hooks: { askUser: async () => "y" } }), err => err.code === "LOCAL_ONLY");

    saveConfig({ localOnly: false, webFetch: { trusted: [`localhost:${srv.port}`] } });
    const limited = harness();
    assert.match(await limited.tool.run({ url: `http://localhost:${srv.port}/` }, { limits: { localOnly: true } }), /local/);
    await assert.rejects(limited.tool.run({ url: `http://localhost:${srv.port + 1}/` }, { limits: { localOnly: true } }), err => err.code === "LOCAL_ONLY");
    await assert.rejects(limited.tool.run({ url: `http://unlisted.test:${srv.port}/` }, { limits: { localOnly: true }, hooks: { askUser: async () => "y" } }), err => err.code === "LOCAL_ONLY");
  } finally { await srv.stop(); }
});

test("web_fetch blocks private redirects and cloud metadata before connecting", async () => {
  const srv = await fakeServer((req, res) => {
    if (req.url === "/to-metadata") { res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }); return res.end(); }
    if (req.url === "/to-private") { res.writeHead(302, { location: "http://10.0.0.5/admin" }); return res.end(); }
    if (req.url === "/to-mapped") { res.writeHead(302, { location: "http://[::ffff:169.254.170.2]/" }); return res.end(); }
    res.end("public page");
  });
  saveConfig({ webFetch: { trusted: [`localhost:${srv.port}`] } });
  const { tool, dialed } = harness();
  try {
    for (const path of ["/to-metadata", "/to-private", "/to-mapped"]) {
      await assert.rejects(tool.run({ url: `http://localhost:${srv.port}${path}` }, {}), err => err.code === (path === "/to-private" ? "PRIVATE_ADDRESS" : "METADATA"));
    }
    await assert.rejects(tool.run({ url: "http://169.254.169.254/" }, {}), err => err.code === "METADATA");
    await assert.rejects(tool.run({ url: "http://metadata.google.internal/computeMetadata/v1/" }, {}), err => err.code === "METADATA");
    // Only the first hop of each request was ever dialled, never the redirect targets.
    assert.ok(dialed.every(d => /\/to-(metadata|private|mapped)$/.test(d.url)), JSON.stringify(dialed));
    assert.ok(dialed.every(d => d.addresses[0] === "127.0.0.1"));
  } finally { await srv.stop(); }
});

test("web_fetch prompts with the full URL for unlisted public destinations and honours denial", async () => {
  const srv = await fakeServer((_req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("approved content"); });
  const url = `http://unlisted.test:${srv.port}/doc?x=1&y=2`;
  saveConfig({});
  const { tool, dialed } = harness();
  const questions = [];
  try {
    const text = await tool.run({ url }, { hooks: { askUser: async q => { questions.push(q); return "y"; } } });
    assert.match(text, /approved content/);
    assert.equal(questions.length, 1);
    assert.ok(questions[0].includes(url), questions[0]);
    assert.deepEqual(dialed[0].addresses, ["93.184.216.34"]);
    await assert.rejects(tool.run({ url }, { hooks: { askUser: async () => "n" } }), err => err.code === "UNAPPROVED");
  } finally { await srv.stop(); }
});

test("web_fetch follows a redirect to another allowlisted public host after re-validating it", async () => {
  const srv = await fakeServer((req, res) => {
    if (req.url === "/start") { res.writeHead(302, { location: `http://second.test:${req.socket.localPort}/next` }); return res.end(); }
    res.writeHead(200, { "content-type": "text/plain" }); res.end("second hop ok");
  });
  saveConfig({ webFetch: { trusted: [`127.0.0.1:${srv.port}`, `second.test:${srv.port}`] } });
  const { tool, dialed } = harness();
  try {
    const text = await tool.run({ url: `http://127.0.0.1:${srv.port}/start` }, {});
    assert.match(text, /second hop ok/);
    assert.deepEqual(dialed.map(d => d.addresses[0]), ["127.0.0.1", "93.184.216.34"]);
  } finally { await srv.stop(); }
});

test("web_fetch refuses embedded credentials and non-HTTP schemes", async () => {
  saveConfig({});
  const { tool, dialed } = harness();
  await assert.rejects(tool.run({ url: "http://user:pw@example.com/" }, {}), err => err.code === "CREDENTIALS");
  await assert.rejects(tool.run({ url: "file:///etc/passwd" }, {}), err => err.code === "BAD_PROTOCOL");
  assert.equal(dialed.length, 0);
});

test("exact port trust survives URL default-port normalization", () => {
  const trusted = parseTrustedDestinations(["localhost:80", "dev.test:443"]);
  assert.equal(isTrustedDestination(new URL("https://localhost/"), trusted), false);
  assert.equal(isTrustedDestination(new URL("https://localhost:80/"), trusted), true);
  assert.equal(isTrustedDestination(new URL("https://dev.test/"), trusted), true);
  assert.equal(isTrustedDestination(new URL("http://dev.test/"), trusted), false);
});

test("unapproved redirect cannot trigger DNS or transport", async () => {
  const { transport, calls } = fakeTransport(() => ({ status: 302, headers: { location: "https://other.test/doc?q=1" } }));
  const asked = [];
  await assert.rejects(guardedFetch("https://8.8.8.8/", {
    trusted: parseTrustedDestinations(["https://8.8.8.8"]), transport,
    lookup: async () => assert.fail("unexpected DNS query"),
    approve: url => { asked.push(url); return false; },
  }), { code: "UNAPPROVED" });
  assert.deepEqual(asked, ["https://other.test/doc?q=1"]);
  assert.equal(calls.length, 1);
});

test("real transport uses pinned answers and checks fresh answers on redirects", async () => {
  let hits = 0, lookups = 0;
  await withServer((_req, res) => {
    hits++;
    res.writeHead(302, { location: "/next" });
    res.end();
  }, async origin => {
    const host = origin.replace("127.0.0.1", "dev.invalid");
    await assert.rejects(guardedFetch(host, {
      trusted: parseTrustedDestinations([host]), localOnly: true,
      lookup: async () => ++lookups === 1 ? [LOCAL] : [{ address: "::ffff:169.254.169.254", family: 6 }],
    }), { code: "METADATA" });
  });
  assert.equal(hits, 1);
  assert.equal(lookups, 2);
});

test("real transport deadline covers stalled response bodies", async () => {
  await withServer((_req, res) => res.write("partial"), async origin => {
    const { body } = await guardedFetch(origin, { trusted: parseTrustedDestinations([origin]), timeoutMs: 150 });
    await assert.rejects(async () => { for await (const chunk of body) assert.ok(chunk); });
  });
});
