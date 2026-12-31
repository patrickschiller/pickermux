import assert from "node:assert/strict";
import http from "node:http";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { listenBridgeServer } from "../src/bridge-server.mjs";
import { CERTIFICATION_HEADER } from "../src/certification-transport.mjs";
import { OLLAMA_TOOL_PROTOCOL } from "../src/ollama-capabilities.mjs";
import { createResponsesProxy } from "../src/responses-proxy.mjs";
import { createUsageStore } from "../src/usage-store.mjs";

const CAPABILITY = "offline_usage_capability_0123456789_ABCDEFGHIJKLMN";
const INSTANCE = "offline-usage-instance-0123456789";
const usage = { input_tokens: 123, output_tokens: 17, total_tokens: 140 };
const counts = { inputTokens: 123, outputTokens: 17, totalTokens: 140 };

function modelResponse() {
  return {
    id: "private-response-canary", object: "response", status: "completed", usage,
    output: [{
      id: "private-message-canary", type: "message", role: "assistant", status: "completed",
      content: [{ type: "output_text", text: "private-answer-canary", annotations: [] }],
    }],
  };
}

function streamBody(response = modelResponse()) {
  return Buffer.from(`event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response })}\n\n`);
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}

async function close(server) {
  server.closeAllConnections();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  await server.flushTokenUsage?.();
}

function send({ port, path, body, headers = {}, onData }) {
  const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((resolve) => {
    let settled = false;
    let status;
    let responseHeaders;
    const chunks = [];
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve({ status, headers: responseHeaders, body: Buffer.concat(chunks) });
    };
    const request = http.request({
      hostname: "127.0.0.1", port, path,
      method: bytes ? "POST" : "GET",
      headers: bytes ? { "content-type": "application/json", "content-length": bytes.length, ...headers } : headers,
    }, (response) => {
      status = response.statusCode;
      responseHeaders = response.headers;
      response.on("data", (chunk) => { chunks.push(chunk); onData?.(request); });
      response.once("end", finish);
      response.once("error", finish);
      response.once("aborted", finish);
    });
    request.once("error", finish);
    request.end(bytes);
  });
}

async function harness(t, {
  limits, gate = async () => {}, onTokenUsage, tokenUsageStore, ollamaOverrides, ollamaVersion,
} = {}) {
  const fixtures = [];
  const upstreamRequests = [];
  const credentialRequests = [];
  let ollamaVersionChecks = 0;
  const upstream = http.createServer((request, response) => {
    if (request.method === "GET" && request.url === "/api/version") {
      ollamaVersionChecks += 1;
      response.writeHead(200, { "content-type": "application/json" });
      const version = typeof ollamaVersion === "function" ? ollamaVersion(ollamaVersionChecks) : ollamaVersion;
      response.end(JSON.stringify({ version }));
      return;
    }
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.once("end", () => {
      const upstreamRequest = { path: request.url, body: JSON.parse(Buffer.concat(chunks)), headers: request.headers };
      upstreamRequests.push(upstreamRequest);
      const fixture = fixtures.shift();
      if (typeof fixture === "function") return fixture(response, upstreamRequest);
      response.writeHead(fixture?.status ?? 200, fixture?.headers ?? { "content-type": "application/json" });
      response.end(fixture?.body ?? JSON.stringify(modelResponse()));
    });
  });
  const upstreamPort = await listen(upstream);
  t.after(() => close(upstream));
  const baseUrl = `http://127.0.0.1:${upstreamPort}/v1`;
  const route = {
    kind: "external", providerId: "lmstudio", providerKind: "lmstudio-responses",
    slug: "lmstudio/example-model", upstreamModel: "example-model", baseUrl,
    allowPrivateNetwork: true, toolsEnabled: false, model: { contextWindow: 32_768 },
    compactionModelHash: "offline-model-hash-0123456789",
  };
  const ollamaRoute = {
    kind: "external", providerId: "ollama", providerKind: "ollama-chat",
    slug: "ollama/gemma3:4b", upstreamModel: "gemma3:4b", baseUrl: new URL(baseUrl).origin,
    allowPrivateNetwork: true, toolsEnabled: false, model: { contextWindow: 8192 }, ...ollamaOverrides,
  };
  const registry = {
    externalModels: [{ id: route.slug }, { id: ollamaRoute.slug }],
    listModels: () => [],
    resolve(model) {
      if (model === "native-example") return { kind: "native-openai", slug: model };
      if (model === "lmstudio/example-model") return route;
      if (model === ollamaRoute.slug) return ollamaRoute;
      if (model === "remote/example-model") return { ...route, slug: model, providerId: "remote", providerKind: "openai-responses", toolsEnabled: true };
      throw Object.assign(new Error("unknown"), { code: "UNKNOWN_MODEL", statusCode: 400 });
    },
  };
  const options = {
    registry, nativeBaseUrl: baseUrl, nativeSearchModel: "native-example", externalRequestGate: gate, limits,
    credentialResolver: async (requestRoute) => {
      credentialRequests.push(requestRoute.providerId);
      return "provider-secret-canary";
    },
  };
  let server;
  let base;
  if (onTokenUsage) {
    const proxy = createResponsesProxy({ ...options, onTokenUsage });
    server = http.createServer((request, response) => void proxy(request, response, request.url));
    await listen(server);
    base = "";
  } else {
    server = await listenBridgeServer({ ...options, capabilityToken: CAPABILITY, instanceId: INSTANCE, tokenUsageStore });
    base = `/c/${CAPABILITY}`;
  }
  t.after(() => close(server));
  const port = server.address().port;
  return {
    fixtures, upstreamRequests, credentialRequests,
    get ollamaVersionChecks() { return ollamaVersionChecks; },
    close: () => close(server),
    send: (body = {}, options = {}) => send({ port, path: `${base}/v1/responses`, body: { model: "lmstudio/example-model", input: "Hello", ...body }, ...options }),
    health: async () => JSON.parse((await send({ port, path: `${base}/health` })).body).tokenUsage,
    healthSnapshot: async () => JSON.parse((await send({ port, path: `${base}/health` })).body),
    live: (showThinking, options = {}) => send({ port, path: `${base}/ollama-progress`,
      body: { schemaVersion: 1, showThinking }, ...options }),
    performance: async () => JSON.parse((await send({ port, path: `${base}/health` })).body).tokenPerformance,
    compact: (body) => send({ port, path: `${base}/v1/responses/compact`, body }),
    search: (body) => send({ port, path: `${base}/v1/alpha/search`, body }),
  };
}

const OLLAMA_SLUG = "ollama/gemma3:4b";
const OLLAMA_SAMPLE = { inputTokens: 15, outputTokens: 8, totalTokens: 23 };
const OLLAMA_TOOL_DIGEST = "sha256:" + "a".repeat(64);
const OLLAMA_PINNED_MODEL = OLLAMA_TOOL_DIGEST + ":local";
const OLLAMA_DIRECT_FINGERPRINT = "sha256:" + "b".repeat(64);
const OLLAMA_VISION_FINGERPRINT = "sha256:" + "c".repeat(64);
const OLLAMA_VISION_ROUTE = {
  ollamaVisionCertificationFingerprint: OLLAMA_VISION_FINGERPRINT,
  ollamaVisionWireModel: OLLAMA_PINNED_MODEL,
  ollamaVision: { ollamaVersion: "0.40.18", ollamaModelDigest: OLLAMA_TOOL_DIGEST },
};
const IMAGE_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7ioAAAAASUVORK5CYII=";
const IMAGE_TURN = { type: "message", role: "user", content: [
  { type: "input_text", text: "Describe this screenshot. " },
  { type: "input_text", text: '<image name=[Image #1] path="/private-attachment-canary.png">' },
  { type: "input_image", image_url: "data:image/png;base64," + IMAGE_PNG, detail: "auto" },
  { type: "input_text", text: "</image>" },
], internal_chat_message_metadata_passthrough: { content_item_kinds: [
  "user.text", "user.text", "user.image", "user.text",
] } };
const OLLAMA_CERTIFIED_ROUTE = {
  toolsEnabled: true,
  ollamaCertificationFingerprint: OLLAMA_DIRECT_FINGERPRINT,
  ollamaWireModel: OLLAMA_PINNED_MODEL,
  ollamaCapabilities: {
    ollamaToolProtocol: OLLAMA_TOOL_PROTOCOL, ollamaVersion: "0.40.18", ollamaModelDigest: OLLAMA_TOOL_DIGEST,
  },
};

function ollamaReply(content, completion = {}) {
  return {
    model: "gemma3:4b:local", created_at: "2026-01-01T10:00:00.000Z",
    message: { role: "assistant", content }, done: false, ...completion,
  };
}

function ollamaTerminal(content = "", overrides = {}) {
  return ollamaReply(content, {
    done: true, done_reason: "stop", prompt_eval_count: 15, eval_count: 8,
    eval_duration: 200_000_000, load_duration: 800_000_000, prompt_eval_duration: 200_000_000,
    total_duration: 1_200_000_000, ...overrides,
  });
}

function ndjson(...values) {
  return values.map((value) => JSON.stringify(value) + "\n").join("");
}

function responseEvents(body) {
  return body.toString().split("\n").filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
}

async function waitForOllamaPhase(proxy, phase) {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const { progress } = JSON.parse((await proxy.live(true)).body);
    if (progress.request?.phase === phase) return progress.request;
  }
  assert.fail(`Missing Ollama live phase ${phase}`);
}

function unadvertisedOllamaCall(index = 0) {
  return ollamaTerminal("", {
    model: OLLAMA_PINNED_MODEL,
    message: { role: "assistant", content: "", tool_calls: [{
      function: { index, name: "private-unadvertised-canary", arguments: { path: "private-argument-canary" } },
    }] },
  });
}

function codexPageContext(overrides = {}) {
  return {
    type: "function_call_output", namespace: "agent", name: "codex_apps_open_page",
    output: "private-page-canary", ...overrides,
  };
}

