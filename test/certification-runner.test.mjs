import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { inflateSync } from "node:zlib";

import {
  certificationSubjectForModel,
  runEfficientFidelityCertification,
  runModelCertification,
  runOllamaVisionCertification,
} from "../src/certification-runner.mjs";
import { CERTIFICATION_HEADER } from "../src/certification-transport.mjs";
import {
  EFFICIENT_FIDELITY_CERTIFICATION_GATE,
  REQUIRED_CERTIFICATION_GATES,
  computeCertificationFingerprint,
} from "../src/model-certification.mjs";

const CERTIFICATION_TOKEN = "certification-runtime-instance-0123456789";

function jsonResponse(
  payload,
  status = 200,
  contentType = "application/json",
) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": contentType },
  });
}

function sseResponse(events, contentType = "text/event-stream") {
  const body = events
    .map(({ type, data }) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
    .join("");
  return new Response(body, {
    status: 200,
    headers: { "content-type": contentType },
  });
}

function rawSseResponse(source, headers = {}) {
  return new Response(source, {
    status: 200,
    headers: {
      "content-type": "text/event-stream",
      ...headers,
    },
  });
}

function chunkedResponse(chunks, {
  contentType,
  contentLength,
  onCancel,
} = {}) {
  const encodedChunks = chunks.map((chunk) =>
    typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk,
  );
  let index = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (index >= encodedChunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encodedChunks[index]);
      index += 1;
    },
    cancel() {
      onCancel?.();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": contentType,
      ...(contentLength === undefined
        ? {}
        : { "content-length": contentLength }),
    },
  });
}

function namespaceCallFixture(overrides = {}) {
  return {
    type: "function_call",
    namespace: "p3_certification",
    name: "confirm",
    call_id: "call-namespace-fixture",
    status: "completed",
    arguments: "{}",
    ...overrides,
  };
}

function namespaceDoneEvent(call = namespaceCallFixture()) {
  return {
    type: "response.output_item.done",
    data: {
      type: "response.output_item.done",
      item: call,
    },
  };
}

function namespaceAddedEvent(call = namespaceCallFixture()) {
  return {
    type: "response.output_item.added",
    data: {
      type: "response.output_item.added",
      item: {
        ...call,
        arguments: "",
        status: "in_progress",
      },
    },
  };
}

function completedEvent(response) {
  return {
    type: "response.completed",
    data: {
      type: "response.completed",
      ...(response === undefined ? {} : { response }),
    },
  };
}

function efficientSearchCallFixture(overrides = {}) {
  return {
    id: "item-search-fixture",
    type: "tool_search_call",
    execution: "client",
    call_id: "call-search-fixture",
    status: "completed",
    arguments: { query: "certification confirmation", limit: 1 },
    ...overrides,
  };
}

function successfulEfficientSearchEvents(call = efficientSearchCallFixture()) {
  return [
    { type: "response.created", data: { type: "response.created" } },
    {
      type: "response.output_item.done",
      data: {
        type: "response.output_item.done",
        item: call,
      },
    },
    completedEvent(),
  ];
}

function successfulP3Responses({
  textStatus = "completed",
  text = "P3_TEXT_OK",
  textOutput = [],
  streamText = "P3_STREAM_OK",
  streamOutputItems = [],
  directStatus = "completed",
  directCallStatus = "completed",
  directOutput = [],
  toolResultStatus = "completed",
  namespaceStatus = "completed",
  namespaceCallStatus = "completed",
  namespaceOutput = [],
  namespaceEvents,
  longStatus = "completed",
  jsonContentType = "application/json",
  sseContentType = "text/event-stream",
} = {}) {
  const namespaceCall = namespaceCallFixture();
  return [
    jsonResponse({
      status: textStatus,
      output: [
        { content: [{ type: "output_text", text }] },
        ...textOutput,
      ],
    }, 200, jsonContentType),
    sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_text.delta",
        data: { type: "response.output_text.delta", delta: streamText },
      },
      ...streamOutputItems,
      {
        type: "response.completed",
        data: {
          type: "response.completed",
          response: { status: "completed" },
        },
      },
    ], sseContentType),
    jsonResponse({
      id: "resp-direct-fixture",
      status: directStatus,
      output: [
        {
          type: "function_call",
          name: "p3_direct_confirm",
          call_id: "call-direct-fixture",
          status: directCallStatus,
          arguments: '{"marker":"P3_FUNCTION_OK"}',
        },
        ...directOutput,
      ],
    }, 200, jsonContentType),
    jsonResponse({
      status: toolResultStatus,
      output: [
        {
          content: [{ type: "output_text", text: "P3_TOOL_RESULT_OK" }],
        },
      ],
    }, 200, jsonContentType),
    jsonResponse({
      status: namespaceStatus,
      output: [
        { ...namespaceCall, status: namespaceCallStatus },
        ...namespaceOutput,
      ],
    }, 200, jsonContentType),
    sseResponse(namespaceEvents ?? [
      namespaceDoneEvent(namespaceCall),
      completedEvent({
        status: "completed",
        output: [namespaceCall],
      }),
    ], sseContentType),
    jsonResponse({
      status: longStatus,
      output: [{ content: [{ type: "output_text", text: "P3_LONG_OK" }] }],
      usage: { input_tokens: 4_096 },
    }, 200, jsonContentType),
  ];
}

async function assertP3Rejects(responses, pattern, expectedRequests) {
  let requestCount = 0;
  await assert.rejects(
    runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => {
        requestCount += 1;
        return responses.shift();
      },
      timeoutMs: 5_000,
    }),
    pattern,
  );
  assert.equal(requestCount, expectedRequests);
}

function resultReplayProbeHarness({
  responses = successfulP3Responses(),
  toolResultResponse = (output) => ({
    status: "completed",
    output: [{ content: [{ type: "output_text", text: output }] }],
  }),
} = {}) {
  const requests = [];
  return {
    requests,
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      const fixtureResponse = responses.shift();
      if (body.tool_choice !== "none" || !Array.isArray(body.input)) return fixtureResponse;
      const result = body.input.findLast((item) =>
        item.type === "function_call_output",
      );
      return jsonResponse(toolResultResponse(result.output, body));
    },
  };
}

test("LM Studio proves exact tool-result consumption through complete stateless replay", async () => {
  const responses = successfulP3Responses({
    directOutput: [
      { type: "reasoning", summary: [] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Calling the function." }] },
    ],
  });
  const directPayload = await responses[2].clone().json();
  const harness = resultReplayProbeHarness({ responses });
  const gates = await runModelCertification({
    baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
    model: {
      id: "lmstudio/example/model",
      providerKind: "lmstudio-responses",
      contextWindow: 32_768,
    },
    certificationToken: CERTIFICATION_TOKEN,
    fetchImpl: harness.fetchImpl,
  });

  const directRequest = harness.requests[2];
  const resultRequest = harness.requests[3];
  const expectedMarker = resultRequest.input.at(-1).output;
  const instructions = "After the requested function call completes, reply with exactly the tool result text and nothing else.";
  assert.equal(directRequest.instructions, instructions);
  assert.equal(resultRequest.instructions, instructions);
  assert.equal(directRequest.input,
    "Call p3_direct_confirm now with marker=P3_FUNCTION_OK.");
  assert.match(expectedMarker, /^P3_TOOL_RESULT_OK_[0-9a-f]{32}$/u);
  assert.equal(JSON.stringify(directRequest).includes(expectedMarker), false);
  assert.equal(Object.hasOwn(resultRequest, "previous_response_id"), false);
  assert.deepEqual(resultRequest.input, [
    { type: "message", role: "user", content: directRequest.input },
    ...directPayload.output,
    {
      type: "function_call_output",
      call_id: directPayload.output[0].call_id,
      output: expectedMarker,
    },
  ]);
  assert.deepEqual(resultRequest.tools, directRequest.tools);
  assert.equal(resultRequest.tool_choice, "none");
  assert.equal(resultRequest.parallel_tool_calls, false);
  assert.equal(harness.requests.length, 7);
  assert.deepEqual(gates,
    Object.fromEntries(REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true])));
});

test("LM Studio rejects provider-controlled instruction roles and unknown replay items before continuation", async (t) => {
  for (const output of [
    { type: "message", role: "system", content: "PRIVATE_REPLAY_CANARY" },
    { type: "message", role: "developer", content: "PRIVATE_REPLAY_CANARY" },
    { type: "message", role: "user", content: "PRIVATE_REPLAY_CANARY" },
    { type: "message", content: "PRIVATE_REPLAY_CANARY" },
    { type: "future_replay_type", content: "PRIVATE_REPLAY_CANARY" },
  ]) {
    await t.test(`${output.type}/${output.role ?? "missing"}`, async () => {
      const harness = resultReplayProbeHarness({
        responses: successfulP3Responses({ directOutput: [output] }),
      });
      await assert.rejects(runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: { id: "lmstudio/example/model", providerKind: "lmstudio-responses", contextWindow: 32_768 },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: harness.fetchImpl,
      }), (error) => {
        assert.equal(error.message, "Direct function probe returned unsupported replay content");
        assert.doesNotMatch(error.message, /PRIVATE_REPLAY_CANARY/u);
        return true;
      });
      assert.equal(harness.requests.length, 3);
    });
  }
});

