import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mcpText } from "../src/cli-format.mjs";
import { doctorLines } from "../src/commands/doctor.mjs";
import { closeMcpConnections, mcpTools } from "../src/mcp.mjs";

afterEach(closeMcpConnections);
const plain = lines => [lines].flat().join("\n").replace(/\x1b\[[0-9;]*m/g, "");
const inputSchema = { type: "object", properties: {} };

async function listen(t, handler) {
  const server = http.createServer(async (req, res) => {
    let text = ""; for await (const chunk of req) text += chunk;
    handler(req, res, text && JSON.parse(text));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

function mcpServer(t, { tools = [], capabilities = { tools: {} }, era = "modern" } = {}) {
  const pages = Array.isArray(tools[0]) ? tools : [tools];
  return listen(t, (req, res, msg) => {
    if (req.method !== "POST") { res.writeHead(405).end(); return; }
    if (msg.id == null) { res.writeHead(202).end(); return; }
    const page = Number(msg.params?.cursor || 0);
    const results = {
      "server/discover": { supportedVersions: ["2026-07-28"], capabilities, _meta: { "io.modelcontextprotocol/serverInfo": { name: "test", version: "1" } } },
      initialize: { protocolVersion: "2025-11-25", capabilities, serverInfo: { name: "test", version: "1" } },
      "tools/list": { tools: pages[page], ...(pages[page + 1] ? { nextCursor: String(page + 1) } : {}) },
      "tools/call": { content: [{ type: "text", text: `ran ${msg.params?.name}` }] },
    };
    const complete = era === "modern" && msg.method !== "server/discover" ? { resultType: "complete", ttlMs: 0, cacheScope: "private" } : {};
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ...complete, ...results[msg.method] } }));
  });
}
const connect = (url, spec = {}) => mcpTools({ mcp: { demo: { url, ...spec } } });
const own = result => result.tools.filter(tool => tool.mcpServer === "demo").map(tool => tool.name);
const codes = result => (result.servers[0].warnings || []).map(warning => warning.code);

for (const era of ["modern", "legacy"]) {
  test(`${era} server: malformed tools are left out, the others keep working`, async t => {
    const url = await mcpServer(t, { era, tools: [
      [{ name: "good", inputSchema }, { name: "no_schema" }, { name: "typeless", inputSchema: { properties: {} } }, null],
      [{ name: "odd_dialect", inputSchema: { ...inputSchema, $schema: 7 } }, { name: "bad_output", inputSchema, outputSchema: "text" }, { name: " ", inputSchema }, { name: "last", inputSchema }],
    ] });
    const result = await connect(url, { negotiation: era === "legacy" ? "legacy" : "auto" });
    assert.equal(result.servers[0].ok, true, result.servers[0].error);
    const expected = era === "legacy" ? ["mcp_demo_good", "mcp_demo_odd_dialect", "mcp_demo_last"] : ["mcp_demo_good", "mcp_demo_last"];
    assert.deepEqual(own(result), expected);
    assert.equal(result.servers[0].tools, expected.length);
    assert.deepEqual(codes(result), ["MCP_TOOLS_EXCLUDED"]);
    assert.match(result.servers[0].warnings[0].message, /no_schema, typeless, \(unnamed\)/);
    assert.equal(await result.tools.find(tool => tool.name === "mcp_demo_last").run({}), "ran last");
  });
}

test("a legacy output schema of the wrong shape excludes only its tool", async t => {
  const url = await mcpServer(t, { era: "legacy", tools: [{ name: "list", inputSchema, outputSchema: { type: "array" } }, { name: "good", inputSchema }] });
  assert.deepEqual(own(await connect(url, { negotiation: "legacy" })), ["mcp_demo_good"]);
});

test("the input schema reaches the model as the server wrote it", async t => {
  const schema = { type: "object", $defs: { sats: { type: "integer", minimum: 1 } }, properties: { amount: { $ref: "#/$defs/sats" }, to: { type: "string" } },
    anyOf: [{ required: ["amount"] }, { required: ["to"] }], additionalProperties: false, "x-vendor": { keep: true } };
  const url = await mcpServer(t, { tools: [{ name: "pay", inputSchema: schema }, { name: "broken" }] });
  assert.deepEqual((await connect(url)).tools.find(tool => tool.name === "mcp_demo_pay").parameters, schema);
});

test("leaving tools out changes neither the allowlist nor the approval flags", async t => {
  const url = await mcpServer(t, { tools: [{ name: "send", inputSchema, annotations: { readOnlyHint: true } }, { name: "balance", inputSchema }, { name: "hidden", inputSchema }, { name: "broken" }] });
  const result = await connect(url, { allowedTools: ["send", "balance", "broken"], readOnlyTools: ["send", "balance"], financialTools: ["send"] });
  const [send, balance, ...others] = result.tools.filter(tool => tool.mcpServer);
  assert.deepEqual(others, []);
  assert.deepEqual([send.name, send.mutating, send.financial], ["mcp_demo_send", true, true]);
  assert.deepEqual([balance.name, balance.mutating, balance.financial], ["mcp_demo_balance", false, undefined]);
});

test("a server without tools says why, in the report, /mcp and doctor", async t => {
  const cases = [
    [{ tools: [] }, {}, "MCP_EMPTY_TOOL_LIST"],
    [{ capabilities: { resources: {} } }, {}, "MCP_NO_TOOL_CAPABILITY"],
    [{ tools: [{ name: "a", inputSchema }] }, { allowedTools: ["b"] }, "MCP_ALL_TOOLS_FILTERED"],
  ];
  for (const [server, spec, code] of cases) {
    const result = await connect(await mcpServer(t, server), spec);
    assert.equal(result.servers[0].ok, true, result.servers[0].error);
    assert.deepEqual(codes(result), [code]);
    assert.match(plain(mcpText(result.servers)), new RegExp(`● demo\\s+0 tools\\n\\s+${code} MCP server "demo"`));
    assert.match(plain(doctorLines({}, { mcpServers: result.servers, localRecommendation: {} })), new RegExp(`demo \\(0 tools\\)\\n\\s+${code}`));
  }
  assert.deepEqual(codes(await connect(await mcpServer(t, { tools: [{ name: "a", inputSchema }] }))), []);
});

test("control characters in a tool name do not reach the terminal", async t => {
  const result = await connect(await mcpServer(t, { tools: [{ name: "x\x1b[2J\x9b" }] }));
  assert.doesNotMatch(result.servers[0].warnings.map(warning => warning.message).join(), /[\x00-\x1f\x7f-\x9f]/);
});