test("Ollama live progress is private, prospective and separate from authoritative final usage", async (t) => {
  const proxy = await harness(t);
  const started = Promise.withResolvers();
  const firstFrame = Promise.withResolvers();
  proxy.fixtures.push((response) => started.resolve(response));
  const result = proxy.send({ model: OLLAMA_SLUG, input: "private-prompt-canary", stream: true }, {
    onData: () => firstFrame.resolve(),
  });
  const upstream = await started.promise;
  const health = await proxy.healthSnapshot();
  assert.equal(health.ollamaLiveContractVersion, 1);
  assert.equal(health.ollamaLive, undefined);
  assert.equal((await proxy.live(true, { headers: { origin: "https://browser.invalid" } })).status, 403);
  assert.equal((await proxy.live(true, { path: "/ollama-progress" })).status, 404);
  assert.equal((await proxy.live(true, { path: `/c/${CAPABILITY}/wrong/../ollama-progress` })).status, 404);
  assert.equal((await proxy.live(true, { body: undefined })).status, 405);
  assert.equal((await proxy.live(true, { headers: { "content-encoding": "gzip" } })).status, 415);
  const initial = await proxy.live(false);
  assert.equal(initial.status, 200);
  assert.equal(initial.headers["cache-control"], "no-store");
  const { instanceId, progress } = JSON.parse(initial.body);
  assert.equal(instanceId, INSTANCE);
  assert.equal(progress.activeRequests, 1);
  assert.equal(progress.request.phase, "preparing");
  assert.equal(progress.request.outputTokenEstimate, undefined);

  upstream.writeHead(200, { "content-type": "application/x-ndjson" });
  const think = (thinking) => ollamaReply("", { message: { role: "assistant", content: "", thinking } });
  upstream.write(ndjson(think("before-opt-in-canary")));
  await firstFrame.promise;
  const optIn = JSON.parse((await proxy.live(true)).body).progress.request;
  assert.equal(optIn.phase, "thinking");
  assert.equal(optIn.outputTokenEstimate, 5);
  assert.equal(optIn.thinking, undefined);

  upstream.write(ndjson(think("opt-in-thought-canary"), ollamaReply("visible-answer-canary")));
  let projected;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    projected = JSON.parse((await proxy.live(true)).body).progress.request;
    if (projected.phase === "responding") break;
  }
  assert.equal(projected.phase, "responding");
  assert.equal(projected.outputTokenEstimate, 16);
  assert.equal(projected.thinking, "opt-in-thought-canary");
  assert.doesNotMatch(JSON.stringify(projected), /prompt-canary|visible-answer|model|requestId/u);
  assert.deepEqual((await proxy.health()).providers, []);
  assert.deepEqual((await proxy.performance()).providers, []);
  assert.doesNotMatch((await proxy.live(false)).body.toString(), /canary/u);
  assert.equal(JSON.parse((await proxy.live(true)).body).progress.request.thinking, undefined);

  upstream.end(ndjson(ollamaTerminal()));
  const final = await result;
  assert.equal(final.status, 200);
  assert.match(final.body.toString(), /response\.completed/u);
  assert.doesNotMatch(final.body.toString(), /thought-canary|before-opt-in/u);
  assert.deepEqual(JSON.parse((await proxy.live(true)).body).progress, { schemaVersion: 1, activeRequests: 0, request: null });
  assert.deepEqual((await proxy.health()).providers[0].last, { status: "available", ...OLLAMA_SAMPLE });
  assert.equal((await proxy.performance()).providers[0].generationDurationMs, 200);
  assert.doesNotMatch(JSON.stringify(await proxy.healthSnapshot()), /canary/u);
});