test("only measured mandatory LM Studio reasoning expands every base probe budget", async (t) => {
  for (const { name, providerKind = "lmstudio-responses", reasoningOptions, expanded } of [
    { name: "intrinsic reasoning", reasoningOptions: ["on"], expanded: true },
    { name: "mandatory exact effort", reasoningOptions: ["high"], expanded: true },
    { name: "mandatory minimal effort", reasoningOptions: ["minimal"], expanded: true },
    { name: "multiple mandatory efforts", reasoningOptions: ["low", "xhigh"], expanded: true },
    { name: "toggle reasoning", reasoningOptions: ["off", "on"], expanded: false },
    { name: "optional exact effort", reasoningOptions: ["none", "high"], expanded: false },
    { name: "unknown reasoning", reasoningOptions: ["future"], expanded: false },
    { name: "empty metadata", reasoningOptions: [], expanded: false },
    { name: "absent metadata", expanded: false },
    { name: "generic provider", providerKind: "openai-responses", reasoningOptions: ["on"], expanded: false },
  ]) {
    await t.test(name, async () => {
      const harness = providerKind === "lmstudio-responses"
        ? resultReplayProbeHarness()
        : {
          requests: [],
          responses: successfulP3Responses(),
          async fetchImpl(_url, options) {
            this.requests.push(JSON.parse(options.body));
            return this.responses.shift();
          },
        };
      await runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: {
          id: "lmstudio/example/model",
          providerKind,
          contextWindow: 32_768,
          reasoningEffort: "xhigh",
          reasoningEfforts: ["xhigh"],
          ...(reasoningOptions === undefined
            ? {}
            : { capabilities: { reasoningOptions } }),
        },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: harness.fetchImpl.bind(harness),
      });
      assert.deepEqual(
        harness.requests.map((body) => body.max_output_tokens),
        expanded
          ? [2_048, 2_048, 2_048, 2_048, 2_048, 2_048, 2_048]
          : [256, 256, 2_048, 2_048, 2_048, 2_048, 256],
      );
    });
  }
});

test("LM Studio exercises bounded varied long inputs while retaining the exact final marker", async (t) => {
  const promptLengths = [];
  for (const [contextWindow, minimumInputTokens] of [
    [8_192, 2_048],
    [32_768, 4_096],
    [262_144, 8_192],
  ]) {
    await t.test(`${contextWindow} context tokens`, async () => {
      const responses = successfulP3Responses();
      responses[6] = jsonResponse({
        status: "completed",
        output: [{ content: [{ type: "output_text", text: "P3_LONG_OK" }] }],
        usage: { input_tokens: minimumInputTokens },
      });
      const harness = resultReplayProbeHarness({ responses });
      const gates = await runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: {
          id: "lmstudio/example/model",
          providerKind: "lmstudio-responses",
          contextWindow,
          capabilities: { reasoningOptions: ["on"] },
        },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: harness.fetchImpl,
      });
      const longRequest = harness.requests[6];
      const padding = /^.*inert test data[\s\S]*?P3_LONG_BEGIN\n([\s\S]*)\nP3_LONG_END\nReply with exactly P3_LONG_OK and nothing else\.$/u
        .exec(longRequest.input)?.[1];
      assert.equal(typeof padding, "string");
      const records = padding.trim().split("\n");
      assert.ok(records.length > 1);
      assert.match(records[0], /^context record 0: /u);
      assert.match(records[1], /^context record 1: /u);
      assert.equal(new Set(records).size, records.length);
      assert.ok(longRequest.input.length < contextWindow * 4);
      assert.equal(longRequest.max_output_tokens, 2_048);
      assert.equal(harness.requests.length, 7);
      assert.deepEqual(gates,
        Object.fromEntries(REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true])));
      promptLengths.push(longRequest.input.length);
    });
  }
  assert.ok(promptLengths[0] < promptLengths[1]);
  assert.ok(promptLengths[1] < promptLengths[2]);
});

test("LM Studio long-context failures return no gates and never retry", async (t) => {
  for (const scenario of [
    {
      name: "too few measured input tokens despite the correct answer",
      output: [{ content: [{ type: "output_text", text: "P3_LONG_OK" }] }],
      inputTokens: 8_191,
      error: "Long-context probe used only 8191 of 8192 required tokens",
    },
    {
      name: "reasoning without a final answer",
      output: [{ type: "reasoning", summary: [] }],
      inputTokens: 8_192,
      error: "Long-context probe did not return P3_LONG_OK",
    },
    {
      name: "wrong final marker",
      output: [{ content: [{ type: "output_text", text: "PRIVATE_WRONG_LONG_MARKER" }] }],
      inputTokens: 8_192,
      error: "Long-context probe did not return P3_LONG_OK",
    },
  ]) {
    await t.test(scenario.name, async () => {
      const responses = successfulP3Responses();
      responses[6] = jsonResponse({
        status: "completed",
        output: scenario.output,
        usage: { input_tokens: scenario.inputTokens },
      });
      const harness = resultReplayProbeHarness({ responses });
      let returnedGates;
      await assert.rejects(async () => {
        returnedGates = await runModelCertification({
          baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
          model: {
            id: "lmstudio/example/model",
            providerKind: "lmstudio-responses",
            contextWindow: 262_144,
            capabilities: { reasoningOptions: ["on"] },
          },
          certificationToken: CERTIFICATION_TOKEN,
          fetchImpl: harness.fetchImpl,
        });
      }, (error) => {
        assert.equal(error.message, scenario.error);
        assert.doesNotMatch(error.message, /PRIVATE_WRONG_LONG_MARKER/u);
        return true;
      });
      assert.equal(returnedGates, undefined);
      assert.equal(harness.requests.length, 7);
    });
  }
});

test("LM Studio rejects acknowledgements and malformed tool-result evidence without retries or disclosure", async (t) => {
  const privateResponse = "PRIVATE_PROVIDER_RESPONSE_CANARY";
  const cases = [
    { name: "prior function marker", text: () => "P3_FUNCTION_OK" },
    { name: "old fixed result marker", text: () => "P3_TOOL_RESULT_OK" },
    { name: "acknowledgement", text: () => `The function call was confirmed. ${privateResponse}` },
    { name: "extra text", text: (marker) => `${marker} ${privateResponse}` },
    { name: "missing final answer", output: () => [{ type: "reasoning", summary: [] }] },
    { name: "additional invocation", output: (marker) => [
      { content: [{ type: "output_text", text: marker }] },
      { type: "function_call", name: "p3_direct_confirm", call_id: "call-extra", arguments: "{}" },
    ] },
    { name: "incomplete response", text: (marker) => marker, status: "incomplete" },
  ];
  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      let expectedMarker;
      const harness = resultReplayProbeHarness({
        toolResultResponse: (marker) => {
          expectedMarker = marker;
          return {
            status: scenario.status ?? "completed",
            output: scenario.output
              ? scenario.output(marker)
              : [{ content: [{ type: "output_text", text: scenario.text(marker) }] }],
          };
        },
      });
      await assert.rejects(
        runModelCertification({
          baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
          model: {
            id: "lmstudio/example/model",
            providerKind: "lmstudio-responses",
            contextWindow: 32_768,
          },
          certificationToken: CERTIFICATION_TOKEN,
          fetchImpl: harness.fetchImpl,
        }),
        (error) => {
          assert.equal(error.message, scenario.status
            ? "Tool-result probe did not complete successfully"
            : "Tool-result probe did not return the expected tool-result marker");
          assert.equal(error.message.includes(expectedMarker), false);
          assert.equal(error.message.includes(privateResponse), false);
          assert.equal(error.cause, undefined);
          return true;
        },
      );
      assert.equal(harness.requests.length, 4);
    });
  }
});

test("MLX certification honors its output bound and proves stateless tool-result replay", async () => {
  const responses = successfulP3Responses();
  const bodies = [];
  const gates = await runModelCertification({
    baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
    model: { id: "mlx/example", providerKind: "mlx-chat-completions", contextWindow: 8192,
      capabilities: { mlxMaxOutputTokens: 128 } },
    certificationToken: CERTIFICATION_TOKEN,
    fetchImpl: async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return responses.shift();
    },
  });
  assert.equal(bodies.length, 7);
  assert.ok(bodies.every((body) => body.max_output_tokens === 128));
  assert.equal(Object.hasOwn(bodies[3], "previous_response_id"), false);
  assert.equal(bodies[3].input.length, 3);
  assert.equal(bodies[3].input[0].role, "user");
  assert.equal(bodies[3].input[1].type, "function_call");
  assert.equal(bodies[3].input[2].type, "function_call_output");
  assert.equal(bodies[3].input[1].call_id, bodies[3].input[2].call_id);
  assert.deepEqual(gates, Object.fromEntries(REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true])));
});

function reviewedOllama(overrides = {}) {
  return {
    id: "ollama/tool-example:latest", upstreamId: "tool-example:latest", providerId: "ollama",
    providerKind: "ollama-chat", contextWindow: 8_192,
    reasoningEffort: "high", reasoningEfforts: ["none", "high"],
    ollamaThinkByEffort: { none: false, high: true },
    capabilities: {
      ollamaToolProtocol: "pickermux-ollama-chat-tools-v1",
      ollamaModelDigest: `sha256:${"a".repeat(64)}`,
      ollamaVersion: "0.40.18",
    },
    ...overrides,
  };
}

