import { randomUUID } from "node:crypto";
import { TextDecoder } from "node:util";

import {
  normalizeOllamaThinkProfile,
  OLLAMA_PLAIN_THINKING,
  OLLAMA_REASONING_EFFORTS,
} from "./ollama-thinking.mjs";
import { ResponseTransformError } from "./responses-transform.mjs";
import { isTokenGenerationDuration, TOKEN_GENERATION_MAX_DURATION_MS } from "./token-usage.mjs";

const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_NDJSON_LINE_BYTES = 1024 * 1024;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;
const REQUEST_KEYS = [
  "model", "input", "instructions", "stream", "max_output_tokens", "reasoning",
  "tools", "tool_choice", "parallel_tool_calls", "store", "include", "metadata",
  "client_metadata", "text", "prompt_cache_key", "previous_response_id",
  "truncation", "service_tier", "background", "stream_options",
];
const MESSAGE_KEYS = [
  "type", "role", "content", "id", "status", "phase",
  "internal_chat_message_metadata_passthrough",
];
const CODEX_PAGE_CONTEXT_KEYS = [
  "type", "id", "namespace", "name", "output", "internal_chat_message_metadata_passthrough",
];
const CODEX_PAGE_ITEM_ID = /^fco_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const CODEX_PAGE_PART = /^codex_apps_selected_page_part_([1-9]\d{0,15})_of_([1-9]\d{0,15})$/u;
const TOKEN_KEYS = ["prompt_eval_count", "prompt_eval_cached_count", "eval_count"];
const TIMING_KEYS = ["total_duration", "load_duration", "prompt_eval_duration", "eval_duration"];
const RESPONSE_KEYS = ["model", "created_at", "message", "done", "done_reason", ...TOKEN_KEYS, ...TIMING_KEYS];

function onlyKeys(value, allowed) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every((key) => allowed.includes(key));
}

function isCodexPageContext(item) {
  if (!onlyKeys(item, CODEX_PAGE_CONTEXT_KEYS) || item.type !== "function_call_output" ||
    item.namespace !== "agent" || typeof item.name !== "string" || typeof item.output !== "string" ||
    (item.id !== undefined && (typeof item.id !== "string" || item.id.length !== 40 ||
      !CODEX_PAGE_ITEM_ID.test(item.id)))) return false;
  const metadata = item.internal_chat_message_metadata_passthrough;
  if (metadata !== undefined && (metadata === null || typeof metadata !== "object" || Array.isArray(metadata))) {
    return false;
  }
  if (item.name === "codex_apps_open_page") return true;
  const part = CODEX_PAGE_PART.exec(item.name);
  return part !== null && part[0] === item.name &&
    Number.isSafeInteger(Number(part[2])) && Number(part[1]) <= Number(part[2]);
}

export function omitOllamaCompanionPageContext(body) {
  if (!Array.isArray(body.input)) return body;
  // Codex Desktop injects Page state as standalone output with no call_id.
  // Omit the whole item before the tool-history guard, including its contents.
  return { ...body, input: body.input.filter((item) => !isCodexPageContext(item)) };
}

function validName(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 1024 &&
    !/[\u0000-\u0020\u007f]/u.test(value);
}

function requestAssert(condition) {
  if (!condition) {
    const error = new Error("The Ollama request requires a supported text conversation");
    error.statusCode = 400;
    error.code = "OLLAMA_REQUEST_UNSUPPORTED";
    throw error;
  }
}

function responseAssert(condition) {
  if (!condition) throw new ResponseTransformError("The Ollama response has an unsupported format");
}

function ollamaResponseError(code, message) {
  const error = new ResponseTransformError(message);
  error.code = code;
  return error;
}

