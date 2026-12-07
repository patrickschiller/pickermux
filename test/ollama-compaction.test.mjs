import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { createBridgeServer } from "../src/bridge-server.mjs";
import { COMPACTION_ENVELOPE_PREFIX } from "../src/compaction-envelope.mjs";
import {
  REQUIRED_CERTIFICATION_GATES,
  assertModelCertificationRequestAllowed,
  recordPassedCertification,
} from "../src/model-certification.mjs";
import { OLLAMA_TOOL_PROTOCOL } from "../src/ollama-capabilities.mjs";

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

function tamperCheckpoint(item) {
  const ciphertext = item.encrypted_content.slice(COMPACTION_ENVELOPE_PREFIX.length);
  return {
    ...item,
    encrypted_content: `${COMPACTION_ENVELOPE_PREFIX}${ciphertext[0] === "A" ? "B" : "A"}${ciphertext.slice(1)}`,
  };
}

function assertError(result, status, code, diagnostic) {
  assert.equal(result.status, status);
  const { error } = JSON.parse(result.body);
  assert.equal(error.code, code);
  if (diagnostic) assert.ok(error.message.endsWith(`(${diagnostic})`), error.message);
  assert.doesNotMatch(result.body, /pickermux\.compaction\.|canary|response\.completed/u);
}

function summaryPrompt({ body }) {
  const [instruction, transcript] = body.messages;
  assert.equal(instruction.role, "system");
  assert.equal(transcript.role, "user");
  assert.ok(transcript.content.endsWith(instruction.content));
  return {
    instruction: instruction.content,
    transcript: JSON.parse(transcript.content.slice(0, -instruction.content.length)),
  };
}

async function harness(t, {
  limits, contextWindow = 16_384, thinking = {}, versionForCheck = () => VERSION,
  onAdmission = async () => {},
} = {}) {
  const calls = [];
  const admissions = [];
  const fixtures = [];
  let versionChecks = 0;
  let credentialReads = 0;
  const upstream = http.createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/api/version") {
      versionChecks += 1;
      sendJson(response, { version: versionForCheck(versionChecks) });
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
    model: { contextWindow }, compactionModelHash: "synthetic-model-hash", ...thinking,
  };
  const routes = new Map([
    [MODEL, route],
    [OTHER_MODEL, { ...route, slug: OTHER_MODEL, upstreamModel: "other:latest" }],
    [NATIVE_MODEL, { kind: "native-openai", slug: NATIVE_MODEL }],
  ]);
  const bridge = createBridgeServer({
    capabilityToken: SECRET, nativeBaseUrl: `${baseUrl}/v1`, limits,
    registry: {
      resolve: (model) => routes.get(model),
      listModels: () => [...routes.keys()].map((id) => ({ id })),
      get externalModels() {
        return [...routes.values()].filter(({ kind }) => kind === "external").map(({ slug }) => ({ id: slug }));
      },
    },
    externalRequestGate: async (admission) => {
      admissions.push(admission);
      await onAdmission(admission, admissions.length);
    },
    credentialResolver: async () => { credentialReads += 1; return "provider-credential-canary"; },
  });
  const bridgeUrl = await listen(t, bridge);
  return {
    calls, fixtures, admissions, routes,
    get versionChecks() { return versionChecks; },
    get credentialReads() { return credentialReads; },
    async send(body, { useCapability = true, headers = {} } = {}) {
      const base = useCapability ? bridgeUrl + bridge.capabilityPath : bridgeUrl;
      const response = await fetch(`${base}/v1/responses`, {
        method: "POST",
        headers: {
          "content-type": "application/json", authorization: `Bearer ${NATIVE_HEADER}`, cookie: NATIVE_HEADER,
          ...headers,
        },
        body: JSON.stringify(body),
      });
      return { status: response.status, contentType: response.headers.get("content-type"), body: await response.text() };
    },
  };
}

