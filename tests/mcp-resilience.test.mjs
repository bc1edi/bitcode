import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { runAgent } from "../src/agent.mjs";
import { mcpText } from "../src/cli-format.mjs";
import { doctorLines } from "../src/commands/doctor.mjs";
import { closeMcpConnections, mcpTools } from "../src/mcp.mjs";
import { refusedMcpTool } from "../src/providers.mjs";
import { createEventBus } from "../src/runtime/events.mjs";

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

test("a refused tool is recognised by its exact name or its position, built-in tools never", () => {
  const tools = [{ name: "read_file" }, { name: "mcp_a_x", mcpServer: "a" }, { name: "mcp_a_xy", mcpServer: "a" }, { name: "mcp_list_resources" }];
  const refused = (message, statusCode = 400) => refusedMcpTool(Object.assign(new Error(message), { statusCode }), tools);
  assert.equal(refused("Invalid schema for function 'mcp_a_xy'"), "mcp_a_xy");
  assert.equal(refused("Invalid schema for function 'mcp_a_x': bad"), "mcp_a_x");
  assert.equal(refused("mcp_a_xy conflicts with mcp_a_x"), "mcp_a_xy");
  assert.equal(refused("Invalid schema for function 'mcp_a_xyz' or my-mcp_a_x"), null);
  assert.equal(refused("tools.2.custom.input_schema: JSON schema is invalid"), "mcp_a_xy");
  assert.equal(refused("Invalid 'tools[1].function.parameters'"), "mcp_a_x");
  assert.equal(refused("tools.0.custom.input_schema: invalid"), null);
  assert.equal(refused("Invalid schema for function 'read_file' at tools[1]"), null);
  assert.equal(refused("Invalid schema for function 'mcp_list_resources'"), null);
  assert.equal(refused("tools.9: invalid"), null);
  assert.equal(refused("context too long"), null);
  assert.equal(refused("mcp_a_x", 500), null);
});

/** A provider that answers 400 while the request offers one of `refuses`, in the words of its API. */
async function provider(t, refuses, { api = "openai" } = {}) {
  const offered = [];
  const baseURL = await listen(t, (_req, res, body) => {
    const names = (body.tools || []).map(tool => tool.function?.name ?? tool.name);
    offered.push(names);
    const bad = names.find(name => refuses.includes(name));
    if (bad) {
      const message = api === "anthropic" ? `tools.${names.indexOf(bad)}.custom.input_schema: JSON schema is invalid` : `Invalid schema for function '${bad}'`;
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message } }));
      return;
    }
    const events = api === "anthropic"
      ? [{ type: "content_block_start", index: 0, content_block: { type: "text" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "done" } }, { type: "message_stop" }]
      : [{ choices: [{ delta: { content: "done" }, finish_reason: "stop" }] }];
    res.writeHead(200, { "content-type": "text/event-stream" }).end(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""));
  });
  return { offered, target: { model: "m", apiKey: "test", provider: { api, baseURL } } };
}
const tool = (name, mcpServer) => ({ name, ...(mcpServer ? { mcpServer } : {}), mutating: false, parameters: inputSchema, run: async () => "ok" });
const ask = (target, tools, options = {}) => runAgent({ target, tools, messages: [{ role: "user", content: "hi" }], ...options });

for (const api of ["openai", "anthropic"]) {
  test(`${api}: a refused MCP tool causes one retry without only that tool`, async t => {
    const { offered, target } = await provider(t, ["mcp_a_x"], { api });
    const refusals = [], events = [], bus = createEventBus();
    bus.subscribe(event => { events.push(event); });
    const tools = [tool("read_file"), tool("mcp_a_xy", "a"), tool("mcp_a_x", "a"), tool("mcp_b_y", "b")];
    assert.equal(await ask(target, tools, { hooks: { onToolRefused: refusal => refusals.push(refusal.tool) }, context: { bus } }), "done");
    assert.deepEqual(offered, [["read_file", "mcp_a_xy", "mcp_a_x", "mcp_b_y"], ["read_file", "mcp_a_xy", "mcp_b_y"]]);
    assert.deepEqual(refusals, ["mcp_a_x"]);
    assert.deepEqual(events.filter(event => event.type === "tool.refused").map(event => event.data.summary), ["mcp_a_x"]);
  });
}

test("a later step does not offer the refused tool again", async () => {
  const offered = [];
  const callModelImpl = async ({ tools }) => {
    const names = tools.map(({ name }) => name); offered.push(names);
    if (names.includes("mcp_a_x")) throw Object.assign(new Error("Invalid schema for function 'mcp_a_x'"), { statusCode: 400 });
    return offered.length === 2 ? { text: "", toolCalls: [{ id: "1", name: "read_file", args: {} }] } : { text: "done", toolCalls: [] };
  };
  assert.equal(await ask({ model: "m" }, [tool("read_file"), tool("mcp_a_x", "a")], { callModelImpl }), "done");
  assert.deepEqual(offered, [["read_file", "mcp_a_x"], ["read_file"], ["read_file"]]);
});

test("a refused built-in tool fails at once and the retries are bounded", async t => {
  const builtIn = await provider(t, ["read_file"]);
  await assert.rejects(ask(builtIn.target, [tool("read_file"), tool("mcp_a_x", "a")]), /HTTP 400.*read_file/);
  assert.equal(builtIn.offered.length, 1);
  const names = ["mcp_a_1", "mcp_a_2", "mcp_a_3", "mcp_a_4", "mcp_a_5"];
  const hostile = await provider(t, names);
  await assert.rejects(ask(hostile.target, names.map(name => tool(name, "a"))), /HTTP 400/);
  assert.equal(hostile.offered.length, 4);
});