function imageAnswer(dataUrl) {
  const [mediaType, base64] = dataUrl.split(",");
  assert.equal(mediaType, "data:image/png;base64");
  const png = Buffer.from(base64, "base64");
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.toString("ascii", 12, 16), "IHDR");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(png.toString("ascii", 37, 41), "IDAT");
  const pixels = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  assert.equal(pixels.length, height * (1 + width * 3));
  const colors = {
    "239,36,32": "red",
    "26,176,58": "green",
    "37,98,235": "blue",
    "250,225,19": "yellow",
    "145,45,192": "purple",
    "248,125,23": "orange",
  };
  const names = [0, 1, 2, 3].map((stripe) => {
    const position = 1 + width / 4 * stripe * 3;
    return colors[[...pixels.subarray(position, position + 3)].join(",")];
  });
  assert.ok(names.every(Boolean));
  assert.equal(new Set(names).size, 4);
  return names.join(", ");
}

test("vision-only certification sends synthetic inline images at every picker effort", async () => {
  const model = reviewedOllama({
    capabilities: {},
    ollamaVision: { ollamaModelDigest: `sha256:${"a".repeat(64)}`, ollamaVersion: "0.40.18" },
  });
  const seen = [];
  const progress = [];
  const result = await runOllamaVisionCertification({
    baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
    model,
    certificationToken: CERTIFICATION_TOKEN,
    onProgress: (event) => progress.push(event),
    async fetchImpl(_url, request) {
      assert.equal(request.headers[CERTIFICATION_HEADER], CERTIFICATION_TOKEN);
      const body = JSON.parse(request.body);
      assert.equal(body.model, model.id);
      assert.equal(body.stream, false);
      assert.equal(body.tools, undefined);
      assert.equal(body.tool_choice, undefined);
      assert.equal(body.input.length, 1);
      assert.equal(body.input[0].role, "user");
      const [text, image] = body.input[0].content;
      assert.equal(text.type, "input_text");
      assert.equal(image.type, "input_image");
      assert.equal(image.detail, "auto");
      seen.push(body.reasoning.effort);
      return jsonResponse({
        status: "completed",
        output: [{
          type: "message", role: "assistant",
          content: [{ type: "output_text", text: imageAnswer(image.image_url) }],
        }],
      });
    },
  });
  assert.deepEqual(seen, ["none", "high"]);
  assert.deepEqual(progress, [1, 2].map((effortIndex) => ({
    phase: "ollama-vision", effortIndex, effortTotal: 2,
  })));
  assert.deepEqual(result, { vision: true });
});

test("vision certification fails closed on unreviewed identity, wrong visual answers and tool calls", async () => {
  const baseUrl = "http://127.0.0.1:4210/c/test-capability/v1";
  await assert.rejects(runOllamaVisionCertification({
    baseUrl,
    model: reviewedOllama(),
    certificationToken: CERTIFICATION_TOKEN,
    fetchImpl: () => assert.fail("Unreviewed models may not be probed"),
  }), /requires a reviewed local model identity/u);
  const model = reviewedOllama({
    ollamaVision: { ollamaModelDigest: `sha256:${"a".repeat(64)}`, ollamaVersion: "0.40.18" },
  });
  for (const withTool of [false, true]) {
    let calls = 0;
    await assert.rejects(runOllamaVisionCertification({
      baseUrl, model, certificationToken: CERTIFICATION_TOKEN,
      async fetchImpl(_url, request) {
        calls += 1;
        const body = JSON.parse(request.body);
        const text = withTool ? imageAnswer(body.input[0].content[1].image_url) : "private-response-canary";
        const output = [{
          type: "message", role: "assistant", content: [{ type: "output_text", text }],
        }];
        if (withTool) output.push({ type: "function_call", name: "private-name" });
        return jsonResponse({ status: "completed", output });
      },
    }), { message: "Ollama image probe did not identify the expected visual pattern" });
    assert.equal(calls, 1);
  }
});

test("Ollama certification measures every discovered effort using a distinct result marker", async () => {
  const model = reviewedOllama({
    contextWindow: 4_096, reasoningEffort: "medium", reasoningEfforts: ["none", "low", "medium", "xhigh"],
    ollamaThinkByEffort: { none: false, low: "low", medium: "medium", xhigh: "xhigh" },
  });
  const alternatives = ["none", "low", "xhigh"];
  const responses = successfulP3Responses();
  const assistantMessage = {
    id: "msg-namespace-fixture", type: "message", status: "completed", role: "assistant",
    content: [{ type: "output_text", text: "Calling the available function." }],
  };
  for (const effort of alternatives) {
    const call = namespaceCallFixture({ call_id: `call-${effort}` });
    responses.push(sseResponse([
      namespaceDoneEvent(call),
      completedEvent({ status: "completed", output: [assistantMessage, call] }),
    ]), undefined);
  }
  const harness = resultReplayProbeHarness({ responses });
  const progress = [];
  const gates = await runModelCertification({
    baseUrl: "http://127.0.0.1:4210/c/test-capability/v1", model,
    certificationToken: CERTIFICATION_TOKEN, fetchImpl: harness.fetchImpl,
    onProgress: (event) => progress.push(event),
  });
  assert.equal(harness.requests.length, 13);
  assert.ok(harness.requests.every((request) => request.max_output_tokens === 1_024));
  assert.ok(harness.requests.slice(0, 7).every((request) => request.reasoning.effort === "medium"));
  const direct = harness.requests[2];
  const result = harness.requests[3];
  const [user, call, output] = result.input;
  assert.deepEqual(user, { type: "message", role: "user", content: direct.input });
  assert.equal(call.type, "function_call");
  assert.equal(output.type, "function_call_output");
  assert.equal(call.call_id, output.call_id);
  assert.match(output.output, /^P3_TOOL_RESULT_OK_[0-9a-f]{32}$/u);
  assert.equal(JSON.stringify(direct).includes(output.output), false);
  assert.equal(Object.hasOwn(result, "previous_response_id"), false);
  assert.equal(result.tool_choice, "none");
  for (const probe of harness.requests.slice(4, 6)) {
    assert.deepEqual(probe.tools[0].tools[0].parameters, {
      type: "object", properties: {}, additionalProperties: false,
    });
    assert.match(probe.input, /exact name and arguments shown in its schema/u);
  }
  const markers = new Set([output.output]);
  for (const [index, effort] of alternatives.entries()) {
    const [request, followUp] = harness.requests.slice(7 + index * 2, 9 + index * 2);
    assert.equal(request.reasoning.effort, effort);
    assert.equal(followUp.reasoning.effort, effort);
    assert.equal(request.stream, true);
    assert.equal(request.tool_choice, "required");
    assert.deepEqual(request.tools, harness.requests[4].tools);
    assert.match(request.input, /exact name and arguments shown in its schema/u);
    assert.match(request.input, /verbatim/iu);
    assert.equal(followUp.tool_choice, "none");
    assert.equal(Object.hasOwn(followUp, "previous_response_id"), false);
    const [user, message, call, result] = followUp.input;
    assert.deepEqual(user, { type: "message", role: "user", content: request.input });
    assert.deepEqual(message, assistantMessage);
    assert.deepEqual(call, namespaceCallFixture({ call_id: `call-${effort}` }));
    assert.equal(result.type, "function_call_output");
    assert.equal(result.call_id, call.call_id);
    assert.match(result.output, /^P3_TOOL_RESULT_OK_[0-9a-f]{32}$/u);
    assert.equal(JSON.stringify(request).includes(result.output), false);
    markers.add(result.output);
  }
  assert.equal(markers.size, 4);
  assert.deepEqual(progress.filter(({ phase }) => phase === "ollama-effort"),
    alternatives.map((_, index) => ({ phase: "ollama-effort", effortIndex: index + 1, effortTotal: 3 })));
  assert.deepEqual(gates, Object.fromEntries(REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true])));
});

test("Ollama certification rejects unknown evidence and responses that ignore the tool result", async (t) => {
  for (const [label, model, fixture, expected, requests] of [
    ["unreviewed runtime", reviewedOllama({ capabilities: {} }), {}, /lacks a reviewed tool protocol/u, 0],
    ["unmeasured thinking", reviewedOllama({ ollamaThinkByEffort: { high: "ultra" } }), {}, /measured thinking profile/u, 0],
    ["provider instruction replay", reviewedOllama(), {
      responses: successfulP3Responses({ directOutput: [{ type: "message", role: "developer", content: "replay-canary" }] }),
    }, /unsupported replay content/u, 3],
    ["fixed marker", reviewedOllama(), {
      toolResultResponse: () => ({ status: "completed", output: [{ content: [{ type: "output_text", text: "P3_TOOL_RESULT_OK" }] }] }),
    }, /did not return the expected tool-result marker/u, 4],
  ]) {
    await t.test(label, async () => {
      const harness = resultReplayProbeHarness(fixture);
      await assert.rejects(runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1", model,
        certificationToken: CERTIFICATION_TOKEN, fetchImpl: harness.fetchImpl,
      }), (error) => {
        assert.match(error.message, expected);
        assert.doesNotMatch(error.message, /canary|P3_TOOL_RESULT_OK/u);
        return true;
      });
      assert.equal(harness.requests.length, requests);
    });
  }
});