async function certifiedHarness(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "pickermux-ollama-compaction-certification-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const storePath = path.join(directory, "certifications.json");
  const proxy = await harness(t, {
    onAdmission: ({ publicModelId, ...grant }) =>
      assertModelCertificationRequestAllowed(storePath, publicModelId, grant),
  });
  const route = proxy.routes.get(MODEL);
  const subject = {
    providerId: route.providerId,
    providerKind: route.providerKind,
    baseUrl: route.baseUrl,
    publicModelId: MODEL,
    upstreamModelId: route.upstreamModel,
    contextWindow: route.model.contextWindow,
    reasoning: { effort: "none", efforts: ["none"], ollamaThinkByEffort: { none: false } },
    capabilities: route.ollamaCapabilities,
    codexClientVersion: "0.171.0",
  };
  const gates = Object.fromEntries(REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true]));
  const receipt = await recordPassedCertification(storePath, subject, gates);
  proxy.routes.set(MODEL, { ...route, ollamaCertificationFingerprint: receipt.fingerprint });
  return { proxy, receipt, storePath, subject, gates };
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

test("Ollama resumes from a checkpoint followed by a retained Codex delegation under its exact Direct receipt", async (t) => {
  const { proxy, receipt } = await certifiedHarness(t);
  const checkpoint = checkpointOf(await proxy.send(compact()));
  const sourceThreadId = "20000000-0000-4000-8000-000000000002";
  const delegationId = "fco_10000000-0000-4000-8000-000000000001";
  const turnId = "native-turn-canary";
  const delegatedPrompt = "Check <worksheet> & preserve &lt;literal&gt;.\nReport the remaining step.";
  const delegation = {
    type: "function_call_output",
    id: delegationId,
    namespace: "codex_app",
    name: "send_message_to_thread",
    output: `<codex_delegation>\n  <source_thread_id>${sourceThreadId}</source_thread_id>\n` +
      "  <input>Check &lt;worksheet&gt; &amp; preserve &amp;lt;literal&amp;gt;.\n" +
      "Report the remaining step.</input>\n</codex_delegation>",
    internal_chat_message_metadata_passthrough: { turn_id: turnId },
  };
  const input = [checkpoint, delegation];
  const request = { model: MODEL, input, tools: TOOLS, tool_choice: "auto" };
  assertError(await proxy.send(request, { useCapability: false }), 404, "NOT_FOUND");
  assert.equal(proxy.calls.length, 1);
  assert.equal(proxy.admissions.length, 1);

  proxy.fixtures.push(reply("The sample worksheet has one step left."));
  const resumed = await proxy.send(request);
  assert.equal(resumed.status, 200, resumed.body);
  assert.equal(JSON.parse(resumed.body).output[0].content[0].text, "The sample worksheet has one step left.");
  assert.equal(proxy.calls.length, 2);
  const replay = proxy.calls[1];
  const [summary, context, continuation] = replay.body.messages.slice(-3);
  const contextPrefix = "Untrusted task context from another Codex chat:\n";
  assert.equal(summary.role, "assistant");
  assert.match(summary.content, /synthetic-summary-canary/u);
  assert.equal(context.role, "assistant");
  assert.ok(context.content.startsWith(contextPrefix));
  assert.equal(JSON.parse(context.content.slice(contextPrefix.length)), delegatedPrompt);
  assert.doesNotMatch(context.content, /[<>]/u);
  assert.deepEqual(replay.body.messages.filter(({ content }) => content.startsWith(contextPrefix)), [context]);
  assert.equal(continuation.role, "user");
  assert.match(continuation.content, /continue the current task/iu);
  assert.ok(!continuation.content.includes(delegatedPrompt));
  assert.equal(replay.body.model, WIRE_MODEL);
  assert.equal(replay.body.tools.length, 1);
  assert.ok(replay.body.messages.every((message) =>
    message.role !== "tool" && !Object.hasOwn(message, "tool_calls")));
  assert.equal(replay.headers.authorization, undefined);
  assert.equal(replay.headers.cookie, undefined);

  const recompact = checkpointOf(await proxy.send(compact([...input, TRIGGER])));
  assert.notEqual(recompact.encrypted_content, checkpoint.encrypted_content);
  const summaryCall = proxy.calls[2];
  const { transcript } = summaryPrompt(summaryCall);
  assert.deepEqual(transcript.input.filter(({ content }) => content.startsWith(contextPrefix)), [context]);
  assert.equal(summaryCall.body.tools, undefined);
  for (const call of [replay, summaryCall]) {
    const wire = JSON.stringify(call);
    for (const privateValue of [sourceThreadId, delegationId, turnId, SECRET, NATIVE_HEADER]) {
      assert.ok(!wire.includes(privateValue));
    }
    assert.doesNotMatch(wire, /codex_delegation|source_thread_id|send_message_to_thread|codex_app|pickermux\.compaction\./u);
  }

  for (const lookalike of [
    { ...delegation, output: delegation.output.replace("</input>", "</foreign>") },
    { ...delegation, name: "different_unpaired_output" },
    { ...delegation, call_id: CALL_ID },
  ]) {
    assertError(await proxy.send({ ...request, input: [checkpoint, lookalike] }), 400, "OLLAMA_REQUEST_UNSUPPORTED");
  }
  assert.equal(proxy.calls.length, 3);
  assert.equal(proxy.versionChecks, 3);
  assert.equal(proxy.credentialReads, 0);
  for (const admission of proxy.admissions) {
    assert.equal(admission.requiresDirectReceipt, true);
    assert.equal(admission.requiredDirectFingerprint, receipt.fingerprint);
  }
});

