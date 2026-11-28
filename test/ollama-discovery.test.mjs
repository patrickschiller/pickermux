import assert from "node:assert/strict";
import test from "node:test";

import { validateBridgeConfig } from "../src/bridge-config.mjs";
import { discoverBridgeModels } from "../src/bridge-discovery.mjs";

const upstreamId = "publisher/gemma3:4b";
const model = {
  id: upstreamId,
  slug: "ollama/gemma",
  displayName: "Gemma",
  type: "llm",
  contextWindow: 4_096,
};
const provider = {
  id: "ollama",
  kind: "ollama-chat",
  baseUrl: "http://127.0.0.1:11434",
  allowPrivateNetwork: true,
  models: [model],
};
const inventory = { model: upstreamId, name: upstreamId };
const details = {
  capabilities: ["completion", "vision", "thinking", "tools"],
  model_info: {
    "general.architecture": "gemma3",
    "gemma3.context_length": 32_768,
  },
};

function configFor(overrides = {}) {
  return validateBridgeConfig({ schemaVersion: 2, bridge: {}, providers: [{ ...provider, ...overrides }] });
}

function fetchFixture({
  version = { version: "0.18.1" },
  tags = { models: [inventory] },
  show = details,
} = {}) {
  const updates = [];
  return {
    updates,
    async fetchImpl(url, options) {
      const source = new URL(url);
      assert.equal(source.origin, provider.baseUrl);
      assert.equal(options.redirect, "error");
      assert.ok(options.signal instanceof AbortSignal);
      assert.deepEqual(options.headers, {
        accept: "application/json",
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      });
      updates.push([source.pathname, options.method, options.body && JSON.parse(options.body)]);
      switch (source.pathname) {
        case "/api/version": return Response.json(version);
        case "/api/tags": return Response.json(tags);
        case "/api/show": return show instanceof Response ? show : Response.json(show);
        default: assert.fail("Unexpected Ollama discovery endpoint");
      }
    },
  };
}

const noCredential = () => assert.fail("Discovery attempted to resolve an Ollama credential");

test("accepts exactly configured loopback routes and tagged local model ids", () => {
  const normalized = configFor({ baseUrl: provider.baseUrl + "/" });
  assert.equal(normalized.providers[0].baseUrl, provider.baseUrl);
  assert.deepEqual(normalized.providers[0].models[0], {
    ...model,
    reasoningEffort: "none",
    reasoningEfforts: ["none"],
  });
  assert.deepEqual(validateBridgeConfig(normalized), normalized);
  assert.equal(configFor({ baseUrl: "http://127.0.0.1:25432" }).providers[0].baseUrl, "http://127.0.0.1:25432");
});

test("rejects ambiguous Ollama endpoints, credentials, aliases and capability claims", () => {
  for (const baseUrl of [
    "http://localhost:11434", "http://127.0.0.2:11434", "http://127.1:11434",
    "http://2130706433:11434", "http://[::1]:11434", "http://192.168.1.3:11434",
    "https://127.0.0.1:11434", "http://127.0.0.1:11434/v1", "http://127.0.0.1:11434/api/chat",
    "http://127.0.0.1:11434/sneaky/..", "http://127.0.0.1:11434//",
    "http://127.0.0.1:11434?", "http://127.0.0.1:11434#", "http://name@127.0.0.1:11434",
    "http://127.0.0.1:0", "http://127.0.0.1:65536",
  ]) {
    assert.throws(() => configFor({ baseUrl }), /baseUrl/u, baseUrl);
  }
  for (const override of [
    { credentialEnv: "OLLAMA_TOKEN" }, { credentialKeychain: true }, { allowPrivateNetwork: false },
    { discovery: { mode: "loaded" } }, { models: [] },
    { discovery: { maxModels: 1 }, models: [model, { ...model, id: "second:latest", slug: "ollama/second" }] },
  ]) {
    assert.throws(() => configFor(override));
  }
  for (const id of ["gemma", "gemma:4b:local", "gemma:Cloud", "gemma:4b-CLOUD",
    "gemma:local", "publisher/../gemma:4b", "gemma:4b ", "gemma/latest?thing"]) {
    assert.throws(() => configFor({ models: [{ ...model, id }] }), /explicit tag/u, id);
  }
  for (const partialModel of [
    { contextWindow: undefined }, { contextWindow: 1_023 }, { contextWindow: 262_145 },
    { reasoningEffort: "low" }, { reasoningEfforts: ["high"] }, { type: undefined },
    { slug: "foreign/gemma" },
  ]) {
    assert.throws(() => configFor({ models: [{ ...model, ...partialModel }] }));
  }
});