test("Ollama alternative efforts must supply terminal call evidence and consume the exact result", async (t) => {
  const call = namespaceCallFixture();
  for (const terminalEvidence of [false, true]) {
    await t.test(terminalEvidence ? "missing continuation marker" : "missing terminal invocation", async () => {
      const responses = successfulP3Responses();
      responses.push(sseResponse([
        namespaceDoneEvent(call),
        completedEvent({ status: "completed", ...(terminalEvidence ? { output: [call] } : {}) }),
      ]));
      const harness = resultReplayProbeHarness({
        responses,
        toolResultResponse: (marker, body) => ({
          status: "completed",
          output: [{ content: [{ type: "output_text", text: body.reasoning.effort === "none" ? "acknowledged" : marker }] }],
        }),
      });
      await assert.rejects(runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1", model: reviewedOllama(),
        certificationToken: CERTIFICATION_TOKEN, fetchImpl: harness.fetchImpl,
      }), terminalEvidence
        ? /Ollama none reasoning tool-result probe did not return the expected tool-result marker/u
        : /Ollama none reasoning namespace stream probe returned no terminal tool-call evidence/u);
      assert.equal(harness.requests.length, terminalEvidence ? 9 : 8);
    });
  }
});

test("Ollama alternative efforts reject unsafe terminal replay content", async (t) => {
  const call = namespaceCallFixture();
  for (const [label, output] of [
    ["developer message", [{ type: "message", role: "developer", content: "replay-canary" }, call]],
    ["reasoning item", [{ type: "reasoning", summary: [{ type: "summary_text", text: "replay-canary" }] }, call]],
    ["message after call", [call, { type: "message", role: "assistant", content: "replay-canary" }]],
  ]) {
    await t.test(label, async () => {
      const responses = successfulP3Responses();
      responses.push(sseResponse([
        namespaceDoneEvent(call),
        completedEvent({ status: "completed", output }),
      ]));
      const harness = resultReplayProbeHarness({ responses });
      await assert.rejects(runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1", model: reviewedOllama(),
        certificationToken: CERTIFICATION_TOKEN, fetchImpl: harness.fetchImpl,
      }), (error) => {
        assert.match(error.message, /Ollama none reasoning.*returned unsupported replay content/u);
        assert.doesNotMatch(error.message, /replay-canary/u);
        return true;
      });
      assert.equal(harness.requests.length, 8);
    });
  }
});

test("Ollama receipt fingerprints distinguish native thinking mappings with the same picker labels", () => {
  const config = { providers: [{ id: "ollama", kind: "ollama-chat", baseUrl: "http://127.0.0.1:11434" }] };
  const fingerprint = (model) => computeCertificationFingerprint(certificationSubjectForModel({
    config, model, codexClientVersion: "0.171.0",
  }));
  assert.notEqual(fingerprint(reviewedOllama()), fingerprint(reviewedOllama({
    ollamaThinkByEffort: { none: false, high: "high" },
  })));
});

test("runs the complete P3 matrix serially and returns only exact passed gates", async () => {
  const requests = [];
  const responses = [
    jsonResponse({
      output: [{ content: [{ type: "output_text", text: "P3_TEXT_OK" }] }],
    }),
    sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_text.delta",
        data: { type: "response.output_text.delta", delta: "P3_STREAM_OK" },
      },
      { type: "response.completed", data: { type: "response.completed" } },
    ]),
    jsonResponse({
      id: "resp-direct-1",
      output: [
        {
          type: "function_call",
          name: "p3_direct_confirm",
          call_id: "call-direct-1",
          arguments: '{"marker":"P3_FUNCTION_OK"}',
        },
      ],
    }),
    jsonResponse({
      output: [
        {
          content: [{ type: "output_text", text: "P3_TOOL_RESULT_OK" }],
        },
      ],
    }),
    jsonResponse({
      output: [
        {
          type: "function_call",
          namespace: "p3_certification",
          name: "confirm",
          call_id: "call-namespace-1",
          arguments: "{}",
        },
      ],
    }),
    sseResponse([
      {
        type: "response.output_item.done",
        data: {
          type: "response.output_item.done",
          item: {
            type: "message",
            content: [{ type: "output_text", text: "ignore this done item" }],
          },
        },
      },
      {
        type: "response.output_item.done",
        data: {
          type: "response.output_item.done",
          item: {
            type: "function_call",
            namespace: "p3_certification",
            name: "confirm",
            call_id: "call-2",
            arguments: "{}",
          },
        },
      },
      { type: "response.completed", data: { type: "response.completed" } },
    ]),
    jsonResponse({
      output: [{ content: [{ type: "output_text", text: "P3_LONG_OK" }] }],
      usage: { input_tokens: 4_096 },
    }),
  ];

  let active = 0;
  let maximumActive = 0;
  const fetchImpl = async (url, options) => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    try {
      requests.push({
        url,
        body: JSON.parse(options.body),
        certificationToken: options.headers[CERTIFICATION_HEADER],
      });
      return responses.shift();
    } finally {
      active -= 1;
    }
  };

  const progress = [];
  const gates = await runModelCertification({
    baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
    model: { id: "lmstudio/example/model", contextWindow: 32_768 },
    certificationToken: CERTIFICATION_TOKEN,
    fetchImpl,
    timeoutMs: 5_000,
    onProgress: (event) => {
      assert.equal(requests.length, progress.length);
      progress.push(event);
    },
  });

  assert.deepEqual(progress, [
    "text", "stream", "function", "toolResult", "parameterless",
    "namespaceStream", "longContext",
  ].map((probe) => ({ phase: "probe", probe })));
  assert.equal(maximumActive, 1);
  assert.equal(requests.length, 7);
  assert.ok(requests.every((entry) => entry.url.endsWith("/responses")));
  assert.ok(
    requests.every(
      (entry) => entry.certificationToken === CERTIFICATION_TOKEN,
    ),
  );
  assert.equal(requests[1].body.stream, true);
  assert.equal(requests[2].body.tools[0].type, "function");
  assert.equal(requests[2].body.max_output_tokens, 2_048);
  assert.equal(requests[2].body.tools[0].name, "p3_direct_confirm");
  assert.equal(requests[2].body.tool_choice.type, "function");
  assert.equal(requests[2].body.parallel_tool_calls, false);
  assert.equal(requests[3].body.previous_response_id, "resp-direct-1");
  assert.equal(requests[3].body.max_output_tokens, 2_048);
  assert.equal(requests[3].body.input.length, 1);
  assert.equal(requests[3].body.input[0].type, "function_call_output");
  assert.equal(requests[4].body.tools[0].type, "namespace");
  assert.equal(requests[4].body.max_output_tokens, 2_048);
  assert.deepEqual(requests[4].body.tools[0].tools[0].parameters, {});
  assert.equal(requests[4].body.tool_choice.type, "namespace");
  assert.equal(requests[4].body.parallel_tool_calls, false);
  assert.equal(requests[5].body.stream, true);
  assert.equal(requests[5].body.max_output_tokens, 2_048);
  assert.equal(requests[5].body.tool_choice.type, "namespace");
  assert.equal(requests[5].body.parallel_tool_calls, false);
  assert.match(requests[6].body.input, /P3_LONG_BEGIN[\s\S]*P3_LONG_END/u);
  assert.deepEqual(
    gates,
    Object.fromEntries(REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true])),
  );
});

test("rejects unsuccessful status on every JSON probe", async (t) => {
  const cases = [
    {
      name: "failed text marker",
      responses: () => successfulP3Responses({ textStatus: "failed" }),
      pattern: /Text probe did not complete successfully/u,
      requestCount: 1,
    },
    {
      name: "incomplete direct response",
      responses: () => successfulP3Responses({ directStatus: "incomplete" }),
      pattern: /Direct function probe did not complete successfully/u,
      requestCount: 3,
    },
    {
      name: "failed tool-result response",
      responses: () => successfulP3Responses({ toolResultStatus: "failed" }),
      pattern: /Tool-result probe did not complete successfully/u,
      requestCount: 4,
    },
    {
      name: "incomplete namespace response",
      responses: () => successfulP3Responses({ namespaceStatus: "incomplete" }),
      pattern:
        /Parameterless namespace JSON probe did not complete successfully/u,
      requestCount: 5,
    },
    {
      name: "failed long-context response",
      responses: () => successfulP3Responses({ longStatus: "failed" }),
      pattern: /Long-context probe did not complete successfully/u,
      requestCount: 7,
    },
  ];

  for (const entry of cases) {
    await t.test(entry.name, () =>
      assertP3Rejects(entry.responses(), entry.pattern, entry.requestCount),
    );
  }
});

test("requires a successful plain JSON response despite valid evidence", async (t) => {
  await t.test("plain object", () =>
    assertP3Rejects(
      [jsonResponse(["P3_TEXT_OK"])],
      /Text probe did not complete successfully/u,
      1,
    ),
  );

  await t.test("error with exact marker", () =>
    assertP3Rejects(
      [jsonResponse({
        status: "completed",
        error: { code: "probe_failed" },
        output: [
          { content: [{ type: "output_text", text: "P3_TEXT_OK" }] },
        ],
      })],
      /Text probe did not complete successfully/u,
      1,
    ),
  );

  await t.test("incomplete details with exact call", () => {
    const responses = successfulP3Responses();
    responses[2] = jsonResponse({
      id: "resp-direct-incomplete-details",
      status: "completed",
      incomplete_details: { reason: "max_output_tokens" },
      output: [
        {
          type: "function_call",
          name: "p3_direct_confirm",
          call_id: "call-direct-incomplete-details",
          status: "completed",
          arguments: '{"marker":"P3_FUNCTION_OK"}',
        },
      ],
    });
    return assertP3Rejects(
      responses,
      /Direct function probe did not complete successfully/u,
      3,
    );
  });
});