function textContent(content, role) {
  if (typeof content === "string") return content;
  requestAssert(Array.isArray(content) && content.length > 0);
  return content.map((part) => {
    const output = role === "assistant" && part?.type === "output_text";
    requestAssert(onlyKeys(part, ["type", "text", "annotations", "logprobs"]) &&
      (part.type === "input_text" || output) && typeof part.text === "string" &&
      (part.annotations === undefined || Array.isArray(part.annotations)) &&
      (part.logprobs === undefined || (output && (part.logprobs === null ||
        (Array.isArray(part.logprobs) && part.logprobs.length === 0)))));
    return part.text;
  }).join("");
}

function textMessages(body) {
  const messages = [];
  if (typeof body.instructions === "string" && body.instructions.length > 0) {
    messages.push({ role: "system", content: body.instructions });
  }
  if (typeof body.input === "string") return [...messages, { role: "user", content: body.input }];
  requestAssert(Array.isArray(body.input));
  for (const item of body.input) {
    requestAssert(onlyKeys(item, MESSAGE_KEYS) && (item.type === undefined || item.type === "message") &&
      ["system", "developer", "user", "assistant"].includes(item.role) &&
      (item.id === undefined || validName(item.id)) &&
      (item.status === undefined || item.status === "completed" ||
        (item.role === "assistant" && item.status === "incomplete")) &&
      (item.phase === undefined || ["commentary", "final_answer"].includes(item.phase)));
    const role = item.role === "developer" ? "system" : item.role;
    const content = textContent(item.content, role);
    const previous = messages.at(-1);
    // Many Ollama templates only read one leading system message.
    if (role === "system" && previous?.role === "system") previous.content += `\n\n${content}`;
    else messages.push({ role, content });
  }
  requestAssert(messages.some(({ role }) => role === "user"));
  return messages;
}

function localName(upstreamModel) {
  return `${upstreamModel}:local`;
}

function ollamaThinking(body, route) {
  const requested = body.reasoning?.effort;
  const effort = requested === undefined ? route.reasoningEffort ?? "none" : requested;
  const profile = route.ollamaThinkByEffort === undefined
    ? OLLAMA_PLAIN_THINKING
    : normalizeOllamaThinkProfile(route);
  requestAssert(profile && OLLAMA_REASONING_EFFORTS.includes(effort) &&
    Object.hasOwn(profile.ollamaThinkByEffort, effort) &&
    (route.reasoningEfforts === undefined ||
      (Array.isArray(route.reasoningEfforts) && route.reasoningEfforts.includes(effort))));
  return profile.ollamaThinkByEffort[effort];
}

export function createOllamaChatRequest(body, route, { maxBytes = MAX_RESPONSE_BYTES } = {}) {
  requestAssert(onlyKeys(body, REQUEST_KEYS) && validName(route?.upstreamModel) &&
    !route.upstreamModel.endsWith(":local") &&
    (body.instructions === undefined || body.instructions === null || typeof body.instructions === "string") &&
    (body.stream === undefined || typeof body.stream === "boolean") &&
    (body.previous_response_id === undefined || body.previous_response_id === null) &&
    (body.truncation === undefined || body.truncation === "disabled") &&
    (body.background === undefined || body.background === false) &&
    (body.store === undefined || typeof body.store === "boolean") &&
    (body.tools === undefined || (Array.isArray(body.tools) && body.tools.length === 0)) &&
    (body.tool_choice === undefined || ["auto", "none"].includes(body.tool_choice)) &&
    (body.parallel_tool_calls === undefined || typeof body.parallel_tool_calls === "boolean") &&
    (body.include === undefined || (Array.isArray(body.include) && body.include.length === 0)));
  if (body.reasoning !== undefined && body.reasoning !== null) {
    requestAssert(onlyKeys(body.reasoning, ["effort", "summary"]) &&
      (body.reasoning.summary === undefined || [null, "none", "auto", "concise", "detailed"].includes(body.reasoning.summary)));
  }
  if (body.stream_options !== undefined && body.stream_options !== null) {
    requestAssert(onlyKeys(body.stream_options, ["reasoning_summary_delivery"]) &&
      (body.stream_options.reasoning_summary_delivery === undefined ||
        body.stream_options.reasoning_summary_delivery === "sequential_cutoff"));
  }
  if (body.text !== undefined) {
    requestAssert(onlyKeys(body.text, ["format", "verbosity"]) &&
      (body.text.format === undefined || (onlyKeys(body.text.format, ["type"]) && body.text.format.type === "text")) &&
      (body.text.verbosity === undefined || ["low", "medium", "high"].includes(body.text.verbosity)));
  }
  const options = {};
  const contextWindow = route.model?.contextWindow;
  if (contextWindow !== undefined) {
    requestAssert(Number.isSafeInteger(contextWindow) && contextWindow > 0);
    options.num_ctx = contextWindow;
  }
  if (body.max_output_tokens !== undefined) {
    requestAssert(Number.isSafeInteger(body.max_output_tokens) && body.max_output_tokens > 0);
    options.num_predict = body.max_output_tokens;
  }
  const encoded = Buffer.from(JSON.stringify({
    // The source selector prevents Ollama from sending a local alias to its cloud.
    model: localName(route.upstreamModel),
    messages: textMessages(body),
    stream: body.stream === true,
    think: ollamaThinking(body, route),
    truncate: false,
    shift: false,
    ...(Object.keys(options).length === 0 ? {} : { options }),
  }));
  requestAssert(Number.isSafeInteger(maxBytes) && maxBytes > 0 && encoded.length <= maxBytes);
  return encoded;
}