test("discovers only exact allowlisted tags and verifies local completion and context", async () => {
  const { fetchImpl, updates } = fetchFixture({
    tags: { models: [
      { model: "unlisted:latest" },
      { model: "unlisted:cloud", remote_model: "unlisted", remote_host: "https://provider.example" },
      inventory,
    ] },
  });
  const discovery = await discoverBridgeModels({
    config: configFor(), fetchImpl, credentialResolver: noCredential,
  });

  assert.deepEqual(updates, [
    ["/api/version", "GET", undefined],
    ["/api/tags", "GET", undefined],
    ["/api/show", "POST", { model: upstreamId + ":local" }],
  ]);
  assert.deepEqual(discovery.models, [{
    id: model.slug,
    upstreamId,
    providerId: "ollama",
    providerKind: "ollama-chat",
    displayName: "Gemma",
    contextWindow: model.contextWindow,
    source: "ollama-chat",
    type: "llm",
    reasoningEffort: "none",
    reasoningEfforts: ["none"],
    capabilities: {},
  }]);
  assert.equal(discovery.providers[0].source, "ollama-chat");
});

test("refuses outdated Ollama, wrong-case, duplicated, cloud and embedding routes", async (t) => {
  const failures = [
    ["old Ollama", { version: { version: "0.18.0" } }, /0\.18\.1/u, 1],
    ["old prerelease", { version: { version: "0.18.1-rc1" } }, /0\.18\.1/u, 1],
    ["wrong-case tag", { tags: { models: [{ model: upstreamId.toUpperCase() }] } }, /match exactly one/u, 2],
    ["missing tag", { tags: { models: [] } }, /match exactly one/u, 2],
    ["duplicate tag", { tags: { models: [inventory, inventory] } }, /match exactly one/u, 2],
    ["conflicting aliases", { tags: { models: [{ ...inventory, name: "another:latest" }] } }, /match exactly one/u, 2],
    ["remote in tags", { tags: { models: [{ ...inventory, remote_host: "https://provider.example" }] } }, /match exactly one/u, 2],
    ["remote in show", { show: { ...details, remote_model: "cloud" } }, /local text completion/u, 3],
    ["non-completion model", { show: { ...details, capabilities: ["embedding"] } }, /local text completion/u, 3],
    ["malformed capabilities", { show: { ...details, capabilities: ["completion", 2] } }, /local text completion/u, 3],
    ["unknown context", { show: { ...details, model_info: {} } }, /configured contextWindow/u, 3],
    ["excessive context", { show: { ...details, model_info: { ...details.model_info, "gemma3.context_length": 2_048 } } }, /configured contextWindow/u, 3],
    ["redacted server error", { show: new Response("private value", { status: 403 }) }, /^Ollama model discovery returned HTTP 403$/u, 3],
    ["malformed JSON", { show: new Response("invalid JSON with private value") }, /returned invalid JSON/u, 3],
    ["oversized body", { show: new Response("x".repeat(4 * 1024 * 1024 + 1)) }, /response size limit/u, 3],
  ];
  for (const [label, fixture, pattern, requestCount] of failures) {
    await t.test(label, async () => {
      const { fetchImpl, updates } = fetchFixture(fixture);
      await assert.rejects(discoverBridgeModels({
        config: configFor(), fetchImpl, credentialResolver: noCredential,
      }), (error) => {
        assert.match(error.message, pattern);
        assert.doesNotMatch(error.message, /private value/u);
        return true;
      });
      assert.equal(updates.length, requestCount);
    });
  }
});
