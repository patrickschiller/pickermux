import assert from "node:assert/strict";
import test from "node:test";

import {
  createOllamaChatRequest,
  createOllamaChatSseTransformer,
  transformOllamaChatJson,
} from "../src/ollama-chat.mjs";

const upstreamModel = "gemma3:4b";
const model = `ollama/${upstreamModel}`;
const route = { upstreamModel, model: { contextWindow: 8192 } };
const modelResponse = { model, upstreamModel };

function record(content, fields = {}) {
  return {
    model: `${upstreamModel}:local`,
    created_at: "2026-02-05T09:08:07.123456789Z",
    message: { role: "assistant", content },
    done: false,
    ...fields,
  };
}

function completed(content, fields = {}) {
  return record(content, {
    done: true,
    done_reason: "stop",
    total_duration: 1_500_000_000,
    load_duration: 600_000_000,
    prompt_eval_count: 10,
    prompt_eval_cached_count: 2,
    prompt_eval_duration: 500_000_000,
    eval_count: 12,
    eval_duration: 200_000_000,
    ...fields,
  });
}

function line(value) {
  return Buffer.from(`${JSON.stringify(value)}\n`);
}

function decodeEvents(chunks) {
  return chunks.map((chunk) => {
    const [name, data] = chunk.toString().split("\n");
    const parsed = JSON.parse(data.slice("data: ".length));
    assert.equal(name, `event: ${parsed.type}`);
    return parsed;
  });
}

test("Ollama projects exact local model, plain text history, and bounded generation settings", () => {
  const body = {
    model,
    stream: true,
    instructions: "Instructions",
    input: [
      {
        type: "message", role: "developer", content: [{ type: "input_text", text: "Environment" }],
        internal_chat_message_metadata_passthrough: { turn_id: "private-turn" },
      },
      { role: "user", content: [{ type: "input_text", text: "Hallo " }, { type: "input_text", text: "Ollama" }] },
      {
        type: "message", role: "assistant", id: "msg_example", status: "completed", phase: "final_answer",
        content: [{ type: "output_text", text: "Hallo", annotations: [{ private: "private-annotation" }], logprobs: [] }],
      },
      { role: "user", content: "Weiter?" },
    ],
    max_output_tokens: 24,
    reasoning: { effort: "none", summary: "auto" },
    stream_options: { reasoning_summary_delivery: "sequential_cutoff" },
    text: { format: { type: "text" }, verbosity: "medium" },
    store: false,
    include: [],
    client_metadata: { secret: "private-session" },
    metadata: { arbitrary: "private-metadata" },
    prompt_cache_key: "private-cache",
  };
  assert.deepEqual(JSON.parse(createOllamaChatRequest(body, route)), {
    model: `${upstreamModel}:local`,
    messages: [
      { role: "system", content: "Instructions\n\nEnvironment" },
      { role: "user", content: "Hallo Ollama" },
      { role: "assistant", content: "Hallo" },
      { role: "user", content: "Weiter?" },
    ],
    stream: true,
    think: false,
    truncate: false,
    shift: false,
    options: { num_ctx: 8192, num_predict: 24 },
  });
  assert.deepEqual(JSON.parse(createOllamaChatRequest({ input: "Hi" }, { upstreamModel })), {
    model: `${upstreamModel}:local`,
    messages: [{ role: "user", content: "Hi" }],
    stream: false,
    think: false,
    truncate: false,
    shift: false,
  });
});

test("Ollama sends only the reviewed model's exact reasoning selections", () => {
  const named = {
    ...route,
    reasoningEffort: "medium",
    reasoningEfforts: ["none", "low", "medium", "xhigh"],
    ollamaThinkByEffort: { none: false, low: "low", medium: "medium", xhigh: "xhigh" },
  };
  assert.equal(JSON.parse(createOllamaChatRequest({ input: "Hi" }, named)).think, "medium");
  for (const [effort, think] of Object.entries(named.ollamaThinkByEffort)) {
    const body = { input: "Hi", reasoning: { effort, summary: "auto" } };
    const projected = JSON.parse(createOllamaChatRequest(body, named));
    assert.equal(projected.think, think);
    assert.equal(projected.model, `${upstreamModel}:local`);
    assert.equal(Object.hasOwn(projected, "reasoning"), false);
  }
  const toggle = {
    ...route, reasoningEffort: "high", reasoningEfforts: ["none", "high"],
    ollamaThinkByEffort: { none: false, high: true },
  };
  assert.equal(JSON.parse(createOllamaChatRequest({ input: "Hi" }, toggle)).think, true);

  for (const selection of [
    { effort: "high", route: named },
    { effort: "xhigh", route: toggle },
    { effort: "ultra", route: { ...named, ollamaThinkByEffort: { ultra: "ultra" } } },
    { effort: null, route: named },
    { effort: { toString: "invalid" }, route: named },
    { effort: "constructor", route: named },
    { effort: "medium", route: { ...named, ollamaThinkByEffort: { medium: "other" } } },
    { effort: "xhigh", route: { ...named, ollamaThinkByEffort: { xhigh: true } } },
    { effort: "none", route: { ...named, ollamaThinkByEffort: { none: true } } },
    { effort: "none", route: { ...named, ollamaThinkByEffort: null } },
  ]) {
    assert.throws(
      () => createOllamaChatRequest({ input: "Hi", reasoning: { effort: selection.effort } }, selection.route),
      { statusCode: 400, code: "OLLAMA_REQUEST_UNSUPPORTED" },
    );
  }
});