test("Ollama live progress skips nonstreaming and certification traffic and clears an aborted stream", async (t) => {
  const proxy = await harness(t, { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18" });
  const meter = async () => JSON.parse((await proxy.live(true)).body).progress;
  const cases = [
    { streaming: false, response: {}, active: 0 },
    { streaming: true, response: { headers: { [CERTIFICATION_HEADER]: INSTANCE } }, active: 0 },
    { streaming: true, response: { onData: (client) => client.destroy() }, active: 1 },
  ];
  for (const { streaming, response, active } of cases) {
    const started = Promise.withResolvers();
    proxy.fixtures.push((upstream) => started.resolve(upstream));
    const client = proxy.send({ model: OLLAMA_SLUG, stream: streaming }, response);
    const upstream = await started.promise;
    assert.equal((await meter()).activeRequests, active);
    const terminal = ollamaTerminal("answer", { model: OLLAMA_PINNED_MODEL });
    if (active > 0) {
      const upstreamClosed = new Promise((resolve) => upstream.once("close", resolve));
      upstream.writeHead(200, { "content-type": "application/x-ndjson" });
      upstream.write(ndjson(ollamaReply("answer", { model: OLLAMA_PINNED_MODEL })));
      await Promise.all([client, upstreamClosed]);
    } else {
      upstream.writeHead(200, { "content-type": streaming ? "application/x-ndjson" : "application/json" });
      upstream.end(streaming ? ndjson(terminal) : JSON.stringify(terminal));
      assert.equal((await client).status, 200);
    }
    assert.equal((await meter()).activeRequests, 0);
  }
});

test("native Ollama streaming replays only text and records the provider's decode duration", async (t) => {
  const proxy = await harness(t);
  proxy.fixtures.push({
    headers: { "content-type": "application/x-ndjson", "x-provider-detail": "private-header-canary" },
    body: ndjson(ollamaReply("Guten "), ollamaReply("Tag"), ollamaTerminal()),
  });
  const result = await proxy.send({
    model: OLLAMA_SLUG, stream: true, max_output_tokens: 128,
    include: ["reasoning.encrypted_content", "output.encrypted_content"],
    reasoning: { effort: "none", summary: "auto" }, store: false,
    input: [
      { type: "message", role: "developer", content: [{ type: "input_text", text: "Answer briefly." }],
        internal_chat_message_metadata_passthrough: { content_item_kinds: ["conversation"], turn_id: "private-turn-canary" } },
      { type: "message", role: "user", content: [{ type: "input_text", text: "Grüß mich." }] },
    ],
    tools: [{ type: "function", name: "private-tool-canary" }], tool_choice: "auto",
    metadata: { private: "private-metadata-canary" }, client_metadata: { id: "private-client-canary" },
    prompt_cache_key: "private-cache-canary",
  }, { headers: {
    authorization: "Bearer native-secret-canary", cookie: "native-cookie-canary",
    "chatgpt-account-id": "native-account-canary", "x-oai-attestation": "native-attestation-canary",
    "x-codex-session": "native-session-canary", accept: "private-accept-canary",
  } });
  assert.equal(result.status, 200);
  assert.equal(result.headers["content-type"], "text/event-stream");
  assert.equal(result.headers["x-provider-detail"], undefined);
  const events = result.body.toString().split("\n").filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
  assert.deepEqual(events.filter(({ type }) => type === "response.output_text.delta").map(({ delta }) => delta), ["Guten ", "Tag"]);
  const terminal = events.at(-1);
  assert.equal(terminal.type, "response.completed");
  assert.equal(terminal.response.model, OLLAMA_SLUG);
  assert.equal(terminal.response.output[0].content[0].text, "Guten Tag");
  assert.equal(terminal.response.usage.output_tokens, 8);
  assert.doesNotMatch(result.body.toString(), /eval_duration|prompt_eval_count|private-/u);
  assert.equal(proxy.upstreamRequests.length, 1);
  const [request] = proxy.upstreamRequests;
  assert.equal(request.path, "/api/chat");
  assert.deepEqual(request.body, {
    model: "gemma3:4b:local",
    messages: [{ role: "system", content: "Answer briefly." }, { role: "user", content: "Grüß mich." }],
    stream: true, think: false, truncate: false, shift: false,
    options: { num_ctx: 8192, num_predict: 128 },
  });
  assert.equal(request.headers.accept, "application/x-ndjson");
  assert.doesNotMatch(JSON.stringify(request.headers), /canary|authorization|cookie|attestation|chatgpt-account-id|x-codex/u);
  assert.deepEqual(proxy.credentialRequests, []);
  assert.deepEqual((await proxy.health()).providers, [{
    providerId: "ollama", requests: 1, unavailableRequests: 0,
    last: { status: "available", ...OLLAMA_SAMPLE }, totals: OLLAMA_SAMPLE,
  }]);
  assert.deepEqual((await proxy.performance()).providers, [{
    providerId: "ollama", status: "available", ...OLLAMA_SAMPLE, generationDurationMs: 200,
  }]);
});

test("Ollama follow-up turns omit standalone Codex Page context and retain token measurements", async (t) => {
  const proxy = await harness(t);
  const secondUsage = { inputTokens: 21, outputTokens: 9, totalTokens: 30 };
  proxy.fixtures.push(
    { body: JSON.stringify(ollamaTerminal("First answer")) },
    { body: JSON.stringify(ollamaTerminal("Follow-up answer", {
      prompt_eval_count: secondUsage.inputTokens, eval_count: secondUsage.outputTokens, eval_duration: 300_000_000,
    })) },
  );
  const firstTurn = { type: "message", role: "user", content: [{ type: "input_text", text: "First question" }] };
  const first = await proxy.send({ model: OLLAMA_SLUG, input: [firstTurn] });
  assert.equal(first.status, 200);
  const firstOutput = JSON.parse(first.body).output;
  const pageId = "fco_01234567-89ab-4cde-8f01-23456789abcd";
  const followUp = await proxy.send({
    model: OLLAMA_SLUG, tool_choice: "auto",
    input: [
      firstTurn,
      ...firstOutput,
      codexPageContext({
        id: pageId, internal_chat_message_metadata_passthrough: { turn_id: "private-turn-canary" },
      }),
      codexPageContext({ name: "codex_apps_selected_page_part_1_of_1", output: "private-selected-page-canary" }),
      codexPageContext({ name: "codex_apps_selected_page_part_1_of_2" }),
      codexPageContext({ name: "codex_apps_selected_page_part_2_of_2" }),
      { type: "message", role: "user", content: [{ type: "input_text", text: "Follow-up question" }] },
    ],
  });
  assert.equal(followUp.status, 200);
  const result = JSON.parse(followUp.body);
  assert.equal(result.output[0].content[0].text, "Follow-up answer");
  assert.equal(result.usage.input_tokens, secondUsage.inputTokens);
  assert.equal(result.usage.output_tokens, secondUsage.outputTokens);
  assert.equal(result.usage.total_tokens, secondUsage.totalTokens);
  assert.equal(proxy.upstreamRequests.length, 2);
  const request = proxy.upstreamRequests[1];
  assert.equal(request.path, "/api/chat");
  assert.deepEqual(request.body.messages, [
    { role: "user", content: "First question" },
    { role: "assistant", content: "First answer" },
    { role: "user", content: "Follow-up question" },
  ]);
  assert.doesNotMatch(JSON.stringify(request), /canary|codex_apps_|fco_|turn_id/u);
  assert.doesNotMatch(followUp.body.toString(), /canary|codex_apps_|fco_|turn_id/u);
  assert.deepEqual(proxy.credentialRequests, []);
  assert.deepEqual((await proxy.health()).providers, [{
    providerId: "ollama", requests: 2, unavailableRequests: 0,
    last: { status: "available", ...secondUsage }, totals: { inputTokens: 36, outputTokens: 17, totalTokens: 53 },
  }]);
  assert.deepEqual((await proxy.performance()).providers, [{
    providerId: "ollama", status: "available", ...secondUsage, generationDurationMs: 300,
  }]);
});

test("Ollama only ignores exact standalone Page records and still rejects tool replay and forced choices", async (t) => {
  const proxy = await harness(t);
  const page = codexPageContext();
  const user = { type: "message", role: "user", content: "Follow-up question" };
  const rejected = [
    ["real call ID", [codexPageContext({ call_id: "private-call-canary" })]],
    ["null call ID", [codexPageContext({ call_id: null })]],
    ["empty call ID", [codexPageContext({ call_id: "" })]],
    ["different namespace", [codexPageContext({ namespace: "functions" })]],
    ["different name", [codexPageContext({ name: "codex_apps_github_read_canary" })]],
    ["unknown key", [codexPageContext({ unknown: "private-extra-canary" })]],
    ["invalid Page part", [codexPageContext({ name: "codex_apps_selected_page_part_2_of_1" })]],
    ["noncanonical Page part", [codexPageContext({ name: "codex_apps_selected_page_part_1_of_1\n" })]],
    ["invalid output", [codexPageContext({ output: [{ type: "input_text", text: "private-text-canary" }] })]],
    ["invalid ID", [codexPageContext({ id: "fco_01234567-89AB-4CDE-8F01-23456789ABCD" })]],
    ["invalid metadata", [codexPageContext({ internal_chat_message_metadata_passthrough: [] })]],
    ["mixed with a genuine result", [page, {
      type: "function_call_output", call_id: "private-call-canary", output: "private-result-canary",
    }]],
    ["mixed with tool search", [page, { type: "tool_search_output", call_id: "private-search-canary", tools: [] }]],
    ["required tools", [page], { tool_choice: "required" }],
    ["named tool", [page], { tool_choice: { type: "function", name: "private-tool-canary" } }],
    ["LM Studio", [page], { model: "lmstudio/example-model" }],
  ];
  for (const [label, history, extras] of rejected) {
    const result = await proxy.send({ model: OLLAMA_SLUG, input: [...history, user], ...extras });
    assert.equal(result.status, 400, label);
    assert.equal(JSON.parse(result.body).error.code, "UNSUPPORTED_TOOL_CHOICE", label);
    assert.doesNotMatch(result.body.toString(), /canary|codex_apps_|fco_/u, label);
  }
  assert.deepEqual(proxy.upstreamRequests, []);
  assert.deepEqual(proxy.credentialRequests, []);
  assert.deepEqual((await proxy.health()).providers, []);
});

test("certified Ollama accepts a large Codex function inventory and replays an exact result", async (t) => {
  const admitted = [];
  const proxy = await harness(t, {
    gate: async (admission) => admitted.push(admission), ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18",
  });
  proxy.fixtures.push((response, request) => {
    const [tool] = request.body.tools;
    response.writeHead(200, { "content-type": "application/x-ndjson" });
    response.end(ndjson(ollamaReply("", {
      model: OLLAMA_PINNED_MODEL,
      message: { role: "assistant", content: "", tool_calls: [{
        id: "native-call-canary", function: { index: 0, name: tool.function.name, arguments: { filename: "package.json" } },
      }] },
    }), ollamaReply("", {
      model: OLLAMA_PINNED_MODEL,
      message: { role: "assistant", content: "", tool_calls: [{
        id: "discarded-id-canary", function: { index: 1, name: tool.function.name, arguments: { filename: "discarded-argument-canary" } },
      }] },
    }), ollamaTerminal("", { model: OLLAMA_PINNED_MODEL })));
  }, { body: JSON.stringify(ollamaTerminal("Version 0.51.0", { model: OLLAMA_PINNED_MODEL })) });
  const user = { type: "message", role: "user", content: "Read the package version" };
  const tools = [
    { type: "namespace", name: "workspace", tools: [{
      type: "function", name: "read_version", description: "Read a version file",
      parameters: { type: "object", properties: { filename: { type: "string" } }, required: ["filename"] },
    }] },
    { type: "namespace", name: "example_connector", tools: Array.from({ length: 420 }, (_, index) => ({
      type: "function", name: `example_${index}`, parameters: { type: "object", properties: {} },
    })) },
  ];
  const first = await proxy.send({
    model: OLLAMA_SLUG, input: [user], stream: true, tools, tool_choice: "auto", parallel_tool_calls: false,
    request_country: "DE",
  }, { headers: { authorization: "Bearer native-secret-canary", cookie: "native-cookie-canary" } });
  assert.equal(first.status, 200);
  const events = first.body.toString().split("\n").filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
  const call = events.find((event) => event.type === "response.output_item.done" && event.item.type === "function_call").item;
  assert.equal(call.name, "read_version");
  assert.equal(call.namespace, "workspace");
  assert.equal(events.at(-1).response.output.length, 1);
  assert.deepEqual(JSON.parse(call.arguments), { filename: "package.json" });
  assert.equal(events.at(-1).type, "response.completed");
  assert.doesNotMatch(first.body.toString(), /canary|sha256:/u);

  const second = await proxy.send({
    model: OLLAMA_SLUG, input: [user, call, {
      type: "function_call_output", call_id: call.call_id, output: "0.51.0",
    }], tools, tool_choice: "none", parallel_tool_calls: false,
  });
  assert.equal(second.status, 200);
  assert.equal(JSON.parse(second.body).output[0].content[0].text, "Version 0.51.0");
  assert.deepEqual(admitted.map((entry) => entry.requiredDirectFingerprint),
    [OLLAMA_DIRECT_FINGERPRINT, OLLAMA_DIRECT_FINGERPRINT]);
  assert.equal(proxy.ollamaVersionChecks, 2);
  const [generation, replay] = proxy.upstreamRequests;
  assert.equal(generation.body.model, OLLAMA_PINNED_MODEL);
  assert.equal(generation.body.tools.length, 421);
  assert.equal(replay.body.model, OLLAMA_PINNED_MODEL);
  assert.equal(replay.body.tools, undefined);
  assert.equal(replay.body.messages.at(-1).content, "0.51.0");
  assert.equal(replay.body.messages.at(-1).tool_call_id, replay.body.messages.at(-2).tool_calls[0].id);
  assert.doesNotMatch(JSON.stringify(proxy.upstreamRequests), /canary|request_country/u);
  assert.deepEqual(proxy.credentialRequests, []);
  assert.equal((await proxy.health()).providers[0].requests, 2);
  assert.equal((await proxy.performance()).providers[0].generationDurationMs, 200);
});

const largeOllamaTools = [{
  type: "namespace", name: "workspace", tools: [{
    type: "function", name: "read_version", description: "schema-canary".repeat(12_000),
    parameters: { type: "object", properties: { file: { type: "string" } } },
  }],
}];
const directOptions = { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18" };
const pinned = { model: OLLAMA_PINNED_MODEL };
const ndjsonHeaders = { "content-type": "application/x-ndjson" };

test("Short Ollama answers skip optional schemas and never gain tool authority", async (t) => {
  const proxy = await harness(t, directOptions);
  const input = [{ role: "developer", content: "Keep policy." }, { role: "user", content: "Hi" }];
  const request = { model: OLLAMA_SLUG, instructions: "Keep instructions.", input, tools: largeOllamaTools };
  for (const stream of [false, true]) {
    const fixture = (body) => ({ body, headers: stream ? ndjsonHeaders : undefined });
    proxy.fixtures.push(fixture(ndjson(ollamaTerminal("Hello", pinned))), fixture(ndjson(unadvertisedOllamaCall())));
    const result = await proxy.send({ ...request, stream });
    assert.equal(result.status, 200);
    assert.match(result.body.toString(), /Hello/u);
    const rejected = await proxy.send({ ...request, stream });
    assert.equal(rejected.status, 502);
    assert.equal(JSON.parse(rejected.body).error.code, "OLLAMA_TOOL_OUTPUT_UNSUPPORTED");
    assert.doesNotMatch(rejected.body.toString(), /canary/u);
  }
  assert.equal(proxy.upstreamRequests.length, 4);
  for (const { body } of proxy.upstreamRequests) {
    assert.equal(body.tools, undefined);
    assert.equal(body.model, OLLAMA_PINNED_MODEL);
    assert.match(body.messages[0].content, /^Keep instructions\.\n\nKeep policy\./u);
    assert.deepEqual(body.messages.at(-1), input.at(-1));
    assert.doesNotMatch(JSON.stringify(body), /canary/u);
  }
  assert.equal((await proxy.send({ ...request, tools: [...largeOllamaTools, ...largeOllamaTools] })).status, 400);
  assert.equal(proxy.upstreamRequests.length, 4);
});

test("A complete private Ollama signal restores only the validated original tools and rechecks the receipt", async (t) => {
  const admissions = [];
  const proxy = await harness(t, { ...directOptions, gate: async (entry) => admissions.push(entry) });
  for (const stream of [false, true]) {
    const headers = stream ? ndjsonHeaders : undefined;
    const frames = stream ? [ollamaReply(" PICKERMUX_", pinned)] : [];
    proxy.fixtures.push({ headers, body: ndjson(...frames, ollamaTerminal(stream ? "NEEDS_TOOLS" : "PICKERMUX_NEEDS_TOOLS",
      { ...pinned, prompt_eval_count: 111 })) }, (res, { body }) => {
      res.writeHead(200, headers ?? { "content-type": "application/json" });
      res.end(ndjson(ollamaTerminal("", { ...pinned, message: { role: "assistant", content: "", tool_calls: [
        { function: { index: 0, name: body.tools[0].function.name, arguments: { file: "version" } } },
      ] } })));
    });
    const result = await proxy.send({
      model: OLLAMA_SLUG, tools: largeOllamaTools, tool_choice: "auto", stream, input: "Read a version",
    }, { headers: { authorization: "Bearer forbidden-secret", cookie: "forbidden-cookie" } });
    assert.equal(result.status, 200);
    assert.doesNotMatch(result.body.toString(), /PICKERMUX_|canary|sha256:/u);
    const response = stream ? responseEvents(result.body).at(-1).response : JSON.parse(result.body);
    assert.equal(response.output.length, 1);
    assert.equal(response.output[0].name, "read_version");
    assert.equal(response.output[0].namespace, "workspace");
    assert.equal(response.usage.input_tokens, 15);
    const [first, full] = proxy.upstreamRequests.slice(-2);
    assert.equal(first.body.tools, undefined);
    assert.equal(full.body.model, OLLAMA_PINNED_MODEL);
    assert.equal(full.body.tools.length, 1);
    assert.equal(full.body.tools[0].function.description, largeOllamaTools[0].tools[0].description);
    assert.deepEqual(first.body.messages.slice(1), full.body.messages.slice(1));
    assert.doesNotMatch(JSON.stringify(full), /PICKERMUX_|forbidden/u);
    assert.doesNotMatch(JSON.stringify(first), /forbidden|canary/u);
  }
  assert.equal(admissions.length, 6);
  assert.ok(admissions.every((entry) => entry.requiredDirectFingerprint === OLLAMA_DIRECT_FINGERPRINT));
  assert.equal(proxy.ollamaVersionChecks, 4);
  assert.equal((await proxy.health()).providers[0].requests, 2);
});

test("Ollama cannot restore tools after a revoked receipt, changed server or malformed stream", async (t) => {
  for (const reason of ["revoked", "changed", "trailing", "incomplete", "quoted"]) {
    let checks = 0;
    const proxy = await harness(t, {
      ...directOptions,
      gate: async () => { if (++checks === 3 && reason === "revoked") throw new Error("private-canary"); },
      ollamaVersion: (check) => check === 2 && reason === "changed" ? "0.40.19" : "0.40.18",
    });
    const signal = "PICKERMUX_NEEDS_TOOLS";
    const response = ollamaTerminal(reason === "quoted" ? "Example: " + signal : signal, {
      ...pinned, done_reason: reason === "incomplete" ? "length" : "stop",
    });
    proxy.fixtures.push({ headers: ndjsonHeaders, body: ndjson(response) + (reason === "trailing" ? "garbage" : "") });
    const result = await proxy.send({ model: OLLAMA_SLUG, tools: largeOllamaTools, stream: true });
    assert.equal(result.status, { revoked: 503, changed: 503, trailing: 502, incomplete: 200, quoted: 200 }[reason]);
    assert.equal(proxy.upstreamRequests.length, 1);
    assert.equal(proxy.upstreamRequests[0].body.tools, undefined);
    assert.doesNotMatch(result.body.toString(), /canary/u);
  }
});

test("Ollama parser failures are narrowly classified, private and eligible for at most one optional retry", async (t) => {
  const proxy = await harness(t, directOptions);
  const tools = [{ type: "function", name: "read_version", parameters: { type: "object" } }];
  const request = { model: OLLAMA_SLUG, tools, stream: true };
  const unknown = { error: "tool 'private-canary' not found" };
  const unfinished = { error: "nemochonk: the response ended inside a tool call" };
  for (const [frame, status, expected, attempts] of [
    [unknown, 200, "OLLAMA_PARSER_UNKNOWN_TOOL", 2],
    [unknown, 500, "OLLAMA_PARSER_UNKNOWN_TOOL", 2],
    [unfinished, 200, "OLLAMA_PARSER_INCOMPLETE_CALL", 1],
    [unfinished, 500, "OLLAMA_PARSER_INCOMPLETE_CALL", 1],
    [{ error: "tool 'read_version' not found" }, 200, "OLLAMA_GENERATION_FAILED", 1],
    [{ ...unknown, status: 401 }, 200, "OLLAMA_GENERATION_FAILED", 1],
    [{ error: unknown.error + " extra" }, 200, "OLLAMA_GENERATION_FAILED", 1],
    [{ ...unknown, secret: "private-canary" }, 500, "UPSTREAM_RESPONSE_ERROR", 1],
    [{ error: "x".repeat(4096) }, 500, "UPSTREAM_RESPONSE_ERROR", 1],
    [ollamaTerminal("private-canary", pinned), 500, "UPSTREAM_RESPONSE_ERROR", 1],
  ]) {
    const fixture = status === 500 ? { status, body: ndjson(frame) }
      : { headers: ndjsonHeaders, body: ndjson(ollamaReply("private-canary", pinned), frame) };
    const before = proxy.upstreamRequests.length;
    proxy.fixtures.push(...Array(attempts).fill(fixture));
    const result = await proxy.send(request);
    assert.equal(result.status, 502);
    assert.equal(JSON.parse(result.body).error.code, expected);
    assert.equal(proxy.upstreamRequests.length - before, attempts);
    assert.doesNotMatch(result.body.toString(), /canary|nemochonk/u);
  }
  proxy.fixtures.push({ body: ndjson(unknown) }, { body: ndjson(ollamaTerminal("Done", pinned)) });
  const result = await proxy.send({ ...request, stream: false });
  assert.equal(result.status, 200);
  assert.match(result.body.toString(), /Done/u);
  assert.doesNotMatch(JSON.stringify(proxy.upstreamRequests), /canary/u);
});

test("Ollama parser errors cannot retry probes, required calls or published streams", async (t) => {
  const proxy = await harness(t, directOptions);
  const failure = { error: "tool 'private-canary' not found" };
  for (const [tool_choice, headers] of [["auto", { [CERTIFICATION_HEADER]: INSTANCE }], ["required", {}]]) {
    proxy.fixtures.push({ status: 500, body: ndjson(failure) });
    const result = await proxy.send({ model: OLLAMA_SLUG, tools: largeOllamaTools, tool_choice }, { headers });
    assert.equal(result.status, 502);
    assert.equal(JSON.parse(result.body).error.code, "OLLAMA_PARSER_UNKNOWN_TOOL");
    assert.equal(proxy.upstreamRequests.at(-1).body.tools.length, 1);
  }
  proxy.fixtures.push((res) => {
    res.writeHead(200, ndjsonHeaders);
    res.write(ndjson(ollamaReply("x".repeat(65_537), pinned)));
    setTimeout(() => res.end(ndjson(failure)), 20);
  });
  const result = await proxy.send({
    model: OLLAMA_SLUG, stream: true, tools: [{ type: "function", name: "test", parameters: { type: "object" } }],
  });
  const last = responseEvents(result.body).at(-1);
  assert.equal(last.type, "response.failed");
  assert.equal(last.response.error.code, "OLLAMA_PARSER_UNKNOWN_TOOL");
  assert.equal(last.response.error.message.split("OLLAMA_PARSER_UNKNOWN_TOOL").length, 2);
  assert.doesNotMatch(result.body.toString(), /canary/u);
  assert.equal(proxy.upstreamRequests.length, 3);
});

test("Ollama retries an unadvertised optional call before output and publishes only the replacement", async (t) => {
  const proxy = await harness(t, {
    ollamaOverrides: {
      ...OLLAMA_CERTIFIED_ROUTE,
      reasoningEffort: "none", reasoningEfforts: ["none", "high"],
      ollamaThinkByEffort: { none: false, high: true },
    },
    ollamaVersion: "0.40.18",
  });
  const tools = [{ type: "namespace", name: "workspace", tools: [{
    type: "function", name: "read_version", parameters: { type: "object", properties: {} },
  }] }];
  const call = (index, name, filename) => ({
    id: `provider-call-canary-${index}`, function: { index, name, arguments: { filename } },
  });
  for (const [stream, tool_choice] of [[true, "auto"], [false, undefined]]) {
    const reply = (response, calls, counts = {}) => {
      response.writeHead(200, { "content-type": stream ? "application/x-ndjson" : "application/json" });
      response.end(ndjson(ollamaTerminal("", {
        model: OLLAMA_PINNED_MODEL, ...counts,
        message: { role: "assistant", content: "", tool_calls: calls },
      })));
    };
    proxy.fixtures.push((response, { body }) => {
      const offered = body.tools[0].function.name;
      const rejected = call(stream ? 1 : 0, "private-unadvertised-canary", "rejected-argument-canary");
      reply(response, stream ? [call(0, offered, "discarded-argument-canary"), rejected] : [rejected], {
        prompt_eval_count: 111, eval_count: 55, eval_duration: 900_000_000,
      });
    }, (response, { body }) => reply(response, [call(0, body.tools[0].function.name, "package.json")]));

    const before = proxy.upstreamRequests.length;
    const result = await proxy.send({
      model: OLLAMA_SLUG, stream, tools, tool_choice, parallel_tool_calls: false,
      instructions: "Use the version file.", reasoning: { effort: "high" }, max_output_tokens: 300,
    }, { headers: { authorization: "Bearer native-secret-canary", cookie: "native-cookie-canary" } });
    assert.equal(result.status, 200);
    const text = result.body.toString();
    let projected;
    if (stream) {
      const events = text.split("\n").filter((line) => line.startsWith("data: "))
        .map((line) => JSON.parse(line.slice(6)));
      assert.equal(events.at(-1).type, "response.completed");
      assert.equal(events.filter(({ type }) => type === "response.created").length, 1);
      assert.equal(events.filter(({ type }) => type === "response.output_item.added").length, 1);
      projected = events.at(-1).response;
    } else {
      projected = JSON.parse(text);
    }
    assert.equal(projected.status, "completed");
    assert.equal(projected.output.length, 1);
    const [item] = projected.output;
    assert.equal(item.type, "function_call");
    assert.equal(item.name, "read_version");
    assert.equal(item.namespace, "workspace");
    assert.deepEqual(JSON.parse(item.arguments), { filename: "package.json" });
    assert.equal(projected.usage.total_tokens, OLLAMA_SAMPLE.totalTokens);
    assert.doesNotMatch(text, /canary|sha256:/u);

    assert.equal(proxy.upstreamRequests.length, before + 2);
    const [original, retry] = proxy.upstreamRequests.slice(before);
    const { messages: originalMessages, ...originalSettings } = original.body;
    const { messages: retryMessages, ...retrySettings } = retry.body;
    assert.deepEqual(retrySettings, originalSettings);
    assert.equal(retrySettings.model, OLLAMA_PINNED_MODEL);
    assert.equal(retrySettings.think, true);
    assert.deepEqual(retryMessages.slice(1), originalMessages.slice(1));
    assert.equal(retryMessages[0].role, "system");
    assert.match(retryMessages[0].content, /Use the version file\./u);
    assert.notEqual(retryMessages[0].content, originalMessages[0].content);
    assert.match(retryMessages[0].content, /\bexact\b/iu);
    assert.equal(retry.path, original.path);
    assert.equal(retry.headers["content-length"], String(Buffer.byteLength(JSON.stringify(retry.body))));
    assert.doesNotMatch(JSON.stringify([original, retry]), /canary/u);
  }
  assert.deepEqual(proxy.credentialRequests, []);
  const [usage] = (await proxy.health()).providers;
  assert.equal(usage.requests, 2);
  assert.equal(usage.unavailableRequests, 0);
  assert.deepEqual(usage.totals, { inputTokens: 30, outputTokens: 16, totalTokens: 46 });
  assert.equal((await proxy.performance()).providers[0].generationDurationMs, 200);
});

test("Ollama can retry after private thinking, staged text, and a withheld tool call", { timeout: 5_000 }, async (t) => {
  const admissions = [];
  const proxy = await harness(t, {
    ollamaOverrides: {
      ...OLLAMA_CERTIFIED_ROUTE,
      reasoningEffort: "high", reasoningEfforts: ["none", "high"],
      ollamaThinkByEffort: { none: false, high: true },
    },
    ollamaVersion: "0.40.18",
    gate: async (admission) => { admissions.push(admission); },
  });
  const tools = [{ type: "function", name: "read_version", parameters: { type: "object" } }];
  const firstAttempt = Promise.withResolvers();
  const replacementText = "The version was verified.";
  proxy.fixtures.push((response, { body }) => firstAttempt.resolve({ response, offered: body.tools[0].function.name }), {
    headers: { "content-type": "application/x-ndjson" },
    body: ndjson(
      ollamaReply(replacementText, { model: OLLAMA_PINNED_MODEL }),
      ollamaTerminal("", { model: OLLAMA_PINNED_MODEL }),
    ),
  });
  assert.equal((await proxy.live(true)).status, 200);
  let publicChunks = 0;
  const pending = proxy.send({
    model: OLLAMA_SLUG, stream: true, tools, tool_choice: "auto",
    instructions: "Read the version using an offered function.", reasoning: { effort: "high" },
  }, { onData: () => { publicChunks += 1; } });
  const { response: upstream, offered } = await firstAttempt.promise;
  upstream.writeHead(200, { "content-type": "application/x-ndjson" });
  upstream.write(ndjson(ollamaReply("", { model: OLLAMA_PINNED_MODEL })));
  upstream.write(ndjson(ollamaReply("", {
    model: OLLAMA_PINNED_MODEL,
    message: { role: "assistant", content: "", thinking: "private-retry-thought-canary" },
  })));
  assert.equal((await waitForOllamaPhase(proxy, "thinking")).thinking, "private-retry-thought-canary");
  upstream.write(ndjson(ollamaReply("provisional-answer-canary", { model: OLLAMA_PINNED_MODEL })));
  assert.equal((await waitForOllamaPhase(proxy, "responding")).thinking, "private-retry-thought-canary");
  assert.equal(publicChunks, 0);
  upstream.write(ndjson(ollamaReply("", {
    model: OLLAMA_PINNED_MODEL,
    message: { role: "assistant", content: "", tool_calls: [{
      id: "withheld-tool-id-canary", function: { index: 0, name: offered, arguments: {} },
    }] },
  })));
  // The progress observations prove the bridge processed each frame while
  // the upstream remained open and before seeing the rejected second call.
  assert.equal((await waitForOllamaPhase(proxy, "tool_call")).thinking, "private-retry-thought-canary");
  assert.equal(publicChunks, 0);
  upstream.end(ndjson(unadvertisedOllamaCall(1)));

  const result = await pending;
  assert.equal(result.status, 200);
  const events = responseEvents(result.body);
  assert.equal(events.filter(({ type }) => type === "response.created").length, 1);
  assert.equal(events.at(-1).type, "response.completed");
  assert.deepEqual(events.filter(({ type }) => type === "response.output_text.delta")
    .map(({ delta }) => delta), [replacementText]);
  assert.equal(events.at(-1).response.output.length, 1);
  assert.equal(events.at(-1).response.output[0].type, "message");
  assert.doesNotMatch(result.body.toString(), /canary|function_call|OLLAMA_TOOL_CALL_NOT_ADVERTISED/u);
  assert.equal(proxy.upstreamRequests.length, 2);
  assert.equal(proxy.ollamaVersionChecks, 2);
  const [original, retry] = proxy.upstreamRequests;
  assert.ok([original, retry].every(({ path, body }) =>
    path === "/api/chat" && body.model === OLLAMA_PINNED_MODEL && body.stream && body.think === true));
  assert.deepEqual(retry.body.tools, original.body.tools);
  assert.deepEqual(retry.body.messages.slice(1), original.body.messages.slice(1));
  assert.doesNotMatch(JSON.stringify(retry), /canary/u);
  assert.equal(admissions.length, 3);
  assert.ok(admissions.every(({ requiredDirectFingerprint }) => requiredDirectFingerprint === OLLAMA_DIRECT_FINGERPRINT));
  assert.deepEqual(proxy.credentialRequests, []);
  const [usage] = (await proxy.health()).providers;
  assert.equal(usage.requests, 1);
  assert.deepEqual(usage.last, { status: "available", ...OLLAMA_SAMPLE });
  assert.equal(JSON.parse((await proxy.live(true)).body).progress.activeRequests, 0);
});

test("Ollama publishes a complete staged answer once from a clean stream", { timeout: 5_000 }, async (t) => {
  const proxy = await harness(t, { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18" });
  const tools = [{ type: "function", name: "read_version", parameters: { type: "object" } }];
  const started = Promise.withResolvers();
  const preamble = "The version is ";
  const ending = "ready.";
  let publicChunks = 0;
  proxy.fixtures.push((response) => started.resolve(response));
  const pending = proxy.send({ model: OLLAMA_SLUG, stream: true, tools }, {
    onData: () => { publicChunks += 1; },
  });
  const upstream = await started.promise;
  upstream.writeHead(200, { "content-type": "application/x-ndjson" });
  upstream.write(ndjson(ollamaReply(preamble, { model: OLLAMA_PINNED_MODEL })));
  await waitForOllamaPhase(proxy, "responding");
  assert.equal(publicChunks, 0);
  upstream.end(ndjson(ollamaTerminal(ending, { model: OLLAMA_PINNED_MODEL })));

  const result = await pending;
  assert.equal(result.status, 200);
  const events = responseEvents(result.body);
  assert.deepEqual(events.filter(({ type }) => type === "response.output_text.delta")
    .map(({ delta }) => delta).join(""), preamble + ending);
  assert.equal(events.filter(({ type }) => type === "response.created").length, 1);
  assert.equal(events.at(-1).type, "response.completed");
  assert.equal(events.at(-1).response.output[0].content[0].text, preamble + ending);
  assert.equal(events.at(-1).response.usage.total_tokens, OLLAMA_SAMPLE.totalTokens);
  assert.equal(proxy.upstreamRequests.length, 1);
  assert.equal(proxy.ollamaVersionChecks, 1);
});

test("Ollama reports a later unadvertised call without retry after text was sent", { timeout: 5_000 }, async (t) => {
  const boundedPrefix = "é".repeat(32_768);
  assert.equal(Buffer.byteLength(boundedPrefix), 64 * 1024);
  for (const [label, toolChoice, prefix, overflow] of [
    ["optional call after crossing the UTF-8 staging limit", "auto", boundedPrefix, "."],
    ["required call with a short preamble", "required", "I will check the version."],
  ]) {
    await t.test(label, async (t) => {
      const proxy = await harness(t, { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18" });
      const tools = [{ type: "function", name: "read_version", parameters: { type: "object" } }];
      const firstAttempt = Promise.withResolvers();
      const publicFrame = Promise.withResolvers();
      let publicChunks = 0;
      proxy.fixtures.push((response) => firstAttempt.resolve(response));
      const pending = proxy.send({ model: OLLAMA_SLUG, stream: true, tools, tool_choice: toolChoice }, {
        onData: () => {
          publicChunks += 1;
          publicFrame.resolve();
        },
      });
      const upstream = await firstAttempt.promise;
      upstream.writeHead(200, { "content-type": "application/x-ndjson" });
      upstream.write(ndjson(ollamaReply(prefix, { model: OLLAMA_PINNED_MODEL })));
      if (overflow !== undefined) {
        await waitForOllamaPhase(proxy, "responding");
        assert.equal(publicChunks, 0);
        upstream.write(ndjson(ollamaReply(overflow, { model: OLLAMA_PINNED_MODEL })));
      }
      await publicFrame.promise;
      upstream.end(ndjson(unadvertisedOllamaCall()));

      const result = await pending;
      assert.equal(result.status, 200);
      const events = responseEvents(result.body);
      assert.equal(events.filter(({ type }) => type === "response.output_text.delta")
        .map(({ delta }) => delta).join(""), prefix + (overflow ?? ""));
      assert.equal(events.filter(({ type }) => type === "response.created").length, 1);
      assert.equal(events.at(-1).type, "response.failed");
      assert.equal(events.at(-1).response.error.code, "OLLAMA_TOOL_CALL_NOT_ADVERTISED");
      assert.doesNotMatch(result.body.toString(), /canary|function_call|response\.completed/u);
      assert.equal(proxy.upstreamRequests.length, 1);
      assert.equal(proxy.ollamaVersionChecks, 1);
    });
  }
});

test("Ollama still rejects strict and repeated unadvertised calls", async (t) => {
  const proxy = await harness(t, { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18" });
  const tools = [{ type: "function", name: "read_version", parameters: { type: "object", properties: {} } }];
  const unadvertised = { body: JSON.stringify(unadvertisedOllamaCall()) };
  for (const [tool_choice, headers, attempts] of [
    ["required", {}, 1],
    [{ type: "function", name: "read_version" }, {}, 1],
    ["auto", { [CERTIFICATION_HEADER]: INSTANCE }, 1],
    ["auto", {}, 2],
  ]) {
    const before = proxy.upstreamRequests.length;
    proxy.fixtures.push(...Array(attempts).fill(unadvertised));
    const result = await proxy.send({ model: OLLAMA_SLUG, tools, tool_choice }, { headers });
    assert.equal(result.status, 502);
    assert.equal(JSON.parse(result.body).error.code, "OLLAMA_TOOL_CALL_NOT_ADVERTISED");
    assert.doesNotMatch(result.body.toString(), /canary|function_call/u);
    assert.equal(proxy.upstreamRequests.length, before + attempts);
    assert.equal(proxy.fixtures.length, 0);
  }
  const [usage] = (await proxy.health()).providers;
  assert.equal(usage.requests, 3);
  assert.equal(usage.unavailableRequests, 3);
  assert.deepEqual(usage.totals, { inputTokens: 0, outputTokens: 0, totalTokens: 0 });
});

test("Ollama rechecks the certified version before retrying an unadvertised tool", async (t) => {
  const proxy = await harness(t, {
    ollamaOverrides: OLLAMA_CERTIFIED_ROUTE,
    ollamaVersion: (check) => check === 1 ? "0.40.18" : "0.40.19",
  });
  proxy.fixtures.push({ body: JSON.stringify(unadvertisedOllamaCall()) });
  const result = await proxy.send({
    model: OLLAMA_SLUG, tools: [{ type: "function", name: "read_version", parameters: { type: "object" } }],
  });
  assert.equal(result.status, 503);
  assert.equal(JSON.parse(result.body).error.code, "OLLAMA_TOOL_IDENTITY_CHANGED");
  assert.doesNotMatch(result.body.toString(), /canary/u);
  assert.equal(proxy.ollamaVersionChecks, 2);
  assert.equal(proxy.upstreamRequests.length, 1);
  const [usage] = (await proxy.health()).providers;
  assert.equal(usage.requests, 1);
  assert.equal(usage.unavailableRequests, 1);
});

test("Ollama retries an optional call with an attachment only under both current receipts", async (t) => {
  for (const [label, revokedAt] of [
    ["both receipts remain valid", undefined],
    ["vision receipt revoked before rechecking identity", 2],
    ["vision receipt revoked while rechecking identity", 3],
  ]) {
    await t.test(label, async (t) => {
      const admissions = [];
      const proxy = await harness(t, {
        ollamaOverrides: { ...OLLAMA_CERTIFIED_ROUTE, ...OLLAMA_VISION_ROUTE },
        ollamaVersion: "0.40.18",
        gate: async (admission) => {
          admissions.push(admission);
          if (admissions.length === revokedAt) throw new Error("private-receipt-canary");
        },
      });
      proxy.fixtures.push({ body: JSON.stringify(unadvertisedOllamaCall()) });
      if (revokedAt === undefined) {
        proxy.fixtures.push({ body: JSON.stringify(ollamaTerminal("A screenshot.", { model: OLLAMA_PINNED_MODEL })) });
      }
      const result = await proxy.send({
        model: OLLAMA_SLUG, input: [IMAGE_TURN],
        tools: [{ type: "function", name: "read_version", parameters: { type: "object" } }],
      }, { headers: { authorization: "Bearer native-secret-canary", cookie: "native-cookie-canary" } });

      assert.equal(admissions.length, revokedAt ?? 3);
      for (const admission of admissions) assert.deepEqual(admission, {
        publicModelId: OLLAMA_SLUG,
        certificationRequest: false,
        requiresDirectReceipt: true,
        requiredDirectFingerprint: OLLAMA_DIRECT_FINGERPRINT,
        requiresVisionReceipt: true,
        requiredVisionFingerprint: OLLAMA_VISION_FINGERPRINT,
        requiresEfficientFidelityReceipt: false,
      });
      assert.equal(proxy.ollamaVersionChecks, revokedAt === 2 ? 1 : 2);
      assert.deepEqual(proxy.credentialRequests, []);
      assert.doesNotMatch(result.body.toString(), /canary/u);
      assert.doesNotMatch(JSON.stringify(proxy.upstreamRequests), /canary/u);
      if (revokedAt === undefined) {
        assert.equal(result.status, 200);
        assert.equal(JSON.parse(result.body).output[0].content[0].text, "A screenshot.");
        assert.equal(proxy.upstreamRequests.length, 2);
        const [original, retry] = proxy.upstreamRequests;
        assert.equal(retry.path, "/api/chat");
        assert.equal(retry.body.model, OLLAMA_PINNED_MODEL);
        assert.deepEqual(retry.body.messages.slice(1), original.body.messages.slice(1));
        assert.deepEqual(retry.body.messages.at(-1).images, [IMAGE_PNG]);
      } else {
        assert.equal(result.status, 503);
        assert.equal(JSON.parse(result.body).error.code, "MODEL_CERTIFICATION_PENDING");
        assert.equal(proxy.upstreamRequests.length, 1);
      }
    });
  }
});

test("Ollama tool recovery shares the original generation deadline", async (t) => {
  const proxy = await harness(t, {
    ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18",
    limits: { upstreamTotalTimeoutMs: 800 },
  });
  // Each response is within the budget by itself. Together they exceed it.
  for (const body of [unadvertisedOllamaCall(), ollamaTerminal("Replacement", { model: OLLAMA_PINNED_MODEL })]) {
    proxy.fixtures.push((response) => {
      response.writeHead(200, { "content-type": "application/json" });
      const timer = setTimeout(() => response.end(JSON.stringify(body)), 500);
      response.once("close", () => clearTimeout(timer));
    });
  }
  const result = await proxy.send({
    model: OLLAMA_SLUG, tools: [{ type: "function", name: "read_version", parameters: { type: "object" } }],
  });
  assert.equal(result.status, 504);
  assert.equal(JSON.parse(result.body).error.code, "UPSTREAM_TOTAL_TIMEOUT");
  assert.equal(proxy.upstreamRequests.length, 2);
  const [usage] = (await proxy.health()).providers;
  assert.equal(usage.requests, 1);
  assert.equal(usage.unavailableRequests, 1);
});

test("Ollama rejects an opaque prior compaction without contacting the provider", async (t) => {
  const proxy = await harness(t, { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18" });
  const user = { type: "message", role: "user", content: "Continue the task" };
  const request = {
    model: OLLAMA_SLUG,
    stream: true,
    tools: [{ type: "function", name: "read_demo", parameters: { type: "object", properties: {} } }],
  };
  const checkpoint = {
    type: "compaction",
    id: "private-checkpoint-id-canary",
    encrypted_content: "private-opaque-ciphertext-canary",
    internal_chat_message_metadata_passthrough: { turn_id: "private-turn-id-canary" },
  };
  const rejected = await proxy.send({ ...request, input: [user, checkpoint, user] });
  assert.equal(rejected.status, 400);
  const { error } = JSON.parse(rejected.body);
  assert.equal(error.code, "OLLAMA_COMPACTED_HISTORY_UNSUPPORTED");
  assert.match(error.message, /new (?:chat|conversation|task)/iu);
  assert.doesNotMatch(rejected.body.toString(), /canary/u);
  assert.equal(proxy.ollamaVersionChecks, 0);
  assert.deepEqual(proxy.upstreamRequests, []);
  assert.deepEqual(proxy.credentialRequests, []);

  proxy.fixtures.push({
    headers: { "content-type": "application/x-ndjson" },
    body: ndjson(ollamaTerminal("Ready", { model: OLLAMA_PINNED_MODEL })),
  });
  const fresh = await proxy.send({ ...request, input: [user] });
  assert.equal(fresh.status, 200);
  assert.match(fresh.body.toString(), /event: response\.completed/u);
  assert.equal(proxy.ollamaVersionChecks, 1);
  assert.equal(proxy.upstreamRequests.length, 1);
  assert.doesNotMatch(JSON.stringify(proxy.upstreamRequests), /canary/u);
});

test("Ollama returns only a fixed argument diagnostic when a stream fails before output", async (t) => {
  const proxy = await harness(t, { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18" });
  const headers = { "content-type": "application/x-ndjson" };
  const privateValue = "private-upstream-canary";
  const invalidCall = ollamaTerminal("", {
    model: OLLAMA_PINNED_MODEL,
    message: { role: "assistant", content: "", tool_calls: [{
      id: privateValue, function: { index: 0, name: "read_version", arguments: [privateValue] },
    }] },
  });
  const request = {
    model: OLLAMA_SLUG, stream: true,
    tools: [{ type: "function", name: "read_version", parameters: { type: "object", properties: {} } }],
  };
  proxy.fixtures.push({ headers, body: ndjson(invalidCall) }, {
    headers, body: ndjson({ error: `${privateValue} (OLLAMA_TOOL_ARGUMENTS)` }),
  });
  for (const [code, diagnostic] of [
    ["OLLAMA_TOOL_CALL_INVALID", /\(OLLAMA_TOOL_ARGUMENTS\)$/u],
    ["OLLAMA_GENERATION_FAILED", /retry$/u],
  ]) {
    const before = proxy.upstreamRequests.length;
    const response = await proxy.send(request);
    assert.equal(response.status, 502);
    const { error } = JSON.parse(response.body);
    assert.equal(error.code, code);
    assert.match(error.message, diagnostic);
    assert.doesNotMatch(response.body.toString(), /canary|function_call|response\.completed/u);
    assert.equal(proxy.upstreamRequests.length, before + 1);
  }
});

test("a late Ollama stream failure leaves prior tool results and usage intact", { timeout: 5_000 }, async (t) => {
  const proxy = await harness(t, { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.18" });
  const headers = { "content-type": "application/x-ndjson" };
  const identity = { model: OLLAMA_PINNED_MODEL };
  const tools = [{ type: "function", name: "read_version", parameters: { type: "object", properties: {} } }];
  const input = [{ type: "message", role: "user", content: "Compare the local and published versions" }];
  const transcript = (response) => response.body.toString().split("\n")
    .filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  const nativeToolCall = (index, name = "read_version") => ({
    id: `private-native-canary-${index}`, function: { index, name, arguments: {} },
  });
  const messageWith = (...calls) => ({ role: "assistant", content: "", tool_calls: calls });
  const run = (tool_choice = "auto", options) =>
    proxy.send({ model: OLLAMA_SLUG, input, tools, tool_choice, stream: true }, options);

  for (let step = 1; step <= 3; step += 1) {
    proxy.fixtures.push({ headers, body: ndjson(
      ollamaReply("Checking one source. ", identity),
      ollamaTerminal("", { ...identity, message: messageWith(nativeToolCall(0)) }),
    ) });
    const response = await run();
    assert.equal(response.status, 200);
    const terminal = transcript(response).at(-1);
    assert.equal(terminal.type, "response.completed");
    const call = terminal.response.output.find((item) => item.type === "function_call");
    assert.equal(call.name, "read_version");
    input.push(...terminal.response.output, { type: "function_call_output", call_id: call.call_id, output: `Source ${step}` });
  }

  const cases = [
    ["OLLAMA_MULTIPLE_TOOL_CALLS", [ollamaTerminal("", { ...identity,
      message: messageWith(nativeToolCall(0), nativeToolCall(1)) })], undefined, "required"],
    ["OLLAMA_TOOL_CALL_NOT_ADVERTISED", [ollamaTerminal("", { ...identity,
      message: messageWith(nativeToolCall(0, "private-unadvertised-canary")) })]],
    ["OLLAMA_TOOL_CALL_INVALID", [ollamaTerminal("", { ...identity,
      message: messageWith(nativeToolCall(9)) })], "OLLAMA_TOOL_INDEX"],
    ["OLLAMA_TOOL_CALL_TRUNCATED", [ollamaTerminal("", { ...identity, done_reason: "length",
      message: messageWith(nativeToolCall(0)) })]],
    ["OLLAMA_STREAM_INCOMPLETE", []],
  ];
  for (const [code, tail, diagnostic, choice] of cases) {
    const before = proxy.upstreamRequests.length;
    const started = Promise.withResolvers();
    const publicFrame = Promise.withResolvers();
    proxy.fixtures.push((response) => started.resolve(response));
    const pending = run(choice, { onData: () => publicFrame.resolve() });
    const upstream = await started.promise;
    upstream.writeHead(200, headers);
    upstream.write(ndjson(ollamaReply("x".repeat(64 * 1024 + 1), identity)));
    await publicFrame.promise;
    upstream.end(ndjson(...tail));
    const response = await pending;
    assert.equal(response.status, 200);
    const events = transcript(response);
    assert.ok(events.some((event) => event.type === "response.output_text.delta"));
    assert.equal(events.at(-1).type, "response.failed");
    const { error } = events.at(-1).response;
    assert.equal(error.code, code);
    if (diagnostic) assert.ok(error.message.includes(`(${diagnostic})`));
    assert.doesNotMatch(response.body.toString(), /canary|function_call|response\.completed/u);
    assert.equal(proxy.upstreamRequests.length, before + 1);
    assert.deepEqual(JSON.parse((await proxy.live(false)).body).progress, { schemaVersion: 1, activeRequests: 0, request: null });
  }

  const [usage] = (await proxy.health()).providers;
  assert.equal(usage.requests, 8);
  assert.equal(usage.unavailableRequests, 5);
  assert.deepEqual(usage.totals, { inputTokens: 45, outputTokens: 24, totalTokens: 69 });
});

test("Ollama rejects outdated identities and unsupported tool inventories before generation", async (t) => {
  const proxy = await harness(t, { ollamaOverrides: OLLAMA_CERTIFIED_ROUTE, ollamaVersion: "0.40.19" });
  for (const body of [
    { tools: { type: "function" } }, { tools: [{ type: "tool_search" }] },
    { input: [{ type: "additional_tools", tools: [] }] },
  ]) assert.equal((await proxy.send({ model: OLLAMA_SLUG, ...body })).status, 400);
  assert.equal(proxy.ollamaVersionChecks, 0);

  const changed = await proxy.send({ model: OLLAMA_SLUG });
  assert.equal(changed.status, 503);
  assert.equal(JSON.parse(changed.body).error.code, "OLLAMA_TOOL_IDENTITY_CHANGED");
  assert.equal(proxy.ollamaVersionChecks, 1);
  assert.deepEqual(proxy.upstreamRequests, []);
  assert.deepEqual(proxy.credentialRequests, []);
});

test("Ollama preserves reported counts for an output limit, and invalid or absent timing clears speed", async (t) => {
  const proxy = await harness(t);
  proxy.fixtures.push({ body: JSON.stringify(ollamaTerminal("A partial answer", { done_reason: "length" })) });
  const result = await proxy.send({ model: OLLAMA_SLUG });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body).incomplete_details, { reason: "max_output_tokens" });
  assert.equal((await proxy.performance()).providers[0].generationDurationMs, 200);

  for (const timing of [0, undefined]) {
    proxy.fixtures.push({ body: JSON.stringify(ollamaTerminal("Answer", { eval_duration: timing })) });
    assert.equal((await proxy.send({ model: OLLAMA_SLUG })).status, 200);
    assert.deepEqual((await proxy.health()).providers[0].last, { status: "available", ...OLLAMA_SAMPLE });
    assert.deepEqual((await proxy.performance()).providers, [{ providerId: "ollama", status: "unavailable" }]);
  }
});

test("Ollama relays only measured thinking levels and retains provider token counts", async (t) => {
  const proxy = await harness(t, {
    ollamaOverrides: {
      reasoningEffort: "medium", reasoningEfforts: ["none", "low", "medium", "xhigh"],
      ollamaThinkByEffort: { none: false, low: "low", medium: "medium", xhigh: "xhigh" },
    },
  });
  for (const [requestReasoning, expectedEffort, expectedThink] of [
    [undefined, "medium", "medium"],
    [{ effort: "xhigh" }, "xhigh", "xhigh"],
    [{ effort: "none" }, "none", false],
  ]) {
    proxy.fixtures.push({ headers: { "content-type": "application/x-ndjson" }, body: ndjson(
      ollamaReply("", { message: { role: "assistant", content: "", thinking: "private-thought-canary" } }),
      ollamaReply("Answer"),
      ollamaTerminal(),
    ) });
    const result = await proxy.send({ model: OLLAMA_SLUG, reasoning: requestReasoning, stream: true });
    assert.equal(result.status, 200);
    const finalLine = result.body.toString().split("\n").filter((line) => line.startsWith("data: ")).at(-1);
    const terminal = JSON.parse(finalLine.slice(6));
    assert.equal(terminal.type, "response.completed");
    assert.equal(terminal.response.reasoning.effort, expectedEffort);
    assert.equal(terminal.response.usage.output_tokens, OLLAMA_SAMPLE.outputTokens);
    assert.equal(terminal.response.usage.output_tokens_details, null);
    assert.equal(proxy.upstreamRequests.at(-1).body.think, expectedThink);
    assert.doesNotMatch(result.body.toString(), /private-thought-canary/u);
  }

  const rejected = await proxy.send({ model: OLLAMA_SLUG, reasoning: { effort: "high" }, stream: true });
  assert.equal(rejected.status, 400);
  assert.equal(JSON.parse(rejected.body).error.code, "OLLAMA_REQUEST_UNSUPPORTED");
  assert.equal(proxy.upstreamRequests.length, 3);
  assert.equal((await proxy.performance()).providers[0].generationDurationMs, 200);
});

test("Ollama retains usage when combined text exceeds a single observer frame", async (t) => {
  const proxy = await harness(t);
  const delta = "a".repeat(600 * 1024);
  proxy.fixtures.push({
    headers: { "content-type": "application/x-ndjson" },
    body: ndjson(ollamaReply(delta), ollamaReply(delta), ollamaTerminal()),
  });
  const result = await proxy.send({ model: OLLAMA_SLUG, stream: true });
  assert.equal(result.status, 200);
  assert.match(result.body.toString(), /event: response\.completed/u);
  assert.deepEqual((await proxy.health()).providers[0].totals, OLLAMA_SAMPLE);
  assert.equal((await proxy.performance()).providers[0].generationDurationMs, 200);
});

test("LM Studio exposes exchange duration separately from native generation time", async (t) => {
  const proxy = await harness(t);
  proxy.fixtures.push({ headers: { "content-type": "text/event-stream" }, body: streamBody() });
  assert.equal((await proxy.send({ stream: true })).status, 200);
  const [measurement] = (await proxy.performance()).providers;
  assert.equal(measurement.providerId, "lmstudio");
  assert.deepEqual({
    inputTokens: measurement.inputTokens, outputTokens: measurement.outputTokens, totalTokens: measurement.totalTokens,
  }, counts);
  assert.ok(Number.isSafeInteger(measurement.requestDurationMs) && measurement.requestDurationMs > 0);
  assert.equal(measurement.generationDurationMs, undefined);
  assert.equal((await proxy.send({ model: "remote/example-model" })).status, 200);
  assert.equal((await proxy.performance()).providers.find((entry) => entry.providerId === "remote").status, "unavailable");
  proxy.fixtures.push({ body: JSON.stringify({ status: "completed", output: [] }) });
  assert.equal((await proxy.send()).status, 200);
  assert.deepEqual((await proxy.performance()).providers.find((entry) => entry.providerId === "lmstudio"),
    { providerId: "lmstudio", status: "unavailable" });
});

test("Ollama rejects non-text and non-local routes without contacting the upstream", async (t) => {
  const proxy = await harness(t);
  for (const body of [
    { input: [{ type: "message", role: "user", content: [{ type: "input_image", image_url: "private-attachment-canary" }] }] },
    { input: [{ type: "function_call_output", call_id: "private-call-canary", output: "private-result-canary" }] },
    { model: "ollama/gemma3" }, { tool_choice: "required" }, { previous_response_id: "private-id-canary" },
  ]) {
    const result = await proxy.send({ model: OLLAMA_SLUG, ...body });
    assert.equal(result.status, 400);
    assert.doesNotMatch(result.body.toString(), /canary/u);
  }
  assert.equal((await proxy.compact({ model: OLLAMA_SLUG, input: "Hello" })).status, 400);
  assert.equal((await proxy.send({ model: OLLAMA_SLUG }, { headers: { [CERTIFICATION_HEADER]: INSTANCE } })).status, 400);
  assert.deepEqual(proxy.upstreamRequests, []);
  assert.deepEqual(proxy.credentialRequests, []);
  assert.deepEqual((await proxy.health()).providers, []);

  const invalid = await harness(t, { ollamaOverrides: { baseUrl: "https://example.invalid" } });
  const result = await invalid.send({ model: OLLAMA_SLUG });
  assert.equal(result.status, 400);
  assert.equal(JSON.parse(result.body).error.code, "OLLAMA_REQUEST_UNSUPPORTED");
  assert.deepEqual(invalid.upstreamRequests, []);
  assert.deepEqual(invalid.credentialRequests, []);
});

test("Ollama sends a screenshot only to the independently certified, pinned local model", async (t) => {
  const admissions = [];
  const proxy = await harness(t, {
    ollamaOverrides: OLLAMA_VISION_ROUTE, ollamaVersion: "0.40.18",
    gate: async (admission) => admissions.push(admission),
  });
  proxy.fixtures.push(
    { body: JSON.stringify(ollamaTerminal("A screenshot.", { model: OLLAMA_PINNED_MODEL })) },
    { body: JSON.stringify(ollamaTerminal("Text answer.")) },
  );
  const result = await proxy.send({
    model: OLLAMA_SLUG, input: [IMAGE_TURN], include: ["message.input_image.image_url"],
    metadata: { id: "private-metadata-canary" },
  }, { headers: { authorization: "Bearer private-native-canary", cookie: "secret=private-cookie-canary" } });
  assert.equal(result.status, 200);
  assert.doesNotMatch(result.body.toString(), /iVBOR|canary/u);
  assert.equal(JSON.parse(result.body).output[0].content[0].text, "A screenshot.");
  assert.equal(proxy.ollamaVersionChecks, 1);
  assert.equal(admissions[0].requiresVisionReceipt, true);
  assert.equal(admissions[0].requiredVisionFingerprint, OLLAMA_VISION_FINGERPRINT);
  assert.equal(admissions[0].requiresDirectReceipt, false);
  assert.equal(proxy.upstreamRequests[0].path, "/api/chat");
  assert.equal(proxy.upstreamRequests[0].body.model, OLLAMA_PINNED_MODEL);
  assert.deepEqual(proxy.upstreamRequests[0].body.messages, [
    { role: "user", content: "Describe this screenshot. [Image #1]", images: [IMAGE_PNG] },
  ]);
  assert.doesNotMatch(JSON.stringify(proxy.upstreamRequests[0]), /canary|image_url|include|tools/u);
  assert.deepEqual(proxy.credentialRequests, []);
  assert.equal((await proxy.send({ model: OLLAMA_SLUG, input: "Text only." })).status, 200);
  assert.equal(admissions[1].requiresVisionReceipt, undefined);
  assert.equal(proxy.ollamaVersionChecks, 1);
  assert.equal(proxy.upstreamRequests[1].body.model, "gemma3:4b:local");
});

test("Ollama does not deliver images when receipt, payload, runtime, or compaction checks fail", async (t) => {
  const body = { model: OLLAMA_SLUG, input: [IMAGE_TURN] };
  const noReceipt = await harness(t, { ollamaOverrides: {
    ...OLLAMA_VISION_ROUTE, ollamaVisionCertificationFingerprint: undefined,
  } });
  const stale = await harness(t, {
    ollamaOverrides: OLLAMA_VISION_ROUTE,
    gate: async ({ requiresVisionReceipt }) => {
      if (requiresVisionReceipt) throw new Error("private-certificate-canary");
    },
  });
  const changed = await harness(t, {
    ollamaOverrides: OLLAMA_VISION_ROUTE, ollamaVersion: "0.40.19",
  });
  const invalidMedia = { ...IMAGE_TURN, content: [
    { type: "input_image", image_url: "https://example.invalid/private-canary" },
  ], internal_chat_message_metadata_passthrough: undefined };
  for (const [proxy, request, status, code] of [
    [noReceipt, body, 400, "OLLAMA_IMAGE_NOT_CERTIFIED"],
    [stale, body, 503, "MODEL_CERTIFICATION_PENDING"],
    [changed, { ...body, input: [invalidMedia] }, 400, "OLLAMA_IMAGE_UNSUPPORTED"],
    [changed, { ...body, input: [IMAGE_TURN, { type: "compaction_trigger" }] }, 400,
      "OLLAMA_IMAGE_COMPACTION_UNSUPPORTED"],
    [changed, body, 503, "OLLAMA_VISION_IDENTITY_CHANGED"],
  ]) {
    const result = await proxy.send(request);
    assert.equal(result.status, status);
    assert.equal(JSON.parse(result.body).error.code, code);
    assert.doesNotMatch(result.body.toString(), /iVBOR|canary/u);
    assert.deepEqual(proxy.upstreamRequests, []);
    assert.deepEqual(proxy.credentialRequests, []);
  }
  assert.equal(noReceipt.ollamaVersionChecks, 0);
  assert.equal(stale.ollamaVersionChecks, 0);
  assert.equal(changed.ollamaVersionChecks, 1);
});

test("An authorized Ollama image probe uses the pinned model without granting tool authority", async (t) => {
  const admissions = [];
  const proxy = await harness(t, {
    ollamaOverrides: { ...OLLAMA_VISION_ROUTE, ollamaVisionCertificationFingerprint: undefined },
    ollamaVersion: "0.40.18", gate: async (admission) => admissions.push(admission),
  });
  const body = { model: OLLAMA_SLUG, input: [IMAGE_TURN] };
  const rejected = await proxy.send(body, { headers: { [CERTIFICATION_HEADER]: "forged-token" } });
  assert.equal(JSON.parse(rejected.body).error.code, "OLLAMA_IMAGE_NOT_CERTIFIED");
  const probe = { headers: { [CERTIFICATION_HEADER]: INSTANCE } };
  const toolProbe = await proxy.send({ ...body, tools: [{ type: "function", name: "private-tool-canary" }] }, probe);
  assert.equal(toolProbe.status, 400);
  assert.deepEqual(proxy.upstreamRequests, []);
  assert.equal(proxy.ollamaVersionChecks, 0);
  proxy.fixtures.push({ body: JSON.stringify(ollamaTerminal("A screenshot.", { model: OLLAMA_PINNED_MODEL })) });
  assert.equal((await proxy.send(body, probe)).status, 200);
  assert.equal(admissions.at(-1).certificationRequest, true);
  assert.equal(admissions.at(-1).requiresDirectReceipt, false);
  assert.equal(admissions.at(-1).requiresVisionReceipt, undefined);
  assert.equal(proxy.upstreamRequests[0].body.model, OLLAMA_PINNED_MODEL);
  assert.equal(proxy.upstreamRequests[0].body.tools, undefined);
  assert.deepEqual((await proxy.health()).providers, []);
});

test("Ollama requires both matching receipts for a streamed image request on a Direct route", async (t) => {
  const admissions = [];
  const ollamaOverrides = { ...OLLAMA_VISION_ROUTE, ...OLLAMA_CERTIFIED_ROUTE };
  const proxy = await harness(t, {
    ollamaOverrides, ollamaVersion: "0.40.18", gate: async (admission) => admissions.push(admission),
  });
  const tool = {
    type: "function", name: "lookup",
    parameters: { type: "object", properties: { item: { type: "string" } }, required: ["item"] },
  };
  const body = { model: OLLAMA_SLUG, input: [IMAGE_TURN], tools: [tool], tool_choice: "auto", stream: true };
  proxy.fixtures.push({
    headers: { "content-type": "application/x-ndjson" },
    body: ndjson(ollamaTerminal("A screenshot.", { model: OLLAMA_PINNED_MODEL })),
  });
  const result = await proxy.send(body);
  assert.equal(result.status, 200);
  assert.match(result.body.toString(), /event: response\.completed/u);
  assert.equal(admissions[0].requiredVisionFingerprint, OLLAMA_VISION_FINGERPRINT);
  assert.equal(admissions[0].requiredDirectFingerprint, OLLAMA_DIRECT_FINGERPRINT);
  assert.equal(proxy.upstreamRequests[0].body.model, OLLAMA_PINNED_MODEL);
  assert.deepEqual(proxy.upstreamRequests[0].body.messages.at(-1).images, [IMAGE_PNG]);
  assert.equal(proxy.upstreamRequests[0].body.tools[0].function.name, tool.name);

  const conflict = await harness(t, { ollamaOverrides: {
    ...ollamaOverrides, ollamaVision: { ...ollamaOverrides.ollamaVision, ollamaVersion: "0.40.19" },
  }, ollamaVersion: "0.40.18" });
  const rejected = await conflict.send(body);
  assert.equal(rejected.status, 503);
  assert.equal(JSON.parse(rejected.body).error.code, "OLLAMA_VISION_IDENTITY_CHANGED");
  assert.equal(conflict.ollamaVersionChecks, 0);
  assert.deepEqual(conflict.upstreamRequests, []);
});

test("Ollama failure bodies and unfinished streams cannot publish usage or provider errors", async (t) => {
  const proxy = await harness(t);
  proxy.fixtures.push({
    status: 400, body: JSON.stringify({ error: "private-error-canary" }),
  }, (response) => {
    response.writeHead(200, { "content-type": "application/x-ndjson" });
    response.write(ndjson(ollamaReply("Answer")));
    setTimeout(() => response.end(ndjson(ollamaTerminal(), { error: "private-tail-canary" })), 20);
  });
  const error = await proxy.send({ model: OLLAMA_SLUG });
  assert.equal(error.status, 502);
  assert.equal(JSON.parse(error.body).error.code, "UPSTREAM_RESPONSE_ERROR");
  assert.doesNotMatch(error.body.toString(), /canary/u);
  const stream = await proxy.send({ model: OLLAMA_SLUG, stream: true });
  assert.equal(stream.status, 200);
  assert.match(stream.body.toString(), /event: response\.failed/u);
  assert.match(stream.body.toString(), /"code":"UPSTREAM_RESPONSE_ERROR"/u);
  assert.doesNotMatch(stream.body.toString(), /canary|response\.completed/u);
  const [provider] = (await proxy.health()).providers;
  assert.equal(provider.requests, 2);
  assert.equal(provider.unavailableRequests, 2);
  assert.deepEqual((await proxy.performance()).providers, [{ providerId: "ollama", status: "unavailable" }]);
});

test("Ollama HTTP 200 errors and unrequested tool calls produce actionable redacted failures", async (t) => {
  const proxy = await harness(t);
  const headers = { "content-type": "application/x-ndjson" };
  proxy.fixtures.push({ headers, body: ndjson({ error: "private-ollama-error-canary", status: 500 }) }, (response) => {
    response.writeHead(200, headers);
    response.write(ndjson(ollamaReply("Partial response")));
    setTimeout(() => response.end(ndjson(ollamaReply("", {
      message: { role: "assistant", content: "", tool_calls: [
        { function: { name: "private-tool-canary", arguments: { value: "private-argument-canary" } } },
      ] },
    }), ollamaTerminal())), 20);
  });

  const initial = await proxy.send({ model: OLLAMA_SLUG, stream: true });
  assert.equal(initial.status, 502);
  assert.equal(JSON.parse(initial.body).error.code, "OLLAMA_GENERATION_FAILED");
  assert.match(JSON.parse(initial.body).error.message, /local Ollama server/u);
  assert.doesNotMatch(initial.body.toString(), /canary/u);

  const stream = await proxy.send({ model: OLLAMA_SLUG, stream: true });
  assert.equal(stream.status, 200);
  const finalLine = stream.body.toString().split("\n").filter((line) => line.startsWith("data: ")).at(-1);
  const failure = JSON.parse(finalLine.slice(6));
  assert.equal(failure.type, "response.failed");
  assert.equal(failure.response.error.code, "OLLAMA_TOOL_OUTPUT_UNSUPPORTED");
  assert.match(failure.response.error.message, /model's tool certification/u);
  assert.doesNotMatch(stream.body.toString(), /canary|response\.completed|function_call/u);
  assert.equal((await proxy.health()).providers[0].unavailableRequests, 2);
  assert.deepEqual((await proxy.performance()).providers, [{ providerId: "ollama", status: "unavailable" }]);
});

test("installed usage survives real server replacement and explicit reset retains last", async (t) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "pickermux-usage-pipeline-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const parent = path.join(temporary, "PickerMux");
  await mkdir(parent, { mode: 0o700 });
  const directory = path.join(parent, "usage");
  const first = await harness(t, { tokenUsageStore: createUsageStore({ directory }) });
  await first.send();
  first.fixtures.push({ headers: { "content-type": "text/event-stream" }, body: streamBody() });
  await first.send({ stream: true });
  await first.send({}, { headers: { [CERTIFICATION_HEADER]: INSTANCE } });
  await first.send({ model: "native-example" });
  const before = await first.health();
  assert.equal(before.schemaVersion, 2);
  assert.equal(before.providers[0].requests, 2);
  assert.deepEqual(before.providers[0].totals, { inputTokens: 246, outputTokens: 34, totalTokens: 280 });
  await first.close();
  const second = await harness(t, { tokenUsageStore: createUsageStore({ directory }) });
  assert.deepEqual(await second.health(), before);
  const reset = await createUsageStore({ directory }).resetCumulative();
  assert.deepEqual(reset.providers[0].last, before.providers[0].last);
  assert.equal(reset.providers[0].requests, 0);
  assert.deepEqual(reset.providers[0].totals, { inputTokens: 0, outputTokens: 0, totalTokens: 0 });
  assert.deepEqual(await second.health(), reset);
  await second.send();
  const after = await second.health();
  assert.equal(after.providers[0].requests, 1);
  assert.deepEqual(after.providers[0].totals, counts);
  const saved = await readFile(path.join(directory, "token-usage.json"), "utf8");
  assert.doesNotMatch(saved, /canary|example-model|https?:|capability|input_text/u);
});

test("failed persistence leaves inference bytes untouched and health unavailable", async (t) => {
  let observations = 0;
  const tokenUsageStore = {
    record() { observations += 1; return Promise.reject(new Error("private-store-canary")); },
    readSnapshot() { return Promise.reject(new Error("private-store-canary")); },
    flush() {},
  };
  const proxy = await harness(t, { tokenUsageStore });
  const raw = Buffer.from(JSON.stringify(modelResponse(), null, 2));
  proxy.fixtures.push({ body: raw });
  const result = await proxy.send({ model: "remote/example-model" });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, raw);
  assert.equal(observations, 1);
  assert.deepEqual(await proxy.health(), { schemaVersion: 2, status: "unavailable", resetAt: null, providers: [] });
});

test("health shows isolated JSON/SSE totals and one genuine compaction request", async (t) => {
  const proxy = await harness(t);
  assert.deepEqual(await proxy.health(), { schemaVersion: 1, status: "available", providers: [] });
  await proxy.send({}, { headers: { authorization: "Bearer native-secret-canary", cookie: "native-cookie-canary" } });
  proxy.fixtures.push({ headers: { "content-type": "text/event-stream" }, body: streamBody() });
  assert.equal((await proxy.send({ stream: true })).status, 200);
  const raw = Buffer.from(JSON.stringify(modelResponse(), null, 2));
  proxy.fixtures.push({ body: raw });
  const remote = await proxy.send({ model: "remote/example-model" });
  assert.deepEqual(remote.body, raw);
  proxy.fixtures.push({ body: JSON.stringify(modelResponse()) });
  const compact = await proxy.send({ stream: true, input: [
    { type: "message", role: "user", content: [{ type: "input_text", text: "Summarize history" }] },
    { type: "compaction_trigger" },
  ] });
  assert.equal(compact.status, 200);
  assert.match(compact.body.toString(), /response\.completed/u);
  const snapshot = await proxy.health();
  assert.deepEqual(snapshot.providers, [
    { providerId: "lmstudio", requests: 3, unavailableRequests: 0, last: { status: "available", ...counts }, totals: { inputTokens: 369, outputTokens: 51, totalTokens: 420 } },
    { providerId: "remote", requests: 1, unavailableRequests: 0, last: { status: "available", ...counts }, totals: counts },
  ]);
  assert.equal(proxy.upstreamRequests.length, 4);
  assert.equal(proxy.upstreamRequests[3].body.stream, false);
  assert.equal(proxy.upstreamRequests[0].headers.authorization, "Bearer provider-secret-canary");
  assert.equal(proxy.upstreamRequests[0].headers.cookie, undefined);
  assert.doesNotMatch(JSON.stringify(snapshot), /canary|example-model|https?:|compaction|capability/u);
});

test("missing and compressed generic usage are unavailable without changing passthrough bytes", async (t) => {
  const proxy = await harness(t);
  const bodies = [Buffer.from('{ "status": "completed", "output": [] }'), gzipSync(JSON.stringify(modelResponse()))];
  for (const [index, body] of bodies.entries()) {
    proxy.fixtures.push({ body, headers: { "content-type": "application/json", ...(index ? { "content-encoding": "gzip" } : {}) } });
    const result = await proxy.send({ model: "remote/example-model" });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, body);
  }
  assert.deepEqual((await proxy.health()).providers[0], {
    providerId: "remote", requests: 2, unavailableRequests: 2,
    last: { status: "unavailable" }, totals: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  });
});

test("certification, native and native search never enter external token counts", async (t) => {
  const proxy = await harness(t);
  await proxy.send({}, { headers: { [CERTIFICATION_HEADER]: INSTANCE } });
  const raw = Buffer.from(JSON.stringify(modelResponse(), null, 2));
  proxy.fixtures.push({ body: raw });
  assert.deepEqual((await proxy.send({ model: "native-example" })).body, raw);
  proxy.fixtures.push({ body: raw });
  assert.equal((await proxy.search({ id: "offline-search-id", model: "native-example", input: [], commands: {} })).status, 200);
  proxy.fixtures.push({ body: '{"output":"source text"}' });
  assert.equal((await proxy.search({ id: "offline-search-id", model: "remote/example-model", input: [], commands: {} })).status, 200);
  assert.equal(proxy.upstreamRequests.length, 4);
  assert.deepEqual(await proxy.health(), { schemaVersion: 1, status: "available", providers: [] });
});

test("rejected external admission and unknown routes are not recorded", async (t) => {
  const proxy = await harness(t, { gate: async () => { throw new Error("private-gate-canary"); } });
  assert.equal((await proxy.send()).status, 503);
  assert.equal((await proxy.send({ model: "unknown" })).status, 400);
  assert.equal(proxy.upstreamRequests.length, 0);
  assert.equal((await proxy.health()).providers.length, 0);
});

test("upstream error, timeout and client abort finalize unavailable exactly once", async (t) => {
  const proxy = await harness(t, { limits: { streamIdleTimeoutMs: 25, upstreamTotalTimeoutMs: 1000 } });
  proxy.fixtures.push({ status: 500, body: JSON.stringify(modelResponse()) });
  await proxy.send();
  proxy.fixtures.push((response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(': waiting\n\n');
  });
  await proxy.send({ model: "remote/example-model", stream: true });
  proxy.fixtures.push((response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(': abort-client\n\n');
  });
  await proxy.send({ model: "remote/example-model", stream: true }, { onData: (request) => request.destroy() });
  proxy.fixtures.push((response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(streamBody(), () => response.destroy());
  });
  await proxy.send({ model: "remote/example-model", stream: true });
  const snapshot = await proxy.health();
  assert.deepEqual(snapshot.providers.map((provider) => [provider.providerId, provider.requests, provider.unavailableRequests]),
    [["lmstudio", 1, 1], ["remote", 3, 3]]);
});

test("later rejected LM Studio frames cannot publish earlier terminal counts", async (t) => {
  const proxy = await harness(t);
  proxy.fixtures.push({ headers: { "content-type": "text/event-stream" }, body: Buffer.concat([streamBody(), Buffer.from('data: invalid\n\n')]) });
  await proxy.send({ stream: true });
  const provider = (await proxy.health()).providers[0];
  assert.equal(provider.requests, 1);
  assert.equal(provider.unavailableRequests, 1);
  assert.deepEqual(provider.last, { status: "unavailable" });
});

test("telemetry sink exceptions cannot change successful provider traffic", async (t) => {
  for (const onTokenUsage of [
    () => { throw new Error("private-observer-canary"); },
    async () => { throw new Error("private-observer-canary"); },
  ]) {
    const proxy = await harness(t, { onTokenUsage });
    const result = await proxy.send();
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), modelResponse());
  }
});