test("requires exact invocation-free marker evidence", async (t) => {
  await t.test("JSON marker with trailing text", () =>
    assertP3Rejects(
      successfulP3Responses({ text: "P3_TEXT_OK trailing" }),
      /Text probe did not return P3_TEXT_OK/u,
      1,
    ),
  );

  await t.test("JSON marker beside an invocation", () =>
    assertP3Rejects(
      successfulP3Responses({
        textOutput: [{ type: "custom_tool_call", call_id: "call-shadow" }],
      }),
      /Text probe did not return P3_TEXT_OK/u,
      1,
    ),
  );

  await t.test("SSE marker with trailing text", () =>
    assertP3Rejects(
      successfulP3Responses({ streamText: "P3_STREAM_OK trailing" }),
      /Stream probe did not complete the Responses SSE contract/u,
      2,
    ),
  );

  await t.test("SSE marker beside an invocation", () =>
    assertP3Rejects(
      successfulP3Responses({
        streamOutputItems: [{
          type: "response.output_item.done",
          data: {
            type: "response.output_item.done",
            item: { type: "custom_tool_call", call_id: "call-stream-shadow" },
          },
        }],
      }),
      /Stream probe did not complete the Responses SSE contract/u,
      2,
    ),
  );

  await t.test("SSE terminal text disagrees with exact deltas", () => {
    const responses = successfulP3Responses();
    responses[1] = sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_text.delta",
        data: { type: "response.output_text.delta", delta: "P3_STREAM_OK" },
      },
      completedEvent({
        status: "completed",
        output: [{
          content: [{ type: "output_text", text: "P3_STREAM_OK trailing" }],
        }],
      }),
    ]);
    return assertP3Rejects(
      responses,
      /Stream probe did not complete the Responses SSE contract/u,
      2,
    );
  });
});

test("rejects incomplete final function calls", async (t) => {
  await t.test("direct JSON", () =>
    assertP3Rejects(
      successfulP3Responses({ directCallStatus: "incomplete" }),
      /Direct function probe did not return the certified direct function call/u,
      3,
    ),
  );
  await t.test("namespace JSON", () =>
    assertP3Rejects(
      successfulP3Responses({ namespaceCallStatus: "failed" }),
      /namespace JSON probe did not return the certified namespace call/u,
      5,
    ),
  );
});

test("requires exactly one invocation from forced JSON tool probes", async (t) => {
  await t.test("direct JSON rejects an additional custom call", () =>
    assertP3Rejects(
      successfulP3Responses({
        directOutput: [{ type: "custom_tool_call", call_id: "call-extra" }],
      }),
      /Direct function probe did not return exactly one function call/u,
      3,
    ),
  );
  await t.test("namespace JSON rejects an additional call", () =>
    assertP3Rejects(
      successfulP3Responses({
        namespaceOutput: [{
          type: "web_search_call",
          call_id: "call-extra-search",
        }],
      }),
      /namespace JSON probe did not return exactly one function call/u,
      5,
    ),
  );
});

test("requires one successful terminal after the namespace SSE call", async (t) => {
  const call = namespaceCallFixture();
  const cases = [
    {
      name: "done then failed",
      events: [
        namespaceDoneEvent(call),
        {
          type: "response.failed",
          data: {
            type: "response.failed",
            response: { status: "failed" },
          },
        },
      ],
    },
    {
      name: "done then incomplete",
      events: [
        namespaceDoneEvent(call),
        {
          type: "response.incomplete",
          data: {
            type: "response.incomplete",
            response: { status: "incomplete" },
          },
        },
      ],
    },
    {
      name: "done without completed",
      events: [namespaceDoneEvent(call)],
    },
    {
      name: "duplicate completed terminal",
      events: [
        namespaceDoneEvent(call),
        completedEvent(),
        completedEvent(),
      ],
    },
    {
      name: "completed event with incomplete response",
      events: [
        namespaceDoneEvent(call),
        completedEvent({ status: "incomplete", output: [call] }),
      ],
      pattern: /Namespace stream probe returned an inconsistent response.completed terminal/u,
    },
  ];

  for (const entry of cases) {
    await t.test(entry.name, () =>
      assertP3Rejects(
        successfulP3Responses({ namespaceEvents: entry.events }),
        entry.pattern ??
          /Namespace stream probe did not return exactly one successful response.completed terminal/u,
        6,
      ),
    );
  }
});

test("rejects namespace SSE invocation cardinality and terminal drift", async (t) => {
  const call = namespaceCallFixture();
  await t.test("additional invocation", () =>
    assertP3Rejects(
      successfulP3Responses({
        namespaceEvents: [
          namespaceDoneEvent(call),
          namespaceDoneEvent({
            type: "custom_tool_call",
            call_id: "call-extra-custom",
          }),
          completedEvent(),
        ],
      }),
      /Namespace stream probe did not return exactly one completed function call/u,
      6,
    ),
  );

  await t.test("completed response changes the call id", () =>
    assertP3Rejects(
      successfulP3Responses({
        namespaceEvents: [
          namespaceDoneEvent(call),
          completedEvent({
            status: "completed",
            output: [namespaceCallFixture({ call_id: "call-changed" })],
          }),
        ],
      }),
      /Namespace stream probe returned an inconsistent terminal function call/u,
      6,
    ),
  );

  await t.test("duplicate added lifecycle", () =>
    assertP3Rejects(
      successfulP3Responses({
        namespaceEvents: [
          namespaceAddedEvent(call),
          namespaceAddedEvent(call),
          namespaceDoneEvent(call),
          completedEvent({ status: "completed", output: [call] }),
        ],
      }),
      /repeated its function-call added event/u,
      6,
    ),
  );

  await t.test("argument completion drifts from the final item", () => {
    const locatedCall = namespaceCallFixture({ id: "item-argument-drift" });
    const added = namespaceAddedEvent(locatedCall);
    added.data.item_id = locatedCall.id;
    added.data.output_index = 0;
    const done = namespaceDoneEvent(locatedCall);
    done.data.item_id = locatedCall.id;
    done.data.output_index = 0;
    return assertP3Rejects(
      successfulP3Responses({
        namespaceEvents: [
          added,
          {
            type: "response.function_call_arguments.done",
            data: {
              type: "response.function_call_arguments.done",
              item_id: locatedCall.id,
              output_index: 0,
              arguments: '{"unsafe":true}',
            },
          },
          done,
          completedEvent({ status: "completed", output: [locatedCall] }),
        ],
      }),
      /changed function arguments before item completion/u,
      6,
    );
  });

  await t.test("done call is incomplete", () => {
    const incompleteCall = namespaceCallFixture({ status: "incomplete" });
    return assertP3Rejects(
      successfulP3Responses({
        namespaceEvents: [
          namespaceDoneEvent(incompleteCall),
          completedEvent({
            status: "completed",
            output: [incompleteCall],
          }),
        ],
      }),
      /Namespace stream probe did not return the certified namespace call/u,
      6,
    );
  });
});

test("rejects an SSE error event even if completion follows", async () => {
  const responses = successfulP3Responses();
  responses[1] = sseResponse([
    { type: "response.created", data: { type: "response.created" } },
    {
      type: "error",
      data: { type: "error", code: "stream_error" },
    },
    {
      type: "response.output_text.delta",
      data: { type: "response.output_text.delta", delta: "P3_STREAM_OK" },
    },
    completedEvent({ status: "completed" }),
  ]);
  await assertP3Rejects(
    responses,
    /Certification stream returned an error event/u,
    2,
  );
});