test("Ollama refuses unsupported request semantics before creating a provider body", () => {
  const invalid = [
    { previous_response_id: "resp_opaque" },
    { reasoning: { effort: "high" } },
    { truncation: "auto" },
    { text: { format: { type: "json_schema" } } },
    { input: [{ role: "user", content: [{ type: "input_image", image_url: "private" }] }] },
    { input: [{ role: "user", content: "Hi" }, { type: "function_call", name: "a" }] },
    { input: [{ type: "reasoning", encrypted_content: "private" }] },
    { tools: [{ type: "function", name: "a" }] },
    { tool_choice: "required" },
    { options: { num_ctx: 1 } },
    { max_output_tokens: 0 },
  ];
  for (const body of invalid) {
    assert.throws(
      () => createOllamaChatRequest({ input: "Hi", ...body }, route),
      { statusCode: 400, code: "OLLAMA_REQUEST_UNSUPPORTED" },
    );
  }
  assert.throws(
    () => createOllamaChatRequest({ input: "Hi" }, route, { maxBytes: 32 }),
    { statusCode: 400, code: "OLLAMA_REQUEST_UNSUPPORTED" },
  );
});

test("Ollama translates JSON and reports the native generation time with token counts", () => {
  const timings = [];
  const native = completed("Hallo", { eval_duration: 200_600_000 });
  native.message.thinking = "model-private thinking";
  const result = transformOllamaChatJson(line(native), {
    ...modelResponse, reasoningEffort: "xhigh", onGenerationDuration: (value) => timings.push(value),
  });
  const response = JSON.parse(result);
  assert.equal(response.model, model);
  assert.equal(response.status, "completed");
  assert.deepEqual(response.reasoning, { effort: "xhigh", summary: null });
  assert.equal(response.output[0].content[0].text, "Hallo");
  assert.deepEqual(response.usage, {
    input_tokens: 10,
    input_tokens_details: { cached_tokens: 2 },
    output_tokens: 12,
    output_tokens_details: null,
    total_tokens: 22,
  });
  assert.deepEqual(timings, [201]);
  assert.doesNotMatch(result.toString(), /model-private|eval_duration|load_duration|:local/u);
});

test("Ollama leaves unavailable measurements unset and counts token-limit responses", () => {
  const timings = [];
  const limits = { ...modelResponse, onGenerationDuration: (value) => timings.push(value) };
  const finished = completed("Partial", { done_reason: "length", eval_duration: "bad timing" });
  const response = JSON.parse(transformOllamaChatJson(line(finished), limits));
  assert.equal(response.status, "incomplete");
  assert.equal(response.output[0].status, "incomplete");
  assert.deepEqual(response.incomplete_details, { reason: "max_output_tokens" });
  assert.equal(response.usage.total_tokens, 22);
  const slight = completed("Hallo", { eval_duration: 999_999, prompt_eval_cached_count: undefined });
  assert.equal(JSON.parse(transformOllamaChatJson(line(slight), limits)).usage.input_tokens_details, null);

  for (const counts of [
    { prompt_eval_count: undefined },
    { eval_count: -1 },
    { prompt_eval_count: Number.MAX_SAFE_INTEGER },
  ]) {
    const invalid = completed("Hallo", counts);
    assert.equal(JSON.parse(transformOllamaChatJson(line(invalid), limits)).usage, null);
  }
  assert.deepEqual(timings, []);
});

test("Ollama streams incremental UTF-8 text and defers checked terminal events until EOF", () => {
  const timings = [];
  const stream = createOllamaChatSseTransformer({
    ...modelResponse, reasoningEffort: "low", onGenerationDuration: (value) => timings.push(value),
  });
  const first = line(record("Grüß dich, ", {
    message: { role: "assistant", content: "Grüß dich, ", thinking: "private reasoning" },
  }));
  const split = first.indexOf(Buffer.from("ü")) + 1;
  assert.deepEqual(stream.push(first.subarray(0, split)), []);
  const live = decodeEvents(stream.push(first.subarray(split)));
  assert.deepEqual(live.map((event) => event.type), [
    "response.created", "response.in_progress", "response.output_item.added",
    "response.content_part.added", "response.output_text.delta",
  ]);
  assert.equal(live.at(-1).delta, "Grüß dich, ");
  assert.deepEqual(live[0].response.reasoning, { effort: "low", summary: null });
  assert.doesNotMatch(JSON.stringify(live), /private reasoning/u);
  const terminal = line(completed("🌍!", { done_reason: "length" }));
  assert.deepEqual(stream.push(terminal), []);
  assert.deepEqual(timings, []);
  assert.equal(stream.hasTerminalEvent(), false);

  const ending = decodeEvents(stream.finish());
  assert.equal(ending[0].delta, "🌍!");
  assert.equal(ending.at(-1).type, "response.incomplete");
  assert.deepEqual(ending.at(-1).response.reasoning, { effort: "low", summary: null });
  assert.equal(ending.at(-1).response.output[0].content[0].text, "Grüß dich, 🌍!");
  assert.equal(ending.at(-1).response.usage.total_tokens, 22);
  assert.equal(ending.at(-1).response.usage.output_tokens_details, null);
  assert.deepEqual(timings, [200]);
  assert.equal(stream.hasTerminalEvent(), true);
  assert.deepEqual([...live, ...ending].map((event) => event.sequence_number),
    [...live, ...ending].map((_, index) => index));
});

