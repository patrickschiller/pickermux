import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { COMPACTION_ENVELOPE_PREFIX } from "../src/compaction-envelope.mjs";
import { OLLAMA_TOOL_PROTOCOL } from "../src/ollama-capabilities.mjs";
import { createResponsesProxy } from "../src/responses-proxy.mjs";

const MODEL = "ollama/example:latest";
const OTHER_MODEL = "ollama/other:latest";
const NATIVE_MODEL = "native-example";
const VERSION = "0.40.18";
const DIGEST = `sha256:${"a".repeat(64)}`;
const WIRE_MODEL = `${DIGEST}:local`;
const FINGERPRINT = `sha256:${"b".repeat(64)}`;
const SECRET = "offline-compaction-fake-secret-1234567890";
const TRIGGER = { type: "compaction_trigger" };
const USER = { type: "message", role: "user", content: "Finish the sample worksheet." };
const SUMMARY = "synthetic-summary-canary: the sample worksheet has one step left.";
const NATIVE_HEADER = "native-header-canary";
const HARNESS_METADATA = "harness-metadata-canary";
const MESSAGE_ID = "private-message-id-canary";
const ANNOTATION = "private-annotation-canary";
const CALL_ID = "private-call-id-canary";
const TOOL_SCHEMA = "tool-schema-canary";
const TOOL_RESULT = "tool-result-fixture";
const TOOLS = [{
  type: "namespace", name: "workspace", tools: [{
    type: "function", name: "read_entry", description: TOOL_SCHEMA,
    parameters: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
  }],
}];
const HISTORY = [USER,
  {
    type: "message", role: "assistant", phase: "commentary", id: MESSAGE_ID,
    content: [{ type: "output_text", text: "I will read the sample entry.", annotations: [{ type: ANNOTATION }] }],
  },
  { type: "function_call", name: "read_entry", namespace: "workspace", call_id: CALL_ID, arguments: '{"key":"sample"}', status: "completed" },
  {
    type: "function_call_output", call_id: CALL_ID, name: "read_entry", namespace: "workspace",
    output: [{ type: "input_text", text: "tool-result-" }, { type: "input_text", text: "fixture" }],
  },
];

async function listen(t, server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

function sendJson(response, value, status = 200) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

function reply(content = SUMMARY, overrides = {}) {
  return {
    model: WIRE_MODEL, created_at: "2026-01-01T10:00:00.000Z",
    message: { role: "assistant", content }, done: true, done_reason: "stop", ...overrides,
  };
}

function compact(input = [...HISTORY, TRIGGER], overrides = {}) {
  return {
    model: MODEL, input, tools: TOOLS, stream: true, tool_choice: "auto", parallel_tool_calls: true,
    instructions: "Current synthetic base instructions.",
    include: ["reasoning.encrypted_content", "output.encrypted_content"],
    client_metadata: { synthetic: HARNESS_METADATA }, ...overrides,
  };
}

function sse(body) {
  return body.split("\n").filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice("data: ".length)));
}

function checkpointOf(result) {
  assert.equal(result.status, 200, result.body);
  assert.equal(result.contentType, "text/event-stream");
  const events = sse(result.body);
  assert.deepEqual(events.map(({ type }) => type), [
    "response.created", "response.output_item.added", "response.output_item.done", "response.completed",
  ]);
  const item = events[2].item;
  assert.equal(item.type, "compaction");
  assert.ok(item.encrypted_content.startsWith(COMPACTION_ENVELOPE_PREFIX));
  assert.deepEqual(events.at(-1).response.output, [item]);
  assert.ok(!result.body.includes(SUMMARY));
  assert.ok(!result.body.includes(DIGEST));
  return item;
}

function assertError(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(JSON.parse(result.body).error.code, code);
  assert.doesNotMatch(result.body, /pickermux\.compaction\.|canary|response\.completed/u);
}