test("parses certification SSE frames without ambiguous authority", async (t) => {
  const validStream =
    "event: response.created\n" +
    'data: {"type":"response.created"}\n\n' +
    "event: response.output_text.delta\n" +
    'data: {"type":"response.output_text.delta","delta":"P3_STREAM_OK"}\n\n' +
    "event: response.completed\n" +
    'data: {"type":"response.completed"}\n\n';

  await t.test("allows comment keepalive and one final DONE", async () => {
    const responses = successfulP3Responses();
    responses[1] = rawSseResponse(": keepalive\n\n" + validStream +
      "data: [DONE]\n\n");
    const gates = await runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    });
    assert.ok(Object.values(gates).every((value) => value === true));
  });

  const cases = [
    {
      name: "error event without data",
      source: "event: error\n\n",
      pattern: /frame without JSON data/u,
    },
    {
      name: "error event with empty data",
      source: "event: error\ndata:\n\n",
      pattern: /invalid SSE JSON/u,
    },
    {
      name: "duplicate event fields",
      source:
        "event: response.created\n" +
        "event: response.completed\n" +
        'data: {"type":"response.created"}\n\n',
      pattern: /duplicate event fields/u,
    },
    {
      name: "event and JSON types disagree",
      source:
        "event: response.completed\n" +
        'data: {"type":"response.failed"}\n\n',
      pattern: /inconsistent SSE event types/u,
    },
    {
      name: "premature DONE",
      source: "data: [DONE]\n\n" + validStream,
      pattern: /premature \[DONE\]/u,
    },
    {
      name: "duplicate DONE",
      source: validStream + "data: [DONE]\n\ndata: [DONE]\n\n",
      pattern: /data after \[DONE\]/u,
    },
    {
      name: "frame after DONE",
      source: validStream + "data: [DONE]\n\n: trailing\n\n",
      pattern: /data after \[DONE\]/u,
    },
  ];

  for (const entry of cases) {
    await t.test(entry.name, () => {
      const responses = successfulP3Responses();
      responses[1] = rawSseResponse(entry.source);
      return assertP3Rejects(responses, entry.pattern, 2);
    });
  }

  await t.test("redacts invalid SSE JSON source excerpts", async () => {
    const privateMarker = "PRIVATE_SSE_JSON_CANARY";
    const responses = successfulP3Responses();
    responses[1] = rawSseResponse(
      `event: response.created\ndata: {"private":"${privateMarker}",\n\n`,
    );
    let observed;
    await assert.rejects(
      runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: { id: "lmstudio/example/model", contextWindow: 32_768 },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: async () => responses.shift(),
        timeoutMs: 5_000,
      }),
      (error) => {
        observed = error;
        return error.message ===
          "Certification stream returned invalid SSE JSON";
      },
    );
    assert.doesNotMatch(observed.message, new RegExp(privateMarker, "u"));
    assert.equal(observed.cause, undefined);
  });
});

test("redacts malformed function argument source excerpts", async () => {
  const privateMarker = "PRIVATE_FUNCTION_ARGUMENT_CANARY";
  const responses = successfulP3Responses();
  responses[2] = jsonResponse({
    id: "resp-direct-private-arguments",
    status: "completed",
    output: [
      {
        type: "function_call",
        name: "p3_direct_confirm",
        call_id: "call-direct-private-arguments",
        status: "completed",
        arguments: `{"private":"${privateMarker}",`,
      },
    ],
  });
  let observed;
  await assert.rejects(
    runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    }),
    (error) => {
      observed = error;
      return error.message ===
        "Direct function probe returned invalid function arguments";
    },
  );
  assert.doesNotMatch(observed.message, new RegExp(privateMarker, "u"));
  assert.equal(observed.cause, undefined);
});

test("strictly validates JSON and SSE response media types", async (t) => {
  for (const contentType of [
    "application/jsonp",
    "text/plain",
    "application/json, text/plain",
  ]) {
    await t.test(`rejects JSON ${contentType}`, () =>
      assertP3Rejects(
        successfulP3Responses({ jsonContentType: contentType }),
        /Text probe returned invalid JSON Content-Type/u,
        1,
      ),
    );
  }

  await t.test("rejects JSON MIME from an SSE probe", () =>
    assertP3Rejects(
      successfulP3Responses({ sseContentType: "application/json" }),
      /Stream probe returned invalid SSE Content-Type/u,
      2,
    ),
  );

  await t.test("accepts structured JSON suffix and MIME parameters", async () => {
    const responses = successfulP3Responses({
      jsonContentType: "application/vnd.pickermux+json; charset=utf-8",
      sseContentType: "text/event-stream; charset=utf-8",
    });
    const gates = await runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    });
    assert.deepEqual(
      gates,
      Object.fromEntries(
        REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true]),
      ),
    );
  });
});

test("bounds decoded certification response bodies incrementally", async (t) => {
  const maximumBytes = 8 * 1024 * 1024;

  await t.test("accepts a valid chunked JSON body", async () => {
    const responses = successfulP3Responses();
    const payload = JSON.stringify({
      status: "completed",
      error: null,
      incomplete_details: null,
      output: [{ content: [{ type: "output_text", text: "P3_TEXT_OK" }] }],
    });
    responses[0] = chunkedResponse(
      [payload.slice(0, 17), payload.slice(17)],
      { contentType: "application/json" },
    );
    const gates = await runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    });
    assert.ok(Object.values(gates).every((value) => value === true));
  });

  await t.test("rejects declared overflow before reading", async () => {
    let canceled = false;
    const responses = successfulP3Responses();
    responses[0] = chunkedResponse(["{}"], {
      contentType: "application/json",
      contentLength: String(maximumBytes + 1),
      onCancel: () => {
        canceled = true;
      },
    });
    await assertP3Rejects(
      responses,
      /Text probe response body exceeds 8388608 bytes/u,
      1,
    );
    assert.equal(canceled, true);
  });

  await t.test("rejects chunked JSON overflow and cancels the body", async () => {
    let canceled = false;
    const responses = successfulP3Responses();
    responses[0] = chunkedResponse([
      new Uint8Array(maximumBytes / 2),
      new Uint8Array(maximumBytes / 2),
      new Uint8Array(1),
      new Uint8Array(1),
    ], {
      contentType: "application/json",
      onCancel: () => {
        canceled = true;
      },
    });
    await assertP3Rejects(
      responses,
      /Text probe response body exceeds 8388608 bytes/u,
      1,
    );
    assert.equal(canceled, true);
  });

  await t.test("does not trust a false small SSE Content-Length", async () => {
    let canceled = false;
    const responses = successfulP3Responses();
    responses[1] = chunkedResponse([
      new Uint8Array(maximumBytes),
      new Uint8Array(1),
      new Uint8Array(1),
    ], {
      contentType: "text/event-stream",
      contentLength: "1",
      onCancel: () => {
        canceled = true;
      },
    });
    await assertP3Rejects(
      responses,
      /Stream probe response body exceeds 8388608 bytes/u,
      2,
    );
    assert.equal(canceled, true);
  });

  await t.test("rejects invalid UTF-8 without exposing provider bytes", async () => {
    const privateMarker = "PRIVATE_PROVIDER_BODY_CANARY";
    const responses = successfulP3Responses();
    responses[0] = chunkedResponse([
      Buffer.from(`{"private":"${privateMarker}","value":"`, "utf8"),
      Uint8Array.from([0xff]),
      Buffer.from('"}', "utf8"),
    ], { contentType: "application/json" });
    let observed;
    await assert.rejects(
      runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: { id: "lmstudio/example/model", contextWindow: 32_768 },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: async () => responses.shift(),
        timeoutMs: 5_000,
      }),
      (error) => {
        observed = error;
        return /Text probe response body is not valid UTF-8/u.test(error.message);
      },
    );
    assert.doesNotMatch(observed.message, new RegExp(privateMarker, "u"));
    assert.equal(observed.cause, undefined);
  });

  await t.test("redacts malformed JSON source excerpts", async () => {
    const privateMarker = "PRIVATE_JSON_SYNTAX_CANARY";
    const responses = successfulP3Responses();
    responses[0] = new Response(
      `{"private":"${privateMarker}","unterminated":`,
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
    let observed;
    await assert.rejects(
      runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: { id: "lmstudio/example/model", contextWindow: 32_768 },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: async () => responses.shift(),
        timeoutMs: 5_000,
      }),
      (error) => {
        observed = error;
        return error.message === "Text probe returned invalid JSON";
      },
    );
    assert.doesNotMatch(observed.message, new RegExp(privateMarker, "u"));
    assert.equal(observed.cause, undefined);
  });
});

test("fails certification without publishing gates when a mandatory probe fails", async () => {
  await assert.rejects(
    runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => jsonResponse({ output: [] }),
      timeoutMs: 5_000,
    }),
    /Text probe did not return P3_TEXT_OK/u,
  );
});

test("rejects non-empty arguments from the parameterless namespace JSON probe", async () => {
  const responses = [
    jsonResponse({
      output: [{ content: [{ type: "output_text", text: "P3_TEXT_OK" }] }],
    }),
    sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_text.delta",
        data: { type: "response.output_text.delta", delta: "P3_STREAM_OK" },
      },
      { type: "response.completed", data: { type: "response.completed" } },
    ]),
    jsonResponse({
      id: "resp-direct-2",
      output: [
        {
          type: "function_call",
          name: "p3_direct_confirm",
          call_id: "call-direct-2",
          arguments: '{"marker":"P3_FUNCTION_OK"}',
        },
      ],
    }),
    jsonResponse({
      output: [
        {
          content: [{ type: "output_text", text: "P3_TOOL_RESULT_OK" }],
        },
      ],
    }),
    jsonResponse({
      output: [
        {
          type: "function_call",
          namespace: "p3_certification",
          name: "confirm",
          call_id: "call-namespace-2",
          arguments: '{"unexpected":true}',
        },
      ],
    }),
  ];

  await assert.rejects(
    runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    }),
    /Parameterless namespace JSON probe returned non-empty parameterless arguments/u,
  );
});

test("requires a private runtime marker before certification sends a request", async () => {
  let requested = false;
  await assert.rejects(
    runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      fetchImpl: async () => {
        requested = true;
        return jsonResponse({});
      },
      timeoutMs: 5_000,
    }),
    /Certification token/u,
  );
  assert.equal(requested, false);
});

