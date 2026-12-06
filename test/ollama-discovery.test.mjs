import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { validateBridgeConfig } from "../src/bridge-config.mjs";
import { discoverBridgeModels } from "../src/bridge-discovery.mjs";
import { buildBridgeStartupRegistry } from "../src/bridge-startup.mjs";
import { buildMixedCodexCatalog } from "../src/catalog.mjs";
import { syncBridgeCatalog } from "../src/catalog-sync.mjs";
import { certificationSubjectForModel } from "../src/certification-runner.mjs";
import { recordPassedOllamaVisionCertification } from "../src/model-certification.mjs";
import { OLLAMA_TOOL_PROTOCOL } from "../src/ollama-capabilities.mjs";
import { verifyOllamaModelServer } from "../src/ollama-discovery.mjs";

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
  pinnedShow = show,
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
        case "/api/show": {
          const reply = JSON.parse(options.body).model === upstreamId + ":local" ? show : pinnedShow;
          return reply instanceof Response ? reply : Response.json(reply);
        }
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
    providerBaseUrl: provider.baseUrl,
    displayName: "Gemma",
    contextWindow: model.contextWindow,
    source: "ollama-chat",
    type: "llm",
    reasoningEffort: "none",
    reasoningEfforts: ["none"],
    ollamaThinkByEffort: { none: false },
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

async function discoverThinking(show) {
  const { fetchImpl } = fetchFixture({ version: { version: "0.40.18" }, show });
  return (await discoverBridgeModels({
    config: configFor(), fetchImpl, credentialResolver: noCredential,
  })).models[0];
}

function thinkingCatalog(discovered, options = {}) {
  return buildMixedCodexCatalog({
    bundledCatalog: { models: [{
      slug: "gpt-5.4-mini",
      display_name: "Native model",
      context_window: 128_000,
      max_context_window: 128_000,
    }] },
    discoveredModels: [discovered],
    certifiedModelSlugs: [model.slug],
    efficientFidelityModelSlugs: [model.slug],
    ...options,
  });
}

async function offlineThinkingRegistry(mixedCatalog, config = configFor()) {
  return buildBridgeStartupRegistry({ config, mixedCatalog }, {
    discoverImpl: () => { throw new Error("Ollama is offline"); },
    resolveCapabilitiesImpl: () => assert.fail("startup must not consult Ollama tool receipts"),
  });
}

test("Ollama tools require a reviewed server and show success for the exact immutable local digest", async () => {
  const digest = "a".repeat(64);
  const version = { version: "0.40.18" };
  const tags = { models: [{ ...inventory, digest }] };
  const pinnedDetails = { ...details, thinking: { values: [false, "medium"], default: "medium" } };
  const { fetchImpl, updates } = fetchFixture({ version, tags, pinnedShow: pinnedDetails });
  const result = await discoverBridgeModels({ config: configFor(), fetchImpl, credentialResolver: noCredential });
  assert.deepEqual(updates, [
    ["/api/version", "GET", undefined],
    ["/api/tags", "GET", undefined],
    ["/api/show", "POST", { model: upstreamId + ":local" }],
    ["/api/show", "POST", { model: `sha256:${digest}:local` }],
  ]);
  assert.deepEqual(result.models[0].capabilities, {
    ollamaToolProtocol: OLLAMA_TOOL_PROTOCOL, ollamaModelDigest: `sha256:${digest}`, ollamaVersion: version.version,
  });
  assert.equal(result.models[0].reasoningEffort, "medium");

  const degraded = [
    { version: { version: "0.40.17" } },
    { tags: { models: [{ ...inventory, digest: "digest-canary-invalid" }] } },
    { pinnedShow: Response.json({ error: "private-canary" }, { status: 404 }) },
    { pinnedShow: { ...pinnedDetails, capabilities: ["completion"] } },
    { pinnedShow: { ...pinnedDetails, remote_host: "https://example.invalid" } },
  ];
  for (const overrides of degraded) {
    const fixture = fetchFixture({ version, tags, ...overrides });
    const { models } = await discoverBridgeModels({ config: configFor(), ...fixture, credentialResolver: noCredential });
    assert.deepEqual(models[0].capabilities, {});
  }
});