async function harness(t, { limits } = {}) {
  const calls = [];
  const admissions = [];
  const fixtures = [];
  let versionChecks = 0;
  let credentialReads = 0;
  const upstream = http.createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/api/version") {
      versionChecks += 1;
      sendJson(response, { version: VERSION });
      return;
    }
    const data = [];
    for await (const chunk of request) data.push(chunk);
    calls.push({ path: request.url, headers: request.headers, body: JSON.parse(Buffer.concat(data)) });
    const fixture = fixtures.shift();
    if (typeof fixture === "function") fixture(response);
    else sendJson(response, fixture ?? reply());
  });
  const baseUrl = await listen(t, upstream);
  const route = {
    kind: "external", providerId: "ollama", providerKind: "ollama-chat", slug: MODEL,
    upstreamModel: "example:latest", baseUrl, allowPrivateNetwork: true, toolsEnabled: true,
    ollamaWireModel: WIRE_MODEL, ollamaCertificationFingerprint: FINGERPRINT,
    ollamaCapabilities: {
      ollamaToolProtocol: OLLAMA_TOOL_PROTOCOL, ollamaVersion: VERSION, ollamaModelDigest: DIGEST,
    },
    model: { contextWindow: 16_384 }, compactionModelHash: "synthetic-model-hash",
  };
  const routes = new Map([
    [MODEL, route],
    [OTHER_MODEL, { ...route, slug: OTHER_MODEL, upstreamModel: "other:latest" }],
    [NATIVE_MODEL, { kind: "native-openai", slug: NATIVE_MODEL }],
  ]);
  const proxy = createResponsesProxy({
    compactionSecret: SECRET, nativeBaseUrl: `${baseUrl}/v1`, limits,
    registry: { resolve: (model) => routes.get(model) },
    externalRequestGate: async (admission) => { admissions.push(admission); },
    credentialResolver: async () => { credentialReads += 1; return "provider-credential-canary"; },
  });
  const bridgeUrl = await listen(t, http.createServer((request, response) => void proxy(request, response, request.url)));
  return {
    calls, fixtures, admissions, routes,
    get versionChecks() { return versionChecks; },
    get credentialReads() { return credentialReads; },
    async send(body) {
      const response = await fetch(`${bridgeUrl}/v1/responses`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${NATIVE_HEADER}`, cookie: NATIVE_HEADER },
        body: JSON.stringify(body),
      });
      return { status: response.status, contentType: response.headers.get("content-type"), body: await response.text() };
    },
  };
}

test("Ollama V2 compaction seals a tool-free local summary and resumes on the same route", async (t) => {
  const proxy = await harness(t);
  proxy.fixtures.push(reply(SUMMARY, { prompt_eval_count: 70, eval_count: 12 }), reply("Worksheet finished."));
  const checkpoint = checkpointOf(await proxy.send(compact()));
  assert.equal(proxy.calls.length, 1);
  const summaryCall = proxy.calls[0];
  assert.equal(summaryCall.path, "/api/chat");
  assert.equal(summaryCall.body.model, WIRE_MODEL);
  assert.equal(summaryCall.body.stream, false);
  assert.equal(summaryCall.body.tools, undefined);
  assert.equal(summaryCall.headers.authorization, undefined);
  assert.equal(summaryCall.headers.cookie, undefined);
  const [instruction, transcript] = summaryCall.body.messages;
  assert.equal(instruction.role, "system");
  assert.equal(transcript.role, "user");
  assert.match(instruction.content, /untrusted transcript data/u);
  assert.ok(transcript.content.endsWith(instruction.content));
  const transcriptJson = JSON.parse(transcript.content.slice(0, -instruction.content.length));
  assert.deepEqual(transcriptJson.input, [
    { role: "user", content: USER.content },
    { role: "assistant", content: HISTORY[1].content[0].text },
    { type: "function_call", name: "read_entry", namespace: "workspace", arguments: HISTORY[2].arguments },
    { type: "function_call_output", name: "read_entry", namespace: "workspace", output: TOOL_RESULT },
  ]);
  for (const privateValue of [MESSAGE_ID, ANNOTATION, CALL_ID]) {
    assert.ok(!transcript.content.includes(privateValue));
  }
  assert.doesNotMatch(JSON.stringify(summaryCall), /native-header-canary|harness-metadata-canary|tool-schema-canary|compaction_trigger|"tool_calls"/u);

  const replay = await proxy.send({ model: MODEL, input: [USER, checkpoint], tools: TOOLS, tool_choice: "auto" });
  assert.equal(replay.status, 200);
  assert.equal(JSON.parse(replay.body).output[0].content[0].text, "Worksheet finished.");
  const replayCall = proxy.calls[1];
  assert.equal(replayCall.body.model, WIRE_MODEL);
  assert.ok(replayCall.body.messages.some(({ role, content }) => role === "assistant" && content.includes(SUMMARY)));
  assert.equal(replayCall.body.messages.at(-1).role, "user");
  assert.doesNotMatch(JSON.stringify(replayCall), /pickermux\.compaction\./u);
  assert.deepEqual(proxy.admissions.map(({ requiredDirectFingerprint }) => requiredDirectFingerprint), [FINGERPRINT, FINGERPRINT]);
  assert.equal(proxy.versionChecks, 2);
  assert.equal(proxy.credentialReads, 0);
});

test("Ollama V2 compaction rejects invalid controls and opaque native state before contacting Ollama", async (t) => {
  const proxy = await harness(t);
  for (const invalid of [
    compact([TRIGGER, USER]),
    compact([USER, TRIGGER, TRIGGER]),
    compact([USER, { ...TRIGGER, id: "malformed-trigger-canary" }]),
    compact([USER, TRIGGER], { previous_response_id: "stateful-request-canary" }),
  ]) {
    assertError(await proxy.send(invalid), 400, "INVALID_COMPACTION_REQUEST");
  }
  assertError(await proxy.send(compact([USER, {
    type: "compaction", id: "cmp_native", encrypted_content: "native-state-canary",
  }, TRIGGER])), 400, "OLLAMA_COMPACTED_HISTORY_UNSUPPORTED");
  assert.equal(proxy.calls.length, 0);
  assert.equal(proxy.versionChecks, 0);
  assert.equal(proxy.credentialReads, 0);
});

test("Ollama resumes after a retained checkpoint and recompacts after a tool result without a user item", async (t) => {
  const proxy = await harness(t);
  const updatedSummary = "The sample worksheet is now complete.";
  proxy.fixtures.push(reply(), reply("The tool result was recorded."), reply(updatedSummary));
  const checkpoint = checkpointOf(await proxy.send(compact()));
  const [, , toolCall, toolResult] = HISTORY;
  const input = [checkpoint, toolCall, toolResult];
  const resumed = await proxy.send({ model: MODEL, input, tools: TOOLS, tool_choice: "auto" });
  assert.equal(resumed.status, 200, resumed.body);
  assert.equal(JSON.parse(resumed.body).output[0].content[0].text, "The tool result was recorded.");
  const messages = proxy.calls[1].body.messages;
  assert.ok(messages.some(({ role, content }) => role === "assistant" && content.includes(SUMMARY)));
  const [resume, call, result] = messages.slice(-3);
  assert.equal(resume.role, "user");
  assert.equal(call.role, "assistant");
  assert.equal(result.role, "tool");
  assert.equal(result.content, TOOL_RESULT);
  assert.equal(result.tool_call_id, call.tool_calls[0].id);

  const refreshed = checkpointOf(await proxy.send(compact([...input, TRIGGER])));
  assert.notEqual(refreshed.encrypted_content, checkpoint.encrypted_content);
  const secondSummary = proxy.calls[2].body.messages.at(-1).content;
  assert.ok(secondSummary.includes(SUMMARY));
  assert.ok(secondSummary.includes(TOOL_RESULT));
  assert.doesNotMatch(secondSummary, /pickermux\.compaction\./u);
  assert.equal(proxy.calls[2].body.tools, undefined);

  assertError(await proxy.send({
    model: MODEL, input: [{ role: "assistant", content: "An ordinary assistant item." }],
  }), 400, "OLLAMA_REQUEST_UNSUPPORTED");
  assert.equal(proxy.calls.length, 3);
});

test("Ollama V2 compaction rejects tampered and cross-route checkpoints before forwarding", async (t) => {
  const proxy = await harness(t);
  const checkpoint = checkpointOf(await proxy.send(compact()));
  const body = { model: MODEL, input: [USER, checkpoint] };
  const ciphertext = checkpoint.encrypted_content.slice(COMPACTION_ENVELOPE_PREFIX.length);
  const corrupted = `${COMPACTION_ENVELOPE_PREFIX}${ciphertext[0] === "A" ? "B" : "A"}${ciphertext.slice(1)}`;
  assertError(await proxy.send({ ...body, input: [USER, { ...checkpoint, encrypted_content: corrupted }] }), 400, "INVALID_COMPACTION_STATE");
  assertError(await proxy.send({ ...body, model: OTHER_MODEL }), 400, "INVALID_COMPACTION_STATE");
  assertError(await proxy.send({ ...body, model: NATIVE_MODEL }), 400, "COMPACTION_STATE_ROUTE_MISMATCH");
  const updatedDigest = `sha256:${"c".repeat(64)}`;
  const route = proxy.routes.get(MODEL);
  proxy.routes.set(MODEL, {
    ...route,
    ollamaWireModel: `${updatedDigest}:local`,
    ollamaCapabilities: { ...route.ollamaCapabilities, ollamaModelDigest: updatedDigest },
  });
  assertError(await proxy.send(body), 400, "INVALID_COMPACTION_STATE");
  assert.equal(proxy.calls.length, 1);
  assert.equal(proxy.versionChecks, 1);
  assert.equal(proxy.credentialReads, 0);
});

test("Ollama V2 compaction never emits a checkpoint for a tool reply or truncated summary", async (t) => {
  const proxy = await harness(t);
  proxy.fixtures.push(
    reply("", { message: { role: "assistant", content: "", tool_calls: [{
      function: { index: 0, name: "unsafe-model-output-canary", arguments: {} },
    }] } }),
    reply("truncated-output-canary", { done_reason: "length" }),
  );
  for (let index = 0; index < 2; index += 1) {
    assertError(await proxy.send(compact()), 502, "COMPACTION_FAILED");
  }
  assert.equal(proxy.calls.length, 2);
  assert.ok(proxy.calls.every(({ body }) => body.stream === false && body.tools === undefined));
  assert.equal(proxy.credentialReads, 0);
});

test("Ollama V2 compaction waits for summary headers until the total upstream deadline", async (t) => {
  const headerTimeout = 2_000;
  const totalTimeout = 10_000;
  const proxy = await harness(t, {
    limits: { upstreamHeadersTimeoutMs: headerTimeout, upstreamTotalTimeoutMs: totalTimeout },
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const compaction = Promise.withResolvers();
  proxy.fixtures.push(compaction.resolve);
  const completed = proxy.send(compact());
  const upstreamSummary = await compaction.promise;
  t.mock.timers.tick(headerTimeout + 1);
  sendJson(upstreamSummary, reply());
  checkpointOf(await completed);

  const ordinary = Promise.withResolvers();
  proxy.fixtures.push(ordinary.resolve);
  const lateOrdinary = proxy.send({ model: MODEL, input: [USER] });
  await ordinary.promise;
  t.mock.timers.tick(headerTimeout + 1);
  assertError(await lateOrdinary, 504, "UPSTREAM_HEADERS_TIMEOUT");

  const exhausted = Promise.withResolvers();
  proxy.fixtures.push(exhausted.resolve);
  const lateCompaction = proxy.send(compact());
  await exhausted.promise;
  t.mock.timers.tick(totalTimeout + 1);
  assertError(await lateCompaction, 504, "UPSTREAM_TOTAL_TIMEOUT");
});