test("certifies Efficient Fidelity with a stateless client tool-search replay", async () => {
  const requests = [];
  const responses = [
    sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_item.done",
        data: {
          type: "response.output_item.done",
          output_index: 0,
          item: {
            id: "item-search-1",
            type: "tool_search_call",
            execution: "client",
            call_id: "call-search-1",
            status: "completed",
            arguments: {
              query: "efficient fidelity certification confirmation",
              limit: 1,
            },
          },
        },
      },
      { type: "response.completed", data: { type: "response.completed" } },
    ]),
    jsonResponse({
      output: [
        {
          type: "function_call",
          namespace: "p6_efficient_fidelity",
          name: "confirm",
          call_id: "call-confirm-1",
          arguments: '{"marker":"P6_EFFICIENT_FIDELITY_OK"}',
        },
      ],
    }),
  ];
  let active = 0;
  let maximumActive = 0;
  const fetchImpl = async (url, options) => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    try {
      requests.push({
        url,
        body: JSON.parse(options.body),
        certificationToken: options.headers[CERTIFICATION_HEADER],
      });
      return responses.shift();
    } finally {
      active -= 1;
    }
  };

  const progress = [];
  const gates = await runEfficientFidelityCertification({
    baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
    model: { id: "lmstudio/example/model", contextWindow: 32_768 },
    certificationToken: CERTIFICATION_TOKEN,
    fetchImpl,
    timeoutMs: 5_000,
    onProgress: (event) => {
      assert.equal(requests.length, progress.length);
      progress.push(event);
    },
  });

  assert.deepEqual(progress, ["toolSearch", "searchedTool"].map((probe) => ({
    phase: "probe", probe,
  })));
  assert.equal(maximumActive, 1);
  assert.equal(requests.length, 2);
  assert.ok(requests.every((entry) => entry.url.endsWith("/responses")));
  assert.ok(
    requests.every(
      (entry) => entry.certificationToken === CERTIFICATION_TOKEN,
    ),
  );
  assert.ok(
    requests.every(
      (entry) => !Object.hasOwn(entry.body, "previous_response_id"),
    ),
  );
  assert.equal(requests[0].body.stream, true);
  assert.equal(requests[1].body.stream, false);
  assert.equal(requests[0].body.tool_choice, "auto");
  assert.equal(requests[1].body.tool_choice, "auto");
  assert.equal(requests[0].body.max_output_tokens, 2_048);
  assert.equal(requests[0].body.tools.length, 2);
  assert.deepEqual(
    requests[0].body.tools.map((tool) => tool.type),
    ["namespace", "tool_search"],
  );
  assert.equal(requests[0].body.tools[0].tools[0].defer_loading, true);
  assert.equal(requests[0].body.tools[1].execution, "client");
  assert.deepEqual(requests[0].body.tools[1].parameters.required, ["query"]);
  assert.equal(requests[1].body.input.length, 3);
  assert.deepEqual(requests[1].body.input[0], requests[0].body.input[0]);
  assert.deepEqual(requests[1].body.input[1], {
    id: "item-search-1",
    type: "tool_search_call",
    execution: "client",
    call_id: "call-search-1",
    status: "completed",
    arguments: {
      query: "efficient fidelity certification confirmation",
      limit: 1,
    },
  });
  assert.equal(requests[1].body.input[2].type, "tool_search_output");
  assert.equal(requests[1].body.input[2].execution, "client");
  assert.equal(requests[1].body.input[2].status, "completed");
  assert.equal(requests[1].body.input[2].call_id, "call-search-1");
  assert.equal(requests[1].body.input[2].tools[0].type, "namespace");
  assert.equal(
    requests[1].body.input[2].tools[0].tools[0].defer_loading,
    true,
  );
  assert.deepEqual(gates, {
    [EFFICIENT_FIDELITY_CERTIFICATION_GATE]: true,
  });
});

test("requires a completed terminal for the Efficient Fidelity SSE probe", async (t) => {
  const call = efficientSearchCallFixture();
  const cases = [
    {
      name: "missing completed",
      events: successfulEfficientSearchEvents(call).slice(0, -1),
    },
    {
      name: "failed terminal",
      events: [
        ...successfulEfficientSearchEvents(call).slice(0, -1),
        {
          type: "response.failed",
          data: {
            type: "response.failed",
            response: { status: "failed" },
          },
        },
      ],
    },
  ];

  for (const entry of cases) {
    await t.test(entry.name, async () => {
      let requestCount = 0;
      await assert.rejects(
        runEfficientFidelityCertification({
          baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
          model: { id: "lmstudio/example/model", contextWindow: 32_768 },
          certificationToken: CERTIFICATION_TOKEN,
          fetchImpl: async () => {
            requestCount += 1;
            return sseResponse(entry.events);
          },
          timeoutMs: 5_000,
        }),
        /Efficient Fidelity search probe did not return exactly one successful response.completed terminal/u,
      );
      assert.equal(requestCount, 1);
    });
  }
});

test("rejects extra Efficient Fidelity invocations in terminal and JSON output", async (t) => {
  await t.test("search terminal", async () => {
    const call = efficientSearchCallFixture();
    let requestCount = 0;
    await assert.rejects(
      runEfficientFidelityCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: { id: "lmstudio/example/model", contextWindow: 32_768 },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: async () => {
          requestCount += 1;
          return sseResponse([
            ...successfulEfficientSearchEvents(call).slice(0, -1),
            completedEvent({
              status: "completed",
              output: [
                call,
                { type: "shell_call", call_id: "call-unadvertised-shell" },
              ],
            }),
          ]);
        },
        timeoutMs: 5_000,
      }),
      /did not complete one client tool search/u,
    );
    assert.equal(requestCount, 1);
  });

  await t.test("loaded-tool JSON", async () => {
    const responses = [
      sseResponse(successfulEfficientSearchEvents()),
      jsonResponse({
        status: "completed",
        output: [
          {
            type: "function_call",
            namespace: "p6_efficient_fidelity",
            name: "confirm",
            call_id: "call-confirm-with-extra",
            status: "completed",
            arguments: '{"marker":"P6_EFFICIENT_FIDELITY_OK"}',
          },
          { type: "mcp_call", call_id: "call-unadvertised-mcp" },
        ],
      }),
    ];
    await assert.rejects(
      runEfficientFidelityCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: { id: "lmstudio/example/model", contextWindow: 32_768 },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: async () => responses.shift(),
        timeoutMs: 5_000,
      }),
      /loaded-tool probe did not return one function call/u,
    );
  });
});

test("fails Efficient Fidelity before replaying an invalid tool-search call", async () => {
  let requestCount = 0;
  await assert.rejects(
    runEfficientFidelityCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => {
        requestCount += 1;
        return sseResponse([
          { type: "response.created", data: { type: "response.created" } },
          {
            type: "response.output_item.done",
            data: {
              type: "response.output_item.done",
              item: {
                type: "tool_search_call",
                execution: "server",
                call_id: "call-search-invalid",
                status: "completed",
                arguments: { query: "confirmation", limit: 1 },
              },
            },
          },
          {
            type: "response.completed",
            data: { type: "response.completed" },
          },
        ]);
      },
      timeoutMs: 5_000,
    }),
    /returned an invalid client tool-search call/u,
  );
  assert.equal(requestCount, 1);
});

test("rejects an additional invocation during the search probe", async () => {
  let requestCount = 0;
  await assert.rejects(
    runEfficientFidelityCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => {
        requestCount += 1;
        return sseResponse([
          { type: "response.created", data: { type: "response.created" } },
          {
            type: "response.output_item.done",
            data: {
              type: "response.output_item.done",
              item: {
                type: "tool_search_call",
                execution: "client",
                call_id: "call-search-with-extra",
                status: "completed",
                arguments: { query: "confirmation" },
              },
            },
          },
          {
            type: "response.output_item.done",
            data: {
              type: "response.output_item.done",
              item: {
                type: "function_call",
                name: "unexpected",
                call_id: "call-extra",
                status: "completed",
                arguments: "{}",
              },
            },
          },
          { type: "response.completed", data: { type: "response.completed" } },
        ]);
      },
      timeoutMs: 5_000,
    }),
    /did not complete one client tool search/u,
  );
  assert.equal(requestCount, 1);
});

test("rejects a different function after Efficient Fidelity loads the tool", async () => {
  const responses = [
    sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_item.done",
        data: {
          type: "response.output_item.done",
          item: {
            type: "tool_search_call",
            execution: "client",
            call_id: "call-search-2",
            status: "completed",
            arguments: { query: "confirmation" },
          },
        },
      },
      { type: "response.completed", data: { type: "response.completed" } },
    ]),
    jsonResponse({
      output: [
        {
          type: "function_call",
          namespace: "p6_efficient_fidelity",
          name: "unexpected",
          call_id: "call-unexpected-1",
          arguments: "{}",
        },
      ],
    }),
  ];

  await assert.rejects(
    runEfficientFidelityCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    }),
    /did not return the certified namespace call/u,
  );
});

test("rejects a failed JSON response from the loaded-tool probe", async () => {
  const responses = [
    sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_item.done",
        data: {
          type: "response.output_item.done",
          item: {
            type: "tool_search_call",
            execution: "client",
            call_id: "call-search-failed-json",
            status: "completed",
            arguments: { query: "confirmation" },
          },
        },
      },
      { type: "response.completed", data: { type: "response.completed" } },
    ]),
    jsonResponse({
      status: "failed",
      output: [
        {
          type: "function_call",
          namespace: "p6_efficient_fidelity",
          name: "confirm",
          call_id: "call-confirm-failed-json",
          arguments: '{"marker":"P6_EFFICIENT_FIDELITY_OK"}',
        },
      ],
    }),
  ];

  await assert.rejects(
    runEfficientFidelityCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    }),
    /did not complete successfully/u,
  );
});