test("Ollama rejects wrong-model, remote, tool, malformed and duplicate response fields", () => {
  for (const body of [
    completed("Private", { model: upstreamModel }),
    completed("Private", { remote_host: "https://remote.invalid" }),
    completed("Private", { message: { role: "assistant", content: "", tool_calls: "invalid" } }),
    completed("Private", { message: { role: "assistant", content: "", thinking: true } }),
    completed("Private", { done_reason: "load" }),
    { error: "private", status: 200 },
    { error: "private", unexpected: true },
    { unexpected: { tool_calls: [{ function: {} }] } },
    record("Private"),
  ]) {
    assert.throws(() => transformOllamaChatJson(line(body), modelResponse), {
      code: "UPSTREAM_RESPONSE_ERROR", statusCode: 502,
    });
  }
  const json = JSON.stringify(completed("Private"));
  for (const body of [
    json.replace('"done":true', '"d\\u006fne":false,"done":true'),
    json.replace('"content":"Private"', '"content":"altered","content":"Private"'),
    "{",
  ]) {
    assert.throws(() => transformOllamaChatJson(Buffer.from(body), modelResponse), {
      code: "UPSTREAM_RESPONSE_ERROR", statusCode: 502,
    });
  }
});

test("Ollama redacts reported generation failures and rejects unsolicited model tools", () => {
  const unexpectedTool = completed("", {
    message: {
      role: "assistant", content: "",
      tool_calls: [{ function: { name: "private-tool", arguments: { nested: ["private-argument"] } } }],
    },
  });
  const recorded = [];
  for (const [body, code] of [
    [{ error: "private-runner-error" }, "OLLAMA_GENERATION_FAILED"],
    [{ error: "private-runner-error", status: 500 }, "OLLAMA_GENERATION_FAILED"],
    [unexpectedTool, "OLLAMA_TOOL_OUTPUT_UNSUPPORTED"],
  ]) {
    const frame = line(body);
    const assertFixedError = (error) => {
      assert.equal(error.statusCode, 502);
      assert.equal(error.code, code);
      assert.equal(error.cause, undefined);
      assert.doesNotMatch(error.message, /private-/u);
      return true;
    };
    const options = { ...modelResponse, onProjectedResponse: (...args) => recorded.push(args) };
    assert.throws(() => transformOllamaChatJson(frame, options), assertFixedError);
    const stream = createOllamaChatSseTransformer(options);
    assert.ok(stream.push(line(record("Partial answer"))).length > 0);
    assert.throws(() => stream.push(frame), assertFixedError);
    assert.equal(stream.hasTerminalEvent(), false);
  }
  assert.deepEqual(recorded, []);
  const toolText = 'Explain the literal JSON key "tool_calls": []';
  const response = JSON.parse(transformOllamaChatJson(line(completed(toolText)), modelResponse));
  assert.equal(response.output[0].content[0].text, toolText);
});

test("Ollama rejects broken streams without producing a terminal measurement", () => {
  const timings = [];
  for (const chunks of [
    [line(record("partial"))],
    [line(completed("terminal")).subarray(0, -1)],
    [line(completed("terminal")), line(record("unexpected tail"))],
    [line(completed("terminal")), line(completed("duplicate"))],
    [line(completed("terminal")), Buffer.from([0xc3])],
  ]) {
    const stream = createOllamaChatSseTransformer({
      ...modelResponse, onGenerationDuration: (value) => timings.push(value),
    });
    assert.throws(() => {
      for (const chunk of chunks) stream.push(chunk);
      stream.finish();
    }, { code: "UPSTREAM_RESPONSE_ERROR", statusCode: 502 });
    assert.equal(stream.hasTerminalEvent(), false);
  }
  assert.deepEqual(timings, []);
});

test("Ollama bounds individual NDJSON lines and total bytes", () => {
  const lineBound = createOllamaChatSseTransformer(modelResponse);
  assert.throws(
    () => lineBound.push(Buffer.alloc(1024 * 1024 + 1, 0x20)),
    { code: "UPSTREAM_RESPONSE_ERROR" },
  );
  const totalBound = createOllamaChatSseTransformer({ ...modelResponse, maxBytes: 150 });
  totalBound.push(line(record("")));
  assert.throws(() => totalBound.push(line(record(""))), { code: "UPSTREAM_RESPONSE_ERROR" });
});