const visionDetails = { ...details, capabilities: ["completion", "vision", "thinking"] };
const visionVersion = { version: "0.40.18" };
const visionDigest = "c".repeat(64);
const visionTags = { models: [{ ...inventory, digest: visionDigest }] };
const visionIdentity = {
  ollamaModelDigest: `sha256:${visionDigest}`, ollamaVersion: visionVersion.version,
};

async function visionDiscovery(options = {}, config = configFor()) {
  const { fetchImpl, updates } = fetchFixture({
    version: visionVersion, tags: visionTags, show: visionDetails, ...options,
  });
  const discovery = await discoverBridgeModels({ config, fetchImpl, credentialResolver: noCredential });
  return { discovery, updates };
}

test("requires local vision metadata on the tagged model and its exact digest before probing", async (t) => {
  const { discovery, updates } = await visionDiscovery();
  assert.deepEqual(discovery.models[0].ollamaVision, visionIdentity);
  assert.deepEqual(discovery.models[0].capabilities, {});
  assert.deepEqual(updates.at(-1), [
    "/api/show", "POST", { model: `sha256:${visionDigest}:local` },
  ]);
  for (const [label, overrides] of [
    ["old server", { version: { version: "0.40.17" } }],
    ["missing digest", { tags: { models: [inventory] } }],
    ["malformed digest", { tags: { models: [{ ...inventory, digest: "c".repeat(63) }] } }],
    ["digest lookup failure", { pinnedShow: new Response("private-data", { status: 404 }) }],
    ["missing pinned vision", { pinnedShow: { ...visionDetails, capabilities: ["completion"] } }],
    ["missing tagged vision", { show: { ...visionDetails, capabilities: ["completion"] }, pinnedShow: visionDetails }],
    ["remote pinned model", { pinnedShow: { ...visionDetails, remote_host: "https://example.invalid" } }],
    ["unverified pinned context", { pinnedShow: { ...visionDetails, model_info: {} } }],
  ]) {
    await t.test(label, async () => {
      const { discovery: rejected } = await visionDiscovery(overrides);
      assert.equal(rejected.models[0].ollamaVision, undefined);
      assert.deepEqual(rejected.models[0].capabilities, {});
    });
  }
});

test("publishes Ollama image input only after independent certification", async () => {
  const { discovery } = await visionDiscovery();
  const discovered = discovery.models[0];
  const text = thinkingCatalog(discovered).models[1];
  const image = thinkingCatalog(discovered, { visionModelSlugs: [model.slug] }).models[1];
  assert.deepEqual(text.input_modalities, ["text"]);
  assert.deepEqual(image.input_modalities, ["text", "image"]);
  assert.equal(image.comp_hash, text.comp_hash);
  assert.equal(image.supports_image_detail_original, false);
  assert.match(image.base_instructions, /inspect image attachments/u);
  assert.equal(image.base_instructions, image.model_messages.instructions_template);
  assert.equal(image.tool_mode, null);
  assert.equal(image.shell_type, "disabled");
  assert.equal(image.supports_search_tool, false);
  assert.doesNotMatch(JSON.stringify(image), new RegExp(visionDigest, "u"));
  for (const candidate of [
    { ...discovered, ollamaVision: undefined },
    { ...discovered, ollamaVision: { ...visionIdentity, ollamaVersion: "0.40.17" } },
    { ...discovered, providerKind: "lmstudio-responses" },
  ]) {
    const catalog = thinkingCatalog(candidate, { visionModelSlugs: [model.slug] });
    assert.deepEqual(catalog.models[1].input_modalities, ["text"]);
  }
});