function parseOllamaJson(source) {
  // Bound object depth and key count before parsing. The native text reply
  // contains only an envelope and a scalar-valued message object.
  const objects = [];
  const keySuffix = /[ \t\r\n]*:[ \t\r\n]*/uy;
  let messageStart;
  try {
    for (const match of source.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[{}\[\]]/gsu)) {
      const token = match[0];
      if (token === "{") {
        responseAssert(objects.length < 2);
        objects.push({ keys: new Set(), message: match.index === messageStart });
      } else if (token === "}") {
        responseAssert(objects.length > 0);
        objects.pop();
      } else {
        responseAssert(token.startsWith('"'));
        keySuffix.lastIndex = match.index + token.length;
        if (!keySuffix.test(source)) continue;
        const frame = objects.at(-1);
        const key = JSON.parse(token);
        responseAssert(frame && !frame.keys.has(key));
        const valueStart = keySuffix.lastIndex;
        if (objects.length === 1 && key === "message") messageStart = valueStart;
        if (frame.message && key === "tool_calls" && source[valueStart] === "[") {
          // Abort before decoding any tool name, function argument or nested value.
          throw ollamaResponseError("OLLAMA_TOOL_OUTPUT_UNSUPPORTED", "Ollama returned tool output on a text route");
        }
        responseAssert(frame.keys.size < (objects.length === 1 ? RESPONSE_KEYS.length : 3));
        frame.keys.add(key);
      }
    }
    return JSON.parse(source);
  } catch (error) {
    if (error instanceof ResponseTransformError && error.code === "OLLAMA_TOOL_OUTPUT_UNSUPPORTED") throw error;
    throw new ResponseTransformError("The Ollama response is invalid JSON");
  }
}