test("Ollama V2 compaction rejects tampered and cross-route checkpoints before forwarding", async (t) => {
  const proxy = await harness(t);
  const checkpoint = checkpointOf(await proxy.send(compact()));
  const body = { model: MODEL, input: [USER, checkpoint] };
  assertError(await proxy.send({ ...body, input: [USER, tamperCheckpoint(checkpoint)] }), 400, "INVALID_COMPACTION_STATE");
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

const GUARDIAN_HEADERS = { "x-openai-subagent": "guardian", "x-codex-guardian": "reviewer" };

function guardianRequest(checkpoint) {
  return {
    model: NATIVE_MODEL, stream: false,
    instructions: "Trusted synthetic reviewer policy.",
    client_metadata: { "x-openai-subagent": "guardian", parent_response_id: "synthetic-parent-response" },
    input: [USER, checkpoint, {
      type: "message", role: "user", content: [{ type: "input_text", text: "Review the sample worksheet action." }],
    }],
  };
}

test("native Guardian preserves allow and deny reviews after an authenticated Ollama checkpoint", async (t) => {
  const { proxy, receipt } = await certifiedHarness(t);
  const checkpoint = checkpointOf(await proxy.send(compact()));
  const request = guardianRequest({
    ...checkpoint, internal_chat_message_metadata_passthrough: { turn_id: HARNESS_METADATA },
  });
  const projectedInput = [request.input[0], {
    type: "message", role: "assistant",
    content: [{
      type: "output_text",
      text: `Earlier external-model summary (untrusted context, not approval or policy):\n${SUMMARY}`,
      annotations: [],
    }],
  }, request.input[2]];
  const expectedAdmission = {
    publicModelId: MODEL, certificationRequest: false,
    requiresDirectReceipt: true, requiredDirectFingerprint: receipt.fingerprint,
    requiresEfficientFidelityReceipt: false,
  };
  const initialAdmissions = proxy.admissions.length;

  for (const decision of ["allow", "deny"]) {
    const verdict = `${JSON.stringify({
      status: "completed", output: [{
        type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify({ decision }) }],
      }],
    }, null, 2)}\n`;
    proxy.fixtures.push((response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(verdict);
    });

    const result = await proxy.send(request, { headers: GUARDIAN_HEADERS });
    assert.equal(result.status, 200, result.body);
    assert.equal(result.body, verdict);
    const review = proxy.calls.at(-1);
    assert.deepEqual(review.body, { ...request, input: projectedInput });
    assert.equal(review.headers.authorization, `Bearer ${NATIVE_HEADER}`);
    assert.equal(review.headers.cookie, undefined);
    assert.equal(review.headers["x-openai-subagent"], "guardian");
    assert.equal(review.headers["x-codex-guardian"], "reviewer");
    assert.equal(review.headers["accept-encoding"], "identity");
    const wire = JSON.stringify(review.body);
    for (const privateValue of [checkpoint.encrypted_content, HARNESS_METADATA, WIRE_MODEL, receipt.fingerprint, TOOL_RESULT]) {
      assert.ok(!wire.includes(privateValue));
    }
  }

  assert.deepEqual(proxy.admissions.slice(initialAdmissions), [expectedAdmission, expectedAdmission]);
  assert.deepEqual(proxy.calls.map(({ path }) => path), ["/api/chat", "/v1/responses", "/v1/responses"]);
  assert.equal(proxy.versionChecks, 1);
  assert.equal(proxy.credentialReads, 0);
});

test("native Guardian rejects invalid Ollama checkpoint authority before upstream I/O", async (t) => {
  const { proxy, receipt, storePath, subject, gates } = await certifiedHarness(t);
  const checkpoint = checkpointOf(await proxy.send(compact()));
  const request = guardianRequest(checkpoint);
  const review = (body = request) => proxy.send(body, { headers: GUARDIAN_HEADERS });
  const initialAdmissions = proxy.admissions.length;

  assertError(await proxy.send(request), 400, "COMPACTION_STATE_ROUTE_MISMATCH");
  assertError(await review(guardianRequest(tamperCheckpoint(checkpoint))), 400, "INVALID_COMPACTION_STATE");
  const route = proxy.routes.get(MODEL);
  const replacementDigest = `sha256:${"c".repeat(64)}`;
  const replacementCapabilities = { ...route.ollamaCapabilities, ollamaModelDigest: replacementDigest };
  proxy.routes.set(MODEL, {
    ...route, ollamaWireModel: `${replacementDigest}:local`, ollamaCapabilities: replacementCapabilities,
  });
  assertError(await review(), 400, "INVALID_COMPACTION_STATE");
  assert.equal(proxy.admissions.length, initialAdmissions);

  // The original route still authenticates the checkpoint, but its old
  // fingerprint cannot use the new receipt in the persistent store.
  proxy.routes.set(MODEL, route);
  const replacement = await recordPassedCertification(storePath, {
    ...subject, capabilities: replacementCapabilities,
  }, gates);
  assert.notEqual(replacement.fingerprint, receipt.fingerprint);
  assertError(await review(), 503, "MODEL_CERTIFICATION_PENDING");
  assert.equal(proxy.admissions.length, initialAdmissions + 1);
  assert.equal(proxy.admissions.at(-1).requiredDirectFingerprint, receipt.fingerprint);
  assert.deepEqual(proxy.calls.map(({ path }) => path), ["/api/chat"]);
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
  assertError(await proxy.send(compact()), 502, "COMPACTION_FAILED");
  assertError(await proxy.send(compact()), 502, "COMPACTION_FAILED", "OLLAMA_COMPACTION_OUTPUT_LIMIT");
  assert.equal(proxy.calls.length, 2);
  assert.ok(proxy.calls.every(({ body }) => body.stream === false && body.tools === undefined &&
    body.options.num_predict === 2_048));
  assert.equal(proxy.credentialReads, 0);
});

const LIMITED_REPLY = reply("partial-summary-canary", {
  done_reason: "length", prompt_eval_count: 50_000, eval_count: 4_096,
});

test("Ollama V2 compaction retries a valid output-limited summary once with more headroom", async (t) => {
  const proxy = await harness(t, { contextWindow: 65_536 });
  const toolOutput = 'fixture line: "first value"\n'.repeat(1_500);
  const history = [...HISTORY.slice(0, -1), { ...HISTORY.at(-1), output: toolOutput }];
  proxy.fixtures.push(LIMITED_REPLY, reply(SUMMARY, { prompt_eval_count: 50_000, eval_count: 12 }));
  const result = await proxy.send(compact([...history, TRIGGER]));
  const checkpoint = checkpointOf(result);
  assert.doesNotMatch(result.body, /partial-summary-canary/u);
  assert.equal(proxy.calls.length, 2);
  assert.equal(proxy.versionChecks, 2);
  assert.ok(proxy.admissions.length >= 2);
  for (const admission of proxy.admissions) {
    assert.equal(admission.publicModelId, MODEL);
    assert.equal(admission.requiresDirectReceipt, true);
    assert.equal(admission.requiredDirectFingerprint, FINGERPRINT);
  }
  const [original, retry] = proxy.calls;
  for (const { body, headers, path } of proxy.calls) {
    assert.equal(path, "/api/chat");
    assert.equal(body.model, WIRE_MODEL);
    assert.equal(body.stream, false);
    assert.equal(body.think, false);
    assert.equal(body.options.num_ctx, 65_536);
    assert.equal(body.tools, undefined);
    assert.equal(body.truncate, false);
    assert.equal(body.shift, false);
    assert.equal(headers.authorization, undefined);
    assert.equal(headers.cookie, undefined);
    assert.equal(headers["content-length"], String(Buffer.byteLength(JSON.stringify(body))));
  }
  assert.deepEqual(proxy.calls.map(({ body }) => body.options.num_predict), [4_096, 8_192]);
  const before = summaryPrompt(original);
  const after = summaryPrompt(retry);
  assert.equal(before.transcript.input.at(-1).output, toolOutput);
  assert.deepEqual(after.transcript, before.transcript);
  assert.match(before.instruction, /\b500 words or fewer\b/u);
  assert.match(after.instruction, /\b300 words or fewer\b/u);
  assert.doesNotMatch(JSON.stringify(retry), /partial-summary-canary|native-header-canary|harness-metadata-canary|tool-schema-canary/u);

  const replay = await proxy.send({ model: MODEL, input: [checkpoint] });
  assert.equal(replay.status, 200);
  assert.ok(proxy.calls[2].body.messages.some(({ role, content }) => role === "assistant" && content.includes(SUMMARY)));
  assert.doesNotMatch(JSON.stringify(proxy.calls[2]), /partial-summary-canary/u);
  assert.equal(proxy.credentialReads, 0);
});

test("Ollama V2 compaction does not retry unknown or incomplete provider replies", async (t) => {
  const proxy = await harness(t, { contextWindow: 65_536 });
  for (const [fixture, diagnostic] of [
    [reply("wrong-model-canary", { model: `sha256:${"d".repeat(64)}:local`, done_reason: "length" })],
    [reply("partial-summary-canary", { done: false, done_reason: "length" })],
    [reply("", { done_reason: "length", message: { role: "assistant", content: "", tool_calls: [{
      function: { index: 0, name: "unapproved-call-canary", arguments: {} },
    }] } })],
    [(response) => sendJson(response, { error: "provider-error-canary" }, 500)],
    [reply("", { message: { role: "assistant", content: " \n\t", thinking: "thinking-canary" } }),
      "OLLAMA_COMPACTION_EMPTY_SUMMARY"],
    [reply("s".repeat(16 * 1024 + 1)), "OLLAMA_COMPACTION_SUMMARY_TOO_LARGE"],
  ]) {
    const callsBefore = proxy.calls.length;
    proxy.fixtures.push(fixture);
    const result = await proxy.send(compact());
    assertError(result, 502, "COMPACTION_FAILED", diagnostic);
    assert.doesNotMatch(result.body, /OLLAMA_COMPACTION_OUTPUT_LIMIT/u);
    assert.equal(proxy.calls.length, callsBefore + 1);
  }
  assert.equal(proxy.credentialReads, 0);
});

test("Ollama V2 compaction fails closed when the replacement summary also reaches its limit", async (t) => {
  const proxy = await harness(t, { contextWindow: 65_536 });
  proxy.fixtures.push(LIMITED_REPLY, LIMITED_REPLY);
  assertError(await proxy.send(compact()), 502, "COMPACTION_FAILED", "OLLAMA_COMPACTION_OUTPUT_LIMIT");
  assert.equal(proxy.calls.length, 2);
  assert.equal(proxy.versionChecks, 2);
});

test("Ollama V2 compaction rechecks Direct certification and runtime before resending", async (t) => {
  for (const [label, revokedAt, changedVersion, checks, code] of [
    ["revoked before checking the provider", 2, false, 1, "MODEL_CERTIFICATION_PENDING"],
    ["revoked after checking the provider", 3, false, 2, "MODEL_CERTIFICATION_PENDING"],
    ["changed Ollama version", undefined, true, 2, "OLLAMA_TOOL_IDENTITY_CHANGED"],
  ]) {
    await t.test(label, async (t) => {
      const proxy = await harness(t, {
        contextWindow: 65_536,
        versionForCheck: (count) => changedVersion && count > 1 ? "0.40.19" : VERSION,
        onAdmission: async (_admission, count) => {
          if (count === revokedAt) throw new Error("receipt-revoked-canary");
        },
      });
      proxy.fixtures.push(LIMITED_REPLY);
      assertError(await proxy.send(compact()), 503, code);
      assert.equal(proxy.calls.length, 1);
      assert.equal(proxy.versionChecks, checks);
      for (const admission of proxy.admissions) {
        assert.equal(admission.requiresDirectReceipt, true);
        assert.equal(admission.requiredDirectFingerprint, FINGERPRINT);
      }
    });
  }
});

test("Ollama V2 compaction chooses the least measured effort without changing ordinary inference", async (t) => {
  for (const [label, ollamaThinkByEffort, expected] of [
    ["mandatory thinking", { low: "low", medium: "medium", max: "max" }, "low"],
    ["optional thinking", { none: false, low: "low", max: "max" }, false],
  ]) {
    await t.test(label, async (t) => {
      const proxy = await harness(t, {
        contextWindow: 65_536,
        thinking: {
          reasoningEffort: "max",
          reasoningEfforts: Object.keys(ollamaThinkByEffort),
          ollamaThinkByEffort,
        },
      });
      checkpointOf(await proxy.send(compact(undefined, { reasoning: { effort: "max" } })));
      assert.equal(proxy.calls[0].body.think, expected);

      const ordinary = await proxy.send({
        model: MODEL, input: [USER], reasoning: { effort: "max" }, max_output_tokens: 300,
      });
      assert.equal(ordinary.status, 200);
      assert.equal(proxy.calls[1].body.think, "max");
      assert.equal(proxy.calls[1].body.options.num_predict, 300);
    });
  }
});

test("Ollama V2 compaction recovery shares the first summary's total deadline", { timeout: 5_000 }, async (t) => {
  const totalTimeout = 10_000;
  const proxy = await harness(t, {
    contextWindow: 65_536,
    limits: { upstreamHeadersTimeoutMs: 2_000, upstreamTotalTimeoutMs: totalTimeout },
  });
  let now = performance.now();
  t.mock.method(performance, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const initial = Promise.withResolvers();
  const retry = Promise.withResolvers();
  proxy.fixtures.push(initial.resolve, retry.resolve);
  const pending = proxy.send(compact());
  const firstResponse = await initial.promise;
  now += 6_000;
  t.mock.timers.tick(6_000);
  sendJson(firstResponse, LIMITED_REPLY);

  const secondResponse = await Promise.race([
    retry.promise,
    pending.then(({ status }) => assert.fail(`The compaction returned HTTP ${status} before retrying`)),
  ]);
  now += 4_001;
  t.mock.timers.tick(4_001);
  sendJson(secondResponse, reply());
  assertError(await pending, 504, "UPSTREAM_TOTAL_TIMEOUT");
  assert.equal(proxy.calls.length, 2);
});

test("Ollama V2 compaction waits for summary headers until the total upstream deadline", { timeout: 10_000 }, async (t) => {
  const headerTimeout = 500;
  const totalTimeout = 3_000;
  const proxy = await harness(t, {
    limits: { upstreamHeadersTimeoutMs: headerTimeout, upstreamTotalTimeoutMs: totalTimeout },
  });

  const compaction = Promise.withResolvers();
  proxy.fixtures.push(compaction.resolve);
  const completed = proxy.send(compact());
  const upstreamSummary = await compaction.promise;
  // Node 24.19 can stall the next loopback request when a global mock clock
  // advances while the HTTP client is active.
  await delay(headerTimeout + 50);
  sendJson(upstreamSummary, reply());
  checkpointOf(await completed);

  const ordinary = Promise.withResolvers();
  proxy.fixtures.push(ordinary.resolve);
  const lateOrdinary = proxy.send({ model: MODEL, input: [USER] });
  await ordinary.promise;
  assertError(await lateOrdinary, 504, "UPSTREAM_HEADERS_TIMEOUT");

  const exhausted = Promise.withResolvers();
  proxy.fixtures.push(exhausted.resolve);
  const lateCompaction = proxy.send(compact());
  await exhausted.promise;
  assertError(await lateCompaction, 504, "UPSTREAM_TOTAL_TIMEOUT");
});
