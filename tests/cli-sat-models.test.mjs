import test from "node:test";
import assert from "node:assert/strict";
import { resolveModel, resolveSatModel } from "../src/config.mjs";
import { buildTools } from "../src/tools.mjs";

const baseConfig = {
  model: "openrouter/openai/gpt-6.3-astra",
  providers: {
    openrouter: { apiKey: "or-test-key" },
  },
  satModels: {
    script: "openrouter/z-ai/glm-5.4",
    hash: "openrouter/qwen/qwen4-max",
    merkle: "openrouter/deepseek/deepseek-v4-pro-0813",
    node: "ollama/gemma4-26b:latest",
  },
};

test("resolveSatModel returns fallbackTarget when satModels entry is absent", () => {
  const fallback = resolveModel({ cliModel: "ollama/gemma4:e4b", config: {} });
  const chosen = resolveSatModel({ satId: "script", config: {}, fallbackTarget: fallback });
  assert.equal(chosen, fallback);
});

test("resolveSatModel resolves each Sat to its configured provider and model", () => {
  const fallback = resolveModel({ config: baseConfig });
  assert.equal(resolveSatModel({ satId: "script", config: baseConfig, fallbackTarget: fallback }).spec, "openrouter/z-ai/glm-5.4");
  assert.equal(resolveSatModel({ satId: "hash", config: baseConfig, fallbackTarget: fallback }).spec, "openrouter/qwen/qwen4-max");
  assert.equal(resolveSatModel({ satId: "merkle", config: baseConfig, fallbackTarget: fallback }).spec, "openrouter/deepseek/deepseek-v4-pro-0813");
  assert.equal(resolveSatModel({ satId: "node", config: baseConfig, fallbackTarget: fallback }).spec, "ollama/gemma4-26b:latest");
});

test("resolveSatModel blocks cloud Sat overrides in localOnly mode while allowing loopback Ollama", () => {
  const fallback = resolveModel({ cliModel: "ollama/gemma4:e4b", config: baseConfig });
  assert.throws(
    () => resolveSatModel({ satId: "script", config: baseConfig, fallbackTarget: fallback, localOnly: true }),
    { code: "LOCAL_ONLY" },
  );
  const localSat = resolveSatModel({ satId: "node", config: baseConfig, fallbackTarget: fallback, localOnly: true });
  assert.equal(localSat.spec, "ollama/gemma4-26b:latest");
});

test("subagent tool routes delegated Sat runs to config.satModels", async () => {
  const rootTarget = resolveModel({ config: baseConfig });
  const agents = [
    { name: "script", description: "coding", body: "Write code" },
    { name: "hash", description: "security", body: "Audit security" },
    { name: "node", description: "research", body: "Inspect chain" },
  ];
  const tools = buildTools(baseConfig, {
    modelRef: { current: rootTarget },
    agents,
    system: "parent system",
    profile: "code",
  });
  const sub = tools.find((t) => t.name === "subagent");
  assert.ok(sub, "subagent tool should be registered");

  const calledModels = [];
  const callModelImpl = async ({ provider, model }) => {
    calledModels.push(`${provider.baseURL}|${model}`);
    return { text: `ok from ${model}`, toolCalls: [] };
  };

  const r1 = await sub.run({ agent: "script", prompt: "fix N-01" }, { callModelImpl, approve: () => true });
  const r2 = await sub.run({ agent: "hash", prompt: "audit N-01" }, { callModelImpl, approve: () => true });
  const r3 = await sub.run({ agent: "node", prompt: "inspect cashu" }, { callModelImpl, approve: () => true });

  assert.match(r1, /z-ai\/glm-5\.4/);
  assert.match(r2, /qwen\/qwen4-max/);
  assert.match(r3, /gemma4-26b:latest/);
  assert.deepEqual(calledModels, [
    "https://openrouter.ai/api/v1|z-ai/glm-5.4",
    "https://openrouter.ai/api/v1|qwen/qwen4-max",
    "http://127.0.0.1:11434/v1|gemma4-26b:latest",
  ]);
});