test("startup permits only pinned vision probes until catalog and live certification agree", async (t) => {
  const config = configFor();
  const { discovery } = await visionDiscovery({}, config);
  const discovered = discovery.models[0];
  const certified = thinkingCatalog(discovered, { visionModelSlugs: [model.slug] });
  const conservative = thinkingCatalog(discovered);
  const directory = await mkdtemp(path.join(tmpdir(), "pickermux-vision-startup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const certificationPath = path.join(directory, "certifications.json");
  const codexClientVersion = "0.171.0";
  function record(model) {
    const subject = certificationSubjectForModel({ config, model, codexClientVersion });
    return recordPassedOllamaVisionCertification(certificationPath, subject, { vision: true });
  }
  async function startup({ catalog = certified, live = discovered } = {}) {
    const registry = await buildBridgeStartupRegistry({
      config, mixedCatalog: catalog, codexClientVersion, certificationPath,
    }, {
      discoverImpl: async () => ({ models: [live] }),
    });
    return registry.resolve(model.slug);
  }

  const wireModel = `sha256:${visionDigest}:local`;
  const probe = await startup();
  assert.equal(probe.ollamaVisionWireModel, wireModel);
  assert.equal(probe.ollamaVisionCertificationFingerprint, undefined);
  const receipt = await record(discovered);
  const route = await startup();
  assert.equal(route.toolsEnabled, false);
  assert.equal(route.ollamaWireModel, undefined);
  assert.equal(route.ollamaVisionWireModel, wireModel);
  assert.deepEqual(route.ollamaVision, visionIdentity);
  assert.equal(Object.isFrozen(route.ollamaVision), true);
  assert.equal(route.ollamaVisionCertificationFingerprint, receipt.fingerprint);

  const changedProfile = {
    ...discovered,
    reasoningEffort: "high",
    reasoningEfforts: ["none", "high"],
    ollamaThinkByEffort: { none: false, high: true },
  };
  assert.equal((await startup({ catalog: conservative })).ollamaVisionCertificationFingerprint, undefined);
  const changedDigest = `sha256:${"d".repeat(64)}`;
  const staleDigest = await startup({
    live: { ...discovered, ollamaVision: { ...visionIdentity, ollamaModelDigest: changedDigest } },
  });
  assert.equal(staleDigest.ollamaVisionWireModel, changedDigest + ":local");
  assert.equal(staleDigest.ollamaVisionCertificationFingerprint, undefined);
  await record(changedProfile);
  assert.equal((await startup({ live: changedProfile })).ollamaVisionCertificationFingerprint, undefined);
  const offline = (await offlineThinkingRegistry(certified)).resolve(model.slug);
  assert.equal(offline.ollamaVisionWireModel, undefined);
  assert.equal(offline.ollamaVisionCertificationFingerprint, undefined);
});

test("catalog synchronization publishes and removes vision with the current exact grant", async () => {
  const config = configFor();
  const { discovery } = await visionDiscovery({}, config);
  const initialCatalog = thinkingCatalog(discovery.models[0]);
  let published;
  const registryController = { replace(registry) { published = registry; } };
  async function sync(currentCatalog, visionModelSlugs) {
    return syncBridgeCatalog({
      config, currentCatalog, registryController, codexClientVersion: "0.171.0",
      discoverImpl: async () => discovery,
      certificationResolver: async () => ({ certifiedModelSlugs: [], efficientFidelityModelSlugs: [], visionModelSlugs }),
      writeImpl: async (_path, catalog) => { assert.notDeepEqual(catalog, currentCatalog); },
    });
  }
  const added = await sync(initialCatalog, [model.slug]);
  assert.deepEqual(added.catalog.models[1].input_modalities, ["text", "image"]);
  assert.ok(published.resolve(model.slug).ollamaVisionCertificationFingerprint);
  const removed = await sync(added.catalog, []);
  assert.deepEqual(removed.catalog.models[1].input_modalities, ["text"]);
  assert.equal(published.resolve(model.slug).ollamaVisionCertificationFingerprint, undefined);
});

test("Ollama Direct startup requires a current live identity and matching grant, with Tool Search disabled", async () => {
  const config = configFor();
  const digest = "b".repeat(64);
  const fixture = fetchFixture({ version: { version: "0.40.18" }, tags: { models: [{ ...inventory, digest }] } });
  const discovery = await discoverBridgeModels({ config, ...fixture, credentialResolver: noCredential });
  const catalog = thinkingCatalog(discovery.models[0]);
  assert.equal(catalog.models[1].tool_mode, "direct");
  assert.equal(catalog.models[1].shell_type, "unified_exec");
  assert.equal(catalog.models[1].supports_search_tool, false);

  for (const certified of [false, true]) {
    const registry = await buildBridgeStartupRegistry({ config, mixedCatalog: catalog, codexClientVersion: "0.171.0" }, {
      discoverImpl: async () => discovery,
      resolveCapabilitiesImpl: async ({ models }) => {
        assert.deepEqual(models, discovery.models);
        return { certifiedModelSlugs: certified ? [model.slug] : [], efficientFidelityModelSlugs: [model.slug] };
      },
    });
    const route = registry.resolve(model.slug);
    assert.equal(route.toolsEnabled, certified);
    assert.equal(route.clientToolSearchEnabled, false);
    assert.equal(route.ollamaWireModel, `sha256:${digest}:local`);
    assert.equal(typeof route.ollamaCertificationFingerprint, certified ? "string" : "undefined");
  }

  const offline = (await offlineThinkingRegistry(catalog)).resolve(model.slug);
  assert.equal(offline.toolsEnabled, false);
  assert.equal(offline.ollamaWireModel, undefined);

  const unavailableStore = await buildBridgeStartupRegistry({ config, mixedCatalog: catalog, codexClientVersion: "0.171.0" }, {
    discoverImpl: async () => discovery,
    resolveCapabilitiesImpl: async () => { throw new Error("Certification state unavailable"); },
  });
  assert.equal(unavailableStore.resolve(model.slug).ollamaWireModel, undefined);
  assert.equal(unavailableStore.resolve(model.slug).toolsEnabled, false);
  assert.equal(unavailableStore.resolve("gpt-5.4-mini").kind, "native-openai");
});

test("Ollama pinned traffic verifies the same runtime version before inference", async () => {
  for (const runtimeVersion of ["0.40.18", "0.40.19", null]) {
    const fetchImpl = async (url, request) => {
      assert.equal(url, provider.baseUrl + "/api/version");
      assert.equal(request.redirect, "error");
      assert.equal(request.method, "GET");
      return Response.json({ version: runtimeVersion });
    };
    assert.equal(await verifyOllamaModelServer({
      baseUrl: provider.baseUrl, capabilities: { ollamaVersion: "0.40.18" }, fetchImpl,
    }), runtimeVersion === "0.40.18");
  }
});

test("publishes exact Ollama named controls and restores them offline on startup", async () => {
  const discovered = await discoverThinking({
    ...details,
    thinking: { values: [false, "low", "medium", "xhigh"], default: "medium" },
  });
  const expected = { none: false, low: "low", medium: "medium", xhigh: "xhigh" };
  assert.equal(discovered.reasoningEffort, "medium");
  assert.deepEqual(discovered.ollamaThinkByEffort, expected);
  assert.deepEqual(discovered.capabilities, {});
  const catalog = thinkingCatalog(discovered);
  const entry = catalog.models[1];
  assert.equal(entry.default_reasoning_level, "medium");
  assert.deepEqual(entry.supported_reasoning_levels.map(({ effort }) => effort), Object.keys(expected));
  assert.equal(entry.supports_reasoning_effort_updates, false);
  assert.equal(entry.tool_mode, null);
  assert.equal(entry.shell_type, "disabled");
  assert.equal(entry.supports_search_tool, false);
  assert.deepEqual(entry.input_modalities, ["text"]);
  assert.equal(JSON.stringify(catalog).includes(provider.baseUrl), false);

  const registry = await offlineThinkingRegistry(JSON.parse(JSON.stringify(catalog)));
  const route = registry.resolve(model.slug);
  assert.equal(route.reasoningEffort, "medium");
  assert.deepEqual(route.reasoningEfforts, Object.keys(expected));
  assert.deepEqual(route.ollamaThinkByEffort, expected);
  assert.equal(Object.isFrozen(route.ollamaThinkByEffort), true);
  assert.equal(route.toolsEnabled, false);
  assert.equal(route.clientToolSearchEnabled, false);
  assert.equal(route.reasoningEffortMap, undefined);
});

test("publishes the measured Ollama boolean toggle without inventing named levels", async () => {
  const discovered = await discoverThinking({
    ...details,
    thinking: { values: [false, true], default: true },
  });
  const expected = { none: false, high: true };
  assert.deepEqual(discovered.ollamaThinkByEffort, expected);
  assert.equal(discovered.reasoningEffort, "high");
  const catalog = thinkingCatalog(discovered);
  assert.deepEqual(catalog.models[1].supported_reasoning_levels, [
    { effort: "none", description: "No reasoning" },
    { effort: "high", description: "Thinking on (Ollama)" },
  ]);
  const route = (await offlineThinkingRegistry(catalog)).resolve(model.slug);
  assert.deepEqual(route.ollamaThinkByEffort, expected);
  assert.equal(route.reasoningEffort, "high");
});

test("does not claim that Ollama named reasoning can be disabled when false was not advertised", async () => {
  const discovered = await discoverThinking({
    ...details,
    thinking: { values: ["low", "medium", "high"], default: "medium" },
  });
  const catalog = thinkingCatalog(discovered);
  const route = (await offlineThinkingRegistry(catalog)).resolve(model.slug);
  assert.deepEqual(route.reasoningEfforts, ["low", "medium", "high"]);
  assert.deepEqual(route.ollamaThinkByEffort, { low: "low", medium: "medium", high: "high" });
  assert.equal(route.reasoningEffort, "medium");
});

test("keeps legacy or unrecognized Ollama thinking metadata conservative", async () => {
  for (const show of [
    details,
    { ...details, capabilities: ["completion"], thinking: { values: [false, true], default: true } },
    { ...details, thinking: { values: [false, true], default: "high" } },
    { ...details, thinking: { values: [false, "low", "low"], default: "low" } },
    { ...details, thinking: { values: [false, 1], default: false } },
    { ...details, thinking: { values: [false, "ultra", "model-specific"], default: "ultra" } },
  ]) {
    const discovered = await discoverThinking(show);
    assert.deepEqual(discovered.reasoningEfforts, ["none"]);
    assert.deepEqual(discovered.ollamaThinkByEffort, { none: false });
    const catalog = thinkingCatalog(discovered);
    assert.equal(catalog.models[1].default_reasoning_level, "none");
    const route = (await offlineThinkingRegistry(catalog)).resolve(model.slug);
    assert.deepEqual(route.ollamaThinkByEffort, { none: false });
  }
});

test("does not restore Ollama thinking when catalog fields or the configured route changed", async () => {
  const discovered = await discoverThinking({
    ...details,
    thinking: { values: [false, "low", "medium", "xhigh"], default: "medium" },
  });
  const original = thinkingCatalog(discovered);
  for (const edit of [
    (entry) => { entry.comp_hash = "model-bridge-p6-0000000000000000"; },
    (entry) => { entry.default_reasoning_level = "low"; },
    (entry) => { entry.supported_reasoning_levels[1].description = "thinking"; },
    (entry) => { entry.supported_reasoning_levels.push(entry.supported_reasoning_levels[1]); },
    (entry) => { entry.supported_reasoning_levels.reverse(); },
    (entry) => { entry.context_window = 8_192; },
  ]) {
    const edited = JSON.parse(JSON.stringify(original));
    edit(edited.models[1]);
    const route = (await offlineThinkingRegistry(edited)).resolve(model.slug);
    assert.deepEqual(route.ollamaThinkByEffort, { none: false });
  }
  for (const config of [
    configFor({ baseUrl: "http://127.0.0.1:21434" }),
    configFor({ models: [{ ...model, id: "different:4b" }] }),
    configFor({ models: [{ ...model, contextWindow: 8_192 }] }),
  ]) {
    const route = (await offlineThinkingRegistry(original, config)).resolve(model.slug);
    assert.deepEqual(route.ollamaThinkByEffort, { none: false });
    assert.equal(route.toolsEnabled, false);
  }
});