test("rejects an incomplete function call from the loaded-tool probe", async () => {
  const responses = [
    sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_item.done",
        data: {
          type: "response.output_item.done",
          item: {
            type: "tool_search_call",
            execution: "client",
            call_id: "call-search-incomplete-function",
            status: "completed",
            arguments: { query: "confirmation" },
          },
        },
      },
      { type: "response.completed", data: { type: "response.completed" } },
    ]),
    jsonResponse({
      status: "completed",
      output: [
        {
          type: "function_call",
          namespace: "p6_efficient_fidelity",
          name: "confirm",
          call_id: "call-confirm-incomplete",
          status: "in_progress",
          arguments: '{"marker":"P6_EFFICIENT_FIDELITY_OK"}',
        },
      ],
    }),
  ];

  await assert.rejects(
    runEfficientFidelityCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    }),
    /did not return the certified namespace call/u,
  );
});

test("rejects a loaded-tool call that reuses the tool-search call id", async () => {
  const responses = [
    sseResponse([
      { type: "response.created", data: { type: "response.created" } },
      {
        type: "response.output_item.done",
        data: {
          type: "response.output_item.done",
          item: {
            type: "tool_search_call",
            execution: "client",
            call_id: "call-reused",
            status: "completed",
            arguments: { query: "confirmation" },
          },
        },
      },
      { type: "response.completed", data: { type: "response.completed" } },
    ]),
    jsonResponse({
      output: [
        {
          type: "function_call",
          namespace: "p6_efficient_fidelity",
          name: "confirm",
          call_id: "call-reused",
          arguments: '{"marker":"P6_EFFICIENT_FIDELITY_OK"}',
        },
      ],
    }),
  ];

  await assert.rejects(
    runEfficientFidelityCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    }),
    /did not return the certified namespace call/u,
  );
});

test("requires the private runtime marker for Efficient Fidelity certification", async () => {
  let requested = false;
  await assert.rejects(
    runEfficientFidelityCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      fetchImpl: async () => {
        requested = true;
        return jsonResponse({});
      },
      timeoutMs: 5_000,
    }),
    /Certification token/u,
  );
  assert.equal(requested, false);
});

test("certification retains one ten-minute default deadline per complete probe", async (t) => {
  const deadlines = [];
  t.mock.method(AbortSignal, "timeout", (milliseconds) => {
    deadlines.push(milliseconds);
    return new AbortController().signal;
  });
  const responses = successfulP3Responses();
  await runModelCertification({
    baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
    model: { id: "lmstudio/example/model", contextWindow: 32_768 },
    certificationToken: CERTIFICATION_TOKEN,
    fetchImpl: async () => responses.shift(),
  });
  assert.deepEqual(deadlines, Array(7).fill(600_000));
});

test("certification uses the scoped local HTTP transport by default for the complete matrix", async (t) => {
  const responses = successfulP3Responses();
  const received = [];
  const server = http.createServer((request, response) => {
    request.resume();
    request.once("end", async () => {
      received.push({ path: request.url, headers: request.headers });
      const prepared = responses.shift();
      if (!prepared) {
        response.writeHead(500);
        response.end();
        return;
      }
      response.writeHead(prepared.status, { "content-type": prepared.headers.get("content-type") });
      response.end(await prepared.text());
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const capability = "certification_default_transport_test_0123456789";
  const gates = await runModelCertification({
    baseUrl: `http://127.0.0.1:${server.address().port}/c/${capability}/v1`,
    model: { id: "lmstudio/example/model", contextWindow: 32_768 },
    certificationToken: CERTIFICATION_TOKEN,
    timeoutMs: 5_000,
  });
  assert.deepEqual(gates, Object.fromEntries(REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true])));
  assert.equal(received.length, 7);
  for (const request of received) {
    assert.equal(request.path, `/c/${capability}/v1/responses`);
    assert.equal(request.headers[CERTIFICATION_HEADER], CERTIFICATION_TOKEN);
    assert.equal(request.headers["accept-encoding"], "identity");
  }
});

test("certification request failures retain the probe and only a fixed safe transport code", async (t) => {
  const privateMarker = "synthetic-private-transport-context";
  for (const [underlyingCode, expectedCode] of [
    ["UND_ERR_HEADERS_TIMEOUT", "CERTIFICATION_TIMEOUT"],
    ["UND_ERR_BODY_TIMEOUT", "CERTIFICATION_TIMEOUT"],
    ["UND_ERR_CONNECT_TIMEOUT", "CERTIFICATION_TIMEOUT"],
    ["ECONNREFUSED", "CERTIFICATION_CONNECTION_FAILED"],
    ["ECONNRESET", "CERTIFICATION_CONNECTION_FAILED"],
    ["HPE_HEADER_OVERFLOW", "CERTIFICATION_RESPONSE_HEADERS"],
    ["ABORT_ERR", "CERTIFICATION_ABORTED"],
    [privateMarker, "CERTIFICATION_TRANSPORT_FAILED"],
  ]) {
    await t.test(underlyingCode === privateMarker ? "unknown error" : underlyingCode, async () => {
      let requests = 0;
      const underlying = Object.assign(new Error(privateMarker), { code: underlyingCode });
      const error = new TypeError("fetch failed", { cause: underlying });
      await assert.rejects(runModelCertification({
        baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
        model: { id: "lmstudio/example/model", contextWindow: 32_768 },
        certificationToken: CERTIFICATION_TOKEN,
        fetchImpl: async () => { requests += 1; throw error; },
        timeoutMs: 5_000,
      }), (failure) => {
        assert.equal(failure.message, `Text probe request failed (${expectedCode})`);
        assert.equal(failure.code, expectedCode);
        assert.equal(failure.cause, undefined);
        assert.equal(String(failure.stack).includes(privateMarker), false);
        assert.equal(JSON.stringify(failure).includes(privateMarker), false);
        return true;
      });
      assert.equal(requests, 1);
    });
  }
});

test("certification labels streaming and additive request failures without private causes", async () => {
  for (const [runner, responses, label] of [
    [runModelCertification, [successfulP3Responses()[0]], "Stream probe"],
    [runEfficientFidelityCertification, [], "Efficient Fidelity search probe"],
  ]) {
    const privateMarker = "synthetic-private-request-context";
    await assert.rejects(runner({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => {
        if (responses.length > 0) return responses.shift();
        throw Object.assign(new Error(privateMarker), { code: "CERTIFICATION_TIMEOUT" });
      },
      timeoutMs: 5_000,
    }), (failure) => {
      assert.equal(failure.message, `${label} request failed (CERTIFICATION_TIMEOUT)`);
      assert.equal(failure.cause, undefined);
      assert.equal(String(failure.stack).includes(privateMarker), false);
      return true;
    });
  }
});

test("certification sanitizes JSON and SSE reader failures after headers have arrived", async () => {
  for (const [streaming, code, expectedCode] of [
    [false, "CERTIFICATION_BODY_FAILED", "CERTIFICATION_BODY_FAILED"],
    [true, "UND_ERR_BODY_TIMEOUT", "CERTIFICATION_TIMEOUT"],
  ]) {
    const privateMarker = "synthetic-private-body-context";
    const responses = streaming ? [successfulP3Responses()[0]] : [];
    let reads = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (reads++ === 0) {
          controller.enqueue(new TextEncoder().encode(privateMarker));
        } else {
          controller.error(new TypeError(privateMarker, {
            cause: Object.assign(new Error(privateMarker), { code }),
          }));
        }
      },
    });
    responses.push(new Response(body, {
      headers: { "content-type": streaming ? "text/event-stream" : "application/json" },
    }));
    await assert.rejects(runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => responses.shift(),
      timeoutMs: 5_000,
    }), (failure) => {
      assert.equal(failure.message, `${streaming ? "Stream" : "Text"} probe response body failed (${expectedCode})`);
      assert.equal(failure.cause, undefined);
      assert.equal(String(failure.stack).includes(privateMarker), false);
      assert.equal(JSON.stringify(failure).includes(privateMarker), false);
      return true;
    });
  }
});

test("certification cancels rejected HTTP and MIME bodies before returning the fixed error", async () => {
  for (const [status, contentType, message] of [
    [503, "application/json", "Text probe returned HTTP 503"],
    [200, "text/html", "Text probe returned invalid JSON Content-Type"],
  ]) {
    let canceled = false;
    const response = new Response(new ReadableStream({ cancel() { canceled = true; } }), {
      status,
      headers: { "content-type": contentType },
    });
    await assert.rejects(runModelCertification({
      baseUrl: "http://127.0.0.1:4210/c/test-capability/v1",
      model: { id: "lmstudio/example/model", contextWindow: 32_768 },
      certificationToken: CERTIFICATION_TOKEN,
      fetchImpl: async () => response,
      timeoutMs: 5_000,
    }), (error) => error.message === message);
    assert.equal(canceled, true);
  }
});