function readChunk(source, upstreamModel) {
  const value = parseOllamaJson(source);
  if (onlyKeys(value, ["error", "status"]) && typeof value.error === "string" &&
    (value.status === undefined || (Number.isInteger(value.status) && value.status >= 400 && value.status <= 599))) {
    throw ollamaResponseError("OLLAMA_GENERATION_FAILED", "Ollama reported a generation failure");
  }
  responseAssert(onlyKeys(value, RESPONSE_KEYS) && value.model === localName(upstreamModel) &&
    typeof value.created_at === "string" && Number.isFinite(Date.parse(value.created_at)) &&
    typeof value.done === "boolean" &&
    (value.done ? ["stop", "length"].includes(value.done_reason) : value.done_reason === undefined) &&
    onlyKeys(value.message, ["role", "content", "thinking"]) && value.message.role === "assistant" &&
    typeof value.message.content === "string" &&
    (value.message.thinking === undefined || typeof value.message.thinking === "string"));
  return value;
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function terminalUsage(value, thinkingReported) {
  const input = value.prompt_eval_count;
  const output = value.eval_count;
  const cached = value.prompt_eval_cached_count;
  if (!count(input) || !count(output) || !count(input + output)) return null;
  return {
    input_tokens: input,
    input_tokens_details: count(cached) && cached <= input ? { cached_tokens: cached } : null,
    output_tokens: output,
    output_tokens_details: thinkingReported ? null : { reasoning_tokens: 0 },
    total_tokens: input + output,
  };
}

function publishMetrics(value, status, usage, { onProjectedResponse, onGenerationDuration }) {
  try { onProjectedResponse?.(status, usage); } catch { /* Observation cannot affect inference. */ }
  const duration = value.eval_duration;
  if (!usage?.output_tokens || !Number.isSafeInteger(duration) || duration < NANOSECONDS_PER_MILLISECOND ||
    duration > TOKEN_GENERATION_MAX_DURATION_MS * NANOSECONDS_PER_MILLISECOND) return;
  const milliseconds = Math.round(duration / NANOSECONDS_PER_MILLISECOND);
  if (!isTokenGenerationDuration(milliseconds)) return;
  try { onGenerationDuration?.(milliseconds); } catch { /* Observation cannot affect inference. */ }
}

function responseState(model, upstreamModel, reasoningEffort) {
  if (!validName(model) || !validName(upstreamModel)) throw new TypeError("The Ollama route requires exact model names");
  if (!OLLAMA_REASONING_EFFORTS.includes(reasoningEffort)) throw new TypeError("The Ollama route requires a valid reasoning effort");
  return {
    id: `resp_${randomUUID().replaceAll("-", "")}`,
    itemId: `msg_${randomUUID().replaceAll("-", "")}`,
    model,
    reasoningEffort,
    created_at: Math.floor(Date.now() / 1000),
  };
}

function textPart(text) {
  return { type: "output_text", text, annotations: [], logprobs: [] };
}

function outputMessage(state, status, content) {
  return { id: state.itemId, type: "message", status, role: "assistant", content };
}

function envelope(state, status, text, usage = null) {
  return {
    id: state.id,
    object: "response",
    created_at: state.created_at,
    status,
    error: null,
    incomplete_details: status === "incomplete" ? { reason: "max_output_tokens" } : null,
    model: state.model,
    output: status === "in_progress" ? [] : [outputMessage(state, status, [textPart(text)])],
    parallel_tool_calls: false,
    tool_choice: "none",
    tools: [],
    reasoning: { effort: state.reasoningEffort, summary: null },
    text: { format: { type: "text" } },
    store: false,
    usage,
  };
}

function decode(decoder, chunk, stream = false) {
  try {
    return decoder.decode(chunk, { stream });
  } catch {
    throw new ResponseTransformError("The Ollama response is invalid UTF-8");
  }
}

function terminalStatus(value) {
  return value.done_reason === "length" ? "incomplete" : "completed";
}

export function transformOllamaChatJson(buffer, {
  model, upstreamModel, reasoningEffort = "none", maxBytes = MAX_RESPONSE_BYTES, onProjectedResponse, onGenerationDuration,
} = {}) {
  responseAssert(Buffer.isBuffer(buffer) && buffer.length <= maxBytes);
  const state = responseState(model, upstreamModel, reasoningEffort);
  const value = readChunk(decode(new TextDecoder("utf-8", { fatal: true }), buffer), upstreamModel);
  responseAssert(value.done);
  const status = terminalStatus(value);
  const usage = terminalUsage(value, Boolean(value.message.thinking));
  const result = Buffer.from(JSON.stringify(envelope(state, status, value.message.content, usage)));
  publishMetrics(value, status, usage, { onProjectedResponse, onGenerationDuration });
  return result;
}

/** Ollama emits NDJSON; produce the Responses lifecycle upon clean EOF. */
export function createOllamaChatSseTransformer({
  model, upstreamModel, reasoningEffort = "none", maxBytes = MAX_RESPONSE_BYTES, onProjectedResponse, onGenerationDuration,
} = {}) {
  const state = responseState(model, upstreamModel, reasoningEffort);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const text = [];
  let buffered = "";
  let bufferedBytes = 0;
  let receivedBytes = 0;
  let started = false;
  let ended = false;
  let failed = false;
  let terminal;
  let thinkingReported = false;
  let sequence = 0;
  const address = { item_id: state.itemId, output_index: 0, content_index: 0 };
  const event = (type, fields) => Buffer.from(
    `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...fields })}\n\n`,
  );
  function begin(output) {
    if (started) return;
    started = true;
    const response = envelope(state, "in_progress", "");
    output.push(
      event("response.created", { response }),
      event("response.in_progress", { response }),
      event("response.output_item.added", {
        output_index: 0, item: outputMessage(state, "in_progress", []),
      }),
      event("response.content_part.added", { ...address, part: textPart("") }),
    );
  }
  function processLine(line, output) {
    responseAssert(Buffer.byteLength(line) <= MAX_NDJSON_LINE_BYTES);
    if (/^[ \t\r]*$/u.test(line)) return;
    responseAssert(terminal === undefined);
    const value = readChunk(line, upstreamModel);
    const delta = value.message.content;
    thinkingReported ||= Boolean(value.message.thinking);
    if (value.done) {
      // Do not publish terminal text, status or usage until the transport ends.
      terminal = value;
      return;
    }
    begin(output);
    if (delta.length > 0) {
      text.push(delta);
      output.push(event("response.output_text.delta", { ...address, delta, logprobs: [] }));
    }
  }
  function push(chunk) {
    responseAssert(!failed && !ended);
    try {
      responseAssert(Buffer.isBuffer(chunk));
      receivedBytes += chunk.length;
      responseAssert(receivedBytes <= maxBytes);
      const decoded = decode(decoder, chunk, true);
      const output = [];
      let start = 0;
      for (let end = decoded.indexOf("\n"); end >= 0; end = decoded.indexOf("\n", start)) {
        processLine(buffered + decoded.slice(start, end), output);
        buffered = "";
        bufferedBytes = 0;
        start = end + 1;
      }
      const tail = decoded.slice(start);
      buffered += tail;
      bufferedBytes += Buffer.byteLength(tail);
      responseAssert(bufferedBytes <= MAX_NDJSON_LINE_BYTES);
      return output;
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  function finish() {
    responseAssert(!failed && !ended);
    try {
      decode(decoder);
      responseAssert(terminal !== undefined && /^[ \t\r]*$/u.test(buffered));
    } catch (error) {
      failed = true;
      throw error;
    }
    const output = [];
    begin(output);
    const delta = terminal.message.content;
    if (delta.length > 0) {
      text.push(delta);
      output.push(event("response.output_text.delta", { ...address, delta, logprobs: [] }));
    }
    const fullText = text.join("");
    const status = terminalStatus(terminal);
    const usage = terminalUsage(terminal, thinkingReported);
    const response = envelope(state, status, fullText, usage);
    output.push(
      event("response.output_text.done", { ...address, text: fullText, logprobs: [] }),
      event("response.content_part.done", { ...address, part: textPart(fullText) }),
      event("response.output_item.done", { output_index: 0, item: response.output[0] }),
      event(`response.${status}`, { response }),
    );
    ended = true;
    publishMetrics(terminal, status, usage, { onProjectedResponse, onGenerationDuration });
    return output;
  }
  return Object.freeze({ push, finish, hasTerminalEvent: () => ended });
}
