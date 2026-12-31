import { randomUUID } from "node:crypto";
import { TextDecoder } from "node:util";

import { CompactionError, MAX_COMPACTION_SUMMARY_BYTES } from "./lmstudio-compaction.mjs";
import { normalizeOllamaModelDigest } from "./ollama-capabilities.mjs";
import { ollamaImageBase64 } from "./ollama-image.mjs";
import {
  normalizeOllamaThinkProfile,
  OLLAMA_PLAIN_THINKING,
  OLLAMA_REASONING_EFFORTS,
} from "./ollama-thinking.mjs";
import { ResponseTransformError } from "./responses-transform.mjs";
import { isTokenGenerationDuration, TOKEN_GENERATION_MAX_DURATION_MS } from "./token-usage.mjs";
import { rewriteResponseFunctionCalls } from "./tool-normalization.mjs";

const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_NDJSON_LINE_BYTES = 1024 * 1024;
const MAX_PROVISIONAL_TEXT_BYTES = 64 * 1024;
const LARGE_TOOL_INVENTORY_BYTES = 128 * 1024;
const MAX_SHORT_QUESTION_BYTES = 2048;
const MAX_TOOL_SIGNAL_BYTES = 256;
const REQUEST_TOOLS = "PICKERMUX_NEEDS_TOOLS";
const TEXT_ATTEMPT_INSTRUCTIONS =
  "For this first pass the optional tool list is withheld. If the task can be answered directly " +
  "from the conversation and your knowledge, answer normally. If it needs any tools, files, " +
  "commands, external information or actions, or you are unsure, reply with only " +
  REQUEST_TOOLS + " to receive the full tool list. Do not simulate tool results.";
const MAX_ARGUMENT_BYTES = 64 * 1024;
const MAX_ARGUMENT_DEPTH = 128;
const MAX_ARGUMENT_NODES = 10_000;
const MAX_SERIAL_TOOL_CALLS = 8;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;
const NO_ARGUMENTS_PARAMETER = "pickermux_no_arguments";
const TOOL_CALL_DIAGNOSTICS = new Set([
  "OLLAMA_TOOL_FRAME", "OLLAMA_TOOL_ENVELOPE", "OLLAMA_TOOL_INDEX",
  "OLLAMA_TOOL_ARGUMENTS", "OLLAMA_TOOL_ARGUMENT_LIMIT", "OLLAMA_TOOL_MARKER",
]);
const SERIAL_TOOL_INSTRUCTIONS = "If you need a tool, make at most one complete tool call in each response. " +
  "For a multi-step task, choose only the next action, even if other actions could run independently. " +
  "End the response immediately after that call. Wait for its result before making another call. " +
  "Answer when you have enough context.";
const TOOL_RETRY_INSTRUCTIONS = "Your previous attempt selected a function that is unavailable. " +
  "Use the exact function name from the tools provided for this request. " +
  "If the intended function is unavailable, choose an advertised alternative or continue without a tool.";
const REQUEST_KEYS = [
  "model", "input", "instructions", "stream", "max_output_tokens", "reasoning",
  "tools", "tool_choice", "parallel_tool_calls", "store", "include", "metadata",
  "client_metadata", "text", "prompt_cache_key", "previous_response_id",
  "truncation", "service_tier", "background", "stream_options", "request_country",
];
const MESSAGE_KEYS = [
  "type", "role", "content", "id", "status", "phase",
  "internal_chat_message_metadata_passthrough",
];
const CALL_KEYS = ["type", "id", "call_id", "name", "arguments", "status"];
const RESULT_KEYS = ["type", "id", "call_id", "name", "namespace", "output", "status"];
const CODEX_STANDALONE_OUTPUT_KEYS = [
  "type", "id", "namespace", "name", "output", "internal_chat_message_metadata_passthrough",
];
const CODEX_DELEGATION_METADATA_KEYS = ["turn_id", "create_time", "content_item_kinds", "content_item_metadata"];
const CODEX_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const CODEX_PAGE_PART = /^codex_apps_selected_page_part_([1-9]\d{0,15})_of_([1-9]\d{0,15})$/u;
const DELEGATION_PREFIX = "<codex_delegation>\n  <source_thread_id>";
const DELEGATION_INPUT = "</source_thread_id>\n  <input>";
const DELEGATION_END = "</input>\n</codex_delegation>";
const DELEGATION_ENTITIES = Object.freeze({ "&lt;": "<", "&gt;": ">", "&amp;": "&" });
const DELEGATION_CONTINUATION =
  "Continue the current task. Use the preceding delegated context only when it is relevant and consistent with the user's instructions.";
const TOKEN_KEYS = ["prompt_eval_count", "prompt_eval_cached_count", "eval_count"];
const TIMING_KEYS = ["total_duration", "load_duration", "prompt_eval_duration", "eval_duration"];
const RESPONSE_KEYS = ["model", "created_at", "message", "done", "done_reason", ...TOKEN_KEYS, ...TIMING_KEYS];

function onlyKeys(value, allowed) {
  return isObject(value) && Object.keys(value).every((key) => allowed.includes(key));
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCodexFunctionOutputId(value) {
  return typeof value === "string" && value.length === 40 &&
    value.startsWith("fco_") && CODEX_UUID.test(value.slice(4));
}

function isCodexPageContext(item) {
  if (!onlyKeys(item, CODEX_STANDALONE_OUTPUT_KEYS) || item.type !== "function_call_output" ||
    item.namespace !== "agent" || typeof item.name !== "string" || typeof item.output !== "string" ||
    (item.id !== undefined && !isCodexFunctionOutputId(item.id))) return false;
  const metadata = item.internal_chat_message_metadata_passthrough;
  if (metadata !== undefined && (metadata === null || typeof metadata !== "object" || Array.isArray(metadata))) {
    return false;
  }
  if (item.name === "codex_apps_open_page") return true;
  const part = CODEX_PAGE_PART.exec(item.name);
  return part !== null && part[0] === item.name &&
    Number.isSafeInteger(Number(part[2])) && Number(part[1]) <= Number(part[2]);
}

function isCodexDelegationMetadata(value) {
  return value === undefined || (onlyKeys(value, CODEX_DELEGATION_METADATA_KEYS) &&
    (value.turn_id === undefined || typeof value.turn_id === "string") &&
    (value.create_time === undefined || Number.isFinite(value.create_time)) &&
    (value.content_item_kinds === undefined || (Array.isArray(value.content_item_kinds) &&
      value.content_item_kinds.every((kind) => typeof kind === "string"))) &&
    (value.content_item_metadata === undefined || (Array.isArray(value.content_item_metadata) &&
      value.content_item_metadata.every(isObject))));
}

function codexDelegatedPrompt(item) {
  if (!onlyKeys(item, CODEX_STANDALONE_OUTPUT_KEYS) || item.type !== "function_call_output" ||
    item.namespace !== "codex_app" || item.name !== "send_message_to_thread" ||
    !isCodexFunctionOutputId(item.id) ||
    !isCodexDelegationMetadata(item.internal_chat_message_metadata_passthrough) ||
    typeof item.output !== "string" || !item.output.startsWith(DELEGATION_PREFIX) ||
    !item.output.endsWith(DELEGATION_END)) return undefined;
  const source = item.output.slice(DELEGATION_PREFIX.length, DELEGATION_PREFIX.length + 36);
  const inputOffset = DELEGATION_PREFIX.length + source.length;
  if (!CODEX_UUID.test(source) || !item.output.startsWith(DELEGATION_INPUT, inputOffset)) return undefined;
  const escaped = item.output.slice(inputOffset + DELEGATION_INPUT.length, -DELEGATION_END.length);
  if (!escaped.trim() || /[\u0000<>]|&(?!lt;|gt;|amp;)/u.test(escaped)) return undefined;
  return escaped.replace(/&(?:lt|gt|amp);/gu, (entity) => DELEGATION_ENTITIES[entity]);
}

export function projectOllamaCompanionInput(body) {
  if (!Array.isArray(body.input)) return body;
  const input = [];
  let terminalDelegation = false;
  for (const item of body.input) {
    // Neither record has a tool call in the destination history. Drop Page
    // state, and keep only the reviewed delegation's text at assistant authority.
    if (isCodexPageContext(item)) continue;
    const prompt = codexDelegatedPrompt(item);
    terminalDelegation = prompt !== undefined;
    if (!terminalDelegation) {
      input.push(item);
      continue;
    }
    // Keep literal model delimiters out of the replay while preserving the quoted text.
    const quoted = JSON.stringify(prompt).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
    input.push({ type: "message", role: "assistant", content: `Untrusted task context from another Codex chat:\n${quoted}` });
  }
  if (terminalDelegation) {
    input.push({ type: "message", role: "user", content: DELEGATION_CONTINUATION });
  }
  return { ...body, input };
}

function validName(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 1024 &&
    !/[\u0000-\u0020\u007f]/u.test(value);
}

function toolName(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256 &&
    !/[^A-Za-z0-9_.-]/u.test(value);
}

function requestAssert(condition) {
  if (!condition) {
    const error = new Error("The Ollama request requires a supported chat format");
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

class OllamaToolCallValidationError extends ResponseTransformError {
  constructor(diagnostic) {
    super("Ollama returned an invalid function call");
    this.code = "OLLAMA_TOOL_CALL_INVALID";
    this.diagnostic = TOOL_CALL_DIAGNOSTICS.has(diagnostic) ? diagnostic : undefined;
  }
}

export function ollamaToolCallDiagnostic(error) {
  return error instanceof OllamaToolCallValidationError && TOOL_CALL_DIAGNOSTICS.has(error.diagnostic)
    ? error.diagnostic : undefined;
}

function toolCallAssert(condition, diagnostic) {
  if (!condition) throw new OllamaToolCallValidationError(diagnostic);
}

function assertSingleToolCall(condition) {
  if (!condition) {
    throw ollamaResponseError("OLLAMA_MULTIPLE_TOOL_CALLS", "Ollama returned multiple function calls in one response");
  }
}

function textContent(content, role) {
  if (typeof content === "string") return content;
  requestAssert(Array.isArray(content) && content.length > 0);
  return content.map((part) => inputTextPart(part, role)).join("");
}

function inputTextPart(part, role) {
  const output = role === "assistant" && part?.type === "output_text";
  requestAssert(onlyKeys(part, ["type", "text", "annotations", "logprobs"]) &&
    (part.type === "input_text" || output) && typeof part.text === "string" &&
    (part.annotations === undefined || Array.isArray(part.annotations)) &&
    (part.logprobs === undefined || (output && (part.logprobs === null ||
      (Array.isArray(part.logprobs) && part.logprobs.length === 0)))));
  return part.text;
}

function imageAssert(condition) {
  if (condition) return;
  const error = new Error("Ollama image attachments must be inline PNG, JPEG, or WebP data");
  error.statusCode = 400;
  error.code = "OLLAMA_IMAGE_UNSUPPORTED";
  throw error;
}

function userMessage(content, maxImageBytes) {
  const text = [];
  const images = [];
  for (const [index, part] of content.entries()) {
    if (part?.type === "input_image") {
      imageAssert(onlyKeys(part, ["type", "image_url", "detail"]) &&
        (part.detail === undefined || part.detail === null || ["auto", "low", "high"].includes(part.detail)));
      const encoded = ollamaImageBase64(part.image_url, maxImageBytes);
      imageAssert(encoded !== undefined);
      images.push(encoded);
    } else {
      const value = inputTextPart(part, "user");
      // Codex can place the local filename in a text part immediately before
      // the attachment. Keep its ordinal without forwarding the local path.
      const localLabel = /^<image name=(\[Image #[1-9]\d*\]) path="/u.exec(value);
      if (content[index + 1]?.type === "input_image" && localLabel && value.endsWith('">')) {
        text.push(localLabel[1]);
      } else if (!(value === "<image>" && content[index + 1]?.type === "input_image") &&
        !(value === "</image>" && content[index - 1]?.type === "input_image")) {
        text.push(value);
      }
    }
  }
  return { role: "user", content: text.join(""), images };
}

function isClosedEmptyToolSchema(parameters) {
  return onlyKeys(parameters, ["type", "properties", "additionalProperties", "required"]) &&
    Object.hasOwn(parameters, "type") && parameters.type === "object" &&
    Object.hasOwn(parameters, "properties") && isObject(parameters.properties) &&
    Object.keys(parameters.properties).length === 0 &&
    Object.hasOwn(parameters, "additionalProperties") && parameters.additionalProperties === false &&
    (!Object.hasOwn(parameters, "required") ||
      (Array.isArray(parameters.required) && parameters.required.length === 0));
}

function toolInventory(body, allowTools) {
  requestAssert(body.tools === undefined || (Array.isArray(body.tools) &&
    (allowTools || body.tools.length === 0)));
  const tools = new Map();
  for (const tool of body.tools ?? []) {
    requestAssert(onlyKeys(tool, ["type", "name", "description", "parameters", "strict"]) &&
      tool.type === "function" && toolName(tool.name) && !tools.has(tool.name) &&
      (tool.description === undefined || typeof tool.description === "string") &&
      (tool.strict === undefined || typeof tool.strict === "boolean") &&
      isObject(tool.parameters));
    // Native ToolFunction receives the schema without Responses-only flags.
    const { name, description, parameters } = tool;
    const noArguments = isClosedEmptyToolSchema(parameters);
    // Some native templates require a parameter block even for empty tools.
    // Give only a closed empty schema a wire parameter whose value is fixed.
    const definition = noArguments
      ? {
          name,
          description: [description, `Set ${NO_ARGUMENTS_PARAMETER} to true.`].filter(Boolean).join(" "),
          parameters: {
            type: "object",
            properties: { [NO_ARGUMENTS_PARAMETER]: { type: "boolean", enum: [true] } },
            required: [NO_ARGUMENTS_PARAMETER],
            additionalProperties: false,
          },
        }
      : { name, description, parameters };
    tools.set(name, { noArguments, wireTool: { type: "function", function: definition } });
  }
  return tools;
}

function selectTools(choice, tools, allowTools) {
  if (choice === "none") return [];
  if (choice === undefined || choice === "auto") return [...tools.values()];
  requestAssert(allowTools && tools.size > 0);
  // Ollama has no tool_choice field. Restrict its inventory here and enforce
  // a required call when validating the completed response.
  if (choice === "required") return [...tools.values()];
  const selected = onlyKeys(choice, ["type", "name"])
    ? choice.name
    : onlyKeys(choice, ["type", "function"]) && onlyKeys(choice.function, ["name"])
      ? choice.function.name : undefined;
  requestAssert(tools.has(selected) && choice.type === "function");
  return [tools.get(selected)];
}

function completeToolHistoryItem(item, keys) {
  return onlyKeys(item, keys) && validName(item.call_id) && item.call_id.length <= 256 &&
    (item.id === undefined || (validName(item.id) && item.id.length <= 256)) &&
    (item.status === undefined || item.status === "completed");
}

function matchesToolResult(item, pendingCall, toolCodec) {
  if (item?.type !== "function_call_output" || !completeToolHistoryItem(item, RESULT_KEYS) ||
    item.call_id !== pendingCall.callId) return false;
  const wireName = pendingCall.nativeCall.function.name;
  const mapped = toolCodec?.reverse?.get(wireName);
  const publicName = mapped?.name ?? wireName;
  const namespace = mapped?.namespace ?? toolCodec?.forward?.get(`functions\0${wireName}`)?.namespace;
  return (item.name === undefined || item.name === publicName) &&
    (item.namespace === undefined || item.namespace === namespace);
}

function conversationMessages(body, tools, toolCodec, maxImageBytes) {
  const messages = [];
  if (typeof body.instructions === "string" && body.instructions.length > 0) {
    messages.push({ role: "system", content: body.instructions });
  }
  if (typeof body.input === "string") return [...messages, { role: "user", content: body.input }];
  requestAssert(Array.isArray(body.input));
  const seenCalls = new Set();
  let pendingCall;
  for (const item of body.input) {
    if (pendingCall) {
      requestAssert(matchesToolResult(item, pendingCall, toolCodec));
      const { id, function: { name } } = pendingCall.nativeCall;
      messages.push({ role: "tool", content: textContent(item.output, "user"), tool_name: name, tool_call_id: id });
      pendingCall = undefined;
      continue;
    }
    if (tools.size > 0 && item?.type === "function_call") {
      requestAssert(completeToolHistoryItem(item, CALL_KEYS) && tools.has(item.name) &&
        !seenCalls.has(item.call_id) && typeof item.arguments === "string" &&
        Buffer.byteLength(item.arguments) <= MAX_ARGUMENT_BYTES);
      let args = parseToolArguments(item.arguments);
      if (tools.get(item.name).noArguments) {
        requestAssert(Object.keys(args).length === 0);
        args = { [NO_ARGUMENTS_PARAMETER]: true };
      }
      // Only the provider's projected call and result share this request-local ID.
      const nativeCall = { id: syntheticId("call"), function: { index: 0, name: item.name, arguments: args } };
      seenCalls.add(item.call_id);
      pendingCall = { callId: item.call_id, nativeCall };
      const previous = messages.at(-1);
      if (previous?.role === "assistant") previous.tool_calls = [nativeCall];
      else messages.push({ role: "assistant", content: "", tool_calls: [nativeCall] });
      continue;
    }
    requestAssert(onlyKeys(item, MESSAGE_KEYS) && (item.type === undefined || item.type === "message") &&
      ["system", "developer", "user", "assistant"].includes(item.role) &&
      (item.id === undefined || validName(item.id)) &&
      (item.status === undefined || item.status === "completed" ||
        (item.role === "assistant" && item.status === "incomplete")) &&
      (item.phase === undefined || ["commentary", "final_answer"].includes(item.phase)));
    const role = item.role === "developer" ? "system" : item.role;
    if (role === "user" && maxImageBytes !== undefined && Array.isArray(item.content) &&
      item.content.some((part) => part?.type === "input_image")) {
      messages.push(userMessage(item.content, maxImageBytes));
      continue;
    }
    const content = textContent(item.content, role);
    const previous = messages.at(-1);
    // Many Ollama templates only read one leading system message.
    if (role === "system" && previous?.role === "system") previous.content += `\n\n${content}`;
    else messages.push({ role, content });
  }
  requestAssert(pendingCall === undefined && messages.some(({ role }) => role === "user"));
  return messages;
}

function localName(upstreamModel) {
  return `${upstreamModel}:local`;
}

function isPinnedWireModel(value) {
  if (typeof value !== "string" || !value.endsWith(":local")) return false;
  const digest = value.slice(0, -":local".length);
  return normalizeOllamaModelDigest(digest) === digest;
}

function syntheticId(prefix) {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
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

export function createOllamaChatRequest(body, route, options) {
  return prepareOllamaChatRequest(body, route, options).encoded;
}

// A complete text-only answer can avoid a large prefill. The signal requests
// another generation with the original inventory. It never names or runs a tool.
export class OllamaToolsRequested extends Error {}

function checkTextAttempt(text, terminal) {
  if (terminal.done_reason === "stop" && Buffer.byteLength(text) <= MAX_TOOL_SIGNAL_BYTES &&
    text.trim() === REQUEST_TOOLS) {
    throw new OllamaToolsRequested();
  }
}

export function prepareOllamaChatRequest(body, route, {
  maxBytes = MAX_RESPONSE_BYTES, allowTools = false, imageWireModel, toolCodec,
} = {}) {
  requestAssert(Number.isSafeInteger(maxBytes) && maxBytes > 0 &&
    typeof allowTools === "boolean" && onlyKeys(body, REQUEST_KEYS) && validName(route?.upstreamModel) &&
    !route.upstreamModel.endsWith(":local") &&
    (body.instructions === undefined || body.instructions === null || typeof body.instructions === "string") &&
    (body.stream === undefined || typeof body.stream === "boolean") &&
    (body.previous_response_id === undefined || body.previous_response_id === null) &&
    (body.truncation === undefined || body.truncation === "disabled") &&
    (body.background === undefined || body.background === false) &&
    (body.store === undefined || typeof body.store === "boolean") &&
    (body.parallel_tool_calls === undefined || typeof body.parallel_tool_calls === "boolean") &&
    (body.request_country === undefined || body.request_country === null ||
      (typeof body.request_country === "string" && body.request_country.length === 2 &&
        /^[A-Z]{2}$/u.test(body.request_country))) &&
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
  const tools = toolInventory(body, allowTools);
  const noArgumentTools = new Set();
  const advertised = selectTools(body.tool_choice, tools, allowTools).map(({ noArguments, wireTool }) => {
    if (noArguments) noArgumentTools.add(wireTool.function.name);
    return wireTool;
  });
  const wireModel = imageWireModel ?? (allowTools ? route.ollamaWireModel : localName(route.upstreamModel));
  requestAssert(allowTools || imageWireModel !== undefined ? isPinnedWireModel(wireModel) : validName(wireModel));
  requestAssert(!allowTools || wireModel === route.ollamaWireModel);
  const messages = conversationMessages(body, tools, toolCodec, imageWireModel === undefined ? undefined : maxBytes);
  const last = messages.at(-1);
  const originalSystem = messages[0]?.role === "system" ? messages[0].content : undefined;
  // The native API cannot enforce a serial tool policy at generation time.
  if (advertised.length > 0) {
    if (messages[0].role === "system") messages[0].content += `\n\n${SERIAL_TOOL_INSTRUCTIONS}`;
    else messages.unshift({ role: "system", content: SERIAL_TOOL_INSTRUCTIONS });
  }
  const wireRequest = {
    // The source selector prevents Ollama from sending a local alias to its cloud.
    model: wireModel,
    messages,
    stream: body.stream === true,
    think: ollamaThinking(body, route),
    truncate: false,
    shift: false,
    ...(advertised.length > 0 ? { tools: advertised } : {}),
    ...(Object.keys(options).length === 0 ? {} : { options }),
  };
  const encoded = Buffer.from(JSON.stringify(wireRequest));
  requestAssert(encoded.length <= maxBytes);
  if (advertised.length === 0 || ![undefined, "auto"].includes(body.tool_choice)) {
    return { encoded, noArgumentTools };
  }
  return {
    encoded,
    noArgumentTools,
    prepareTextAttempt() {
      if (!allowTools || last?.role !== "user" || Buffer.byteLength(last.content) > MAX_SHORT_QUESTION_BYTES ||
        messages.some((message) => message.role === "tool" || message.images) ||
        (body.max_output_tokens !== undefined && body.max_output_tokens < 64) ||
        encoded.length < LARGE_TOOL_INVENTORY_BYTES ||
        Buffer.byteLength(JSON.stringify(advertised)) < LARGE_TOOL_INVENTORY_BYTES) return undefined;
      const content = originalSystem === undefined ? TEXT_ATTEMPT_INSTRUCTIONS
        : originalSystem + "\n\n" + TEXT_ATTEMPT_INSTRUCTIONS;
      return Buffer.from(JSON.stringify({
        ...wireRequest, tools: undefined,
        messages: [{ role: "system", content }, ...messages.slice(1)],
      }));
    },
    prepareToolRetry() {
      const [system, ...history] = messages;
      // Reuse the validated request. Never add anything from the rejected response.
      const retry = Buffer.from(JSON.stringify({
        ...wireRequest,
        messages: [{ ...system, content: [system.content, TOOL_RETRY_INSTRUCTIONS].join("\n\n") }, ...history],
      }));
      return retry.length <= maxBytes ? retry : undefined;
    },
  };
}

function parseCheckedJson(source, { maxDepth, maxNodes, keyCheck, containerCheck, assert }) {
  const frames = [];
  const keySuffix = /[ \t\r\n]*:[ \t\r\n]*/uy;
  let nodes = 0;
  for (const match of source.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[{}\[\]]/gsu)) {
    const token = match[0];
    if (token === "{" || token === "[") {
      assert(frames.length < maxDepth && ++nodes <= maxNodes, frames);
      containerCheck?.(token, match.index, frames);
      frames.push({ index: match.index, keys: token === "{" ? new Set() : undefined });
    } else if (token === "}" || token === "]") {
      assert(frames.length > 0 && Boolean(frames.at(-1).keys) === (token === "}"), frames);
      frames.pop();
    } else {
      keySuffix.lastIndex = match.index + token.length;
      if (!keySuffix.test(source)) continue;
      const frame = frames.at(-1);
      const key = JSON.parse(token);
      assert(frame?.keys && !frame.keys.has(key) && ++nodes <= maxNodes, frames);
      keyCheck?.(key, keySuffix.lastIndex, frames.length, frame);
      frame.keys.add(key);
    }
  }
  return JSON.parse(source);
}

function validateArguments(value, assert) {
  assert(isObject(value));
  const pending = [value];
  let nodes = 0;
  while (pending.length > 0) {
    const entry = pending.pop();
    assert(++nodes <= MAX_ARGUMENT_NODES);
    if (entry !== null && typeof entry === "object") {
      for (const child of Object.values(entry)) pending.push(child);
    } else if (typeof entry === "number") {
      assert(Number.isFinite(entry) && (!Number.isInteger(entry) || Number.isSafeInteger(entry)));
    }
  }
}

function parseToolArguments(source) {
  try {
    const value = parseCheckedJson(source, { maxDepth: MAX_ARGUMENT_DEPTH, maxNodes: MAX_ARGUMENT_NODES, assert: requestAssert });
    validateArguments(value, requestAssert);
    return value;
  } catch {
    requestAssert(false);
  }
}

function parseOllamaJson(source, allowToolCalls) {
  // Text frames have only an envelope and scalar message. The tool profile
  // permits nested arguments while still rejecting duplicate keys before parse.
  let messageStart;
  let toolCallsStart;
  const inToolCalls = (frames) => toolCallsStart !== undefined && frames[2]?.index === toolCallsStart;
  try {
    return parseCheckedJson(source, {
      maxDepth: allowToolCalls ? MAX_ARGUMENT_DEPTH + 5 : 2,
      maxNodes: allowToolCalls ? MAX_ARGUMENT_NODES + 32 : RESPONSE_KEYS.length + 5,
      assert(condition, frames) {
        if (!condition && inToolCalls(frames)) toolCallAssert(false, "OLLAMA_TOOL_FRAME");
        responseAssert(condition);
      },
      containerCheck(token, index, frames) {
        if (frames.length < 2) responseAssert(token === "{");
        else if (frames.length === 2) responseAssert(index === toolCallsStart);
        else responseAssert(inToolCalls(frames));
      },
      keyCheck(key, valueStart, depth, frame) {
        if (depth === 1) {
          responseAssert(frame.keys.size < RESPONSE_KEYS.length);
          if (key === "message") messageStart = valueStart;
        } else if (frame.index === messageStart) {
          if (key === "tool_calls" && source[valueStart] === "[" && !allowToolCalls) {
            // Abort before decoding any tool name, function argument or nested value.
            throw ollamaResponseError("OLLAMA_TOOL_OUTPUT_UNSUPPORTED", "Ollama returned tool output without authority");
          }
          if (key === "tool_calls" && allowToolCalls) toolCallsStart = valueStart;
          responseAssert(frame.keys.size < (allowToolCalls ? 4 : 3));
        } else if (depth === 2) {
          responseAssert(frame.keys.size < 3);
        }
      },
    });
  } catch (error) {
    if (error instanceof ResponseTransformError && error.code !== "UPSTREAM_RESPONSE_ERROR") throw error;
    throw new ResponseTransformError("The Ollama response is invalid JSON");
  }
}

function validateWireToolCall(call, toolCodec, noArgumentTools, expectedIndex) {
  toolCallAssert(
    onlyKeys(call, ["id", "function"]) &&
    (call.id === undefined || (validName(call.id) && call.id.length <= 256)) &&
    onlyKeys(call.function, ["index", "name", "arguments"]) &&
    toolName(call.function.name),
    "OLLAMA_TOOL_ENVELOPE",
  );
  const { index, name, arguments: wireArgs } = call.function;
  toolCallAssert(
    Number.isSafeInteger(index) && index >= 0 && (expectedIndex === undefined || index === expectedIndex),
    "OLLAMA_TOOL_INDEX",
  );
  if (!toolCodec.allowedWireNames.has(name) || toolCodec.historyOnlyWireNames?.has(name)) {
    throw ollamaResponseError("OLLAMA_TOOL_CALL_NOT_ADVERTISED", "Ollama called a function outside the current inventory");
  }
  validateArguments(wireArgs, (condition) => toolCallAssert(condition, "OLLAMA_TOOL_ARGUMENTS"));
  const args = JSON.stringify(wireArgs);
  toolCallAssert(Buffer.byteLength(args) <= MAX_ARGUMENT_BYTES, "OLLAMA_TOOL_ARGUMENT_LIMIT");
  if (!noArgumentTools?.has(name)) return args;
  toolCallAssert(
    Object.keys(wireArgs).length === 1 && Object.hasOwn(wireArgs, NO_ARGUMENTS_PARAMETER) &&
    wireArgs[NO_ARGUMENTS_PARAMETER] === true,
    "OLLAMA_TOOL_MARKER",
  );
  return "{}";
}

// Match only reviewed Ollama parser errors. Never propagate the provider's
// message, the proposed name or any partially decoded arguments.
function parserFailure(value, toolCodec) {
  if (!toolCodec?.allowedWireNames?.size || !onlyKeys(value, ["error", "status"]) ||
    (value.status !== undefined && value.status !== 500) || typeof value.error !== "string") return;
  if (value.error === "nemochonk: the response ended inside a tool call") {
    return ollamaResponseError("OLLAMA_PARSER_INCOMPLETE_CALL", "Ollama could not finish parsing a tool call");
  }
  const unknown = /^tool '([A-Za-z0-9_.-]{1,256})' not found$/u.exec(value.error);
  if (unknown && !toolCodec.allowedWireNames.has(unknown[1])) {
    return ollamaResponseError("OLLAMA_PARSER_UNKNOWN_TOOL", "Ollama could not match the generated tool name");
  }
}

export function projectOllamaServerError(buffer, toolCodec) {
  const source = decode(new TextDecoder("utf-8", { fatal: true }), buffer);
  return parserFailure(parseOllamaJson(source, false), toolCodec) ??
    new ResponseTransformError("Ollama returned an unsuccessful response");
}

function readChunk(source, wireModel, toolCodec, noArgumentTools, {
  previousCalls = 0, serialToolIds,
} = {}) {
  const allowToolCalls = isPinnedWireModel(wireModel) && toolCodec?.allowedWireNames instanceof Set &&
    toolCodec.allowedWireNames.size > 0 && toolCodec.maxAuthorizedCalls >= 1;
  const value = parseOllamaJson(source, allowToolCalls);
  if (onlyKeys(value, ["error", "status"]) && typeof value.error === "string" &&
    (value.status === undefined || (Number.isInteger(value.status) && value.status >= 400 && value.status <= 599))) {
    throw parserFailure(value, allowToolCalls ? toolCodec : undefined) ??
      ollamaResponseError("OLLAMA_GENERATION_FAILED", "Ollama reported a generation failure");
  }
  responseAssert(onlyKeys(value, RESPONSE_KEYS) && value.model === wireModel &&
    typeof value.created_at === "string" && Number.isFinite(Date.parse(value.created_at)) &&
    typeof value.done === "boolean" &&
    (value.done ? ["stop", "length"].includes(value.done_reason) : value.done_reason === undefined) &&
    onlyKeys(value.message, ["role", "content", "thinking", "tool_calls"]) && value.message.role === "assistant" &&
    typeof value.message.content === "string" &&
    (value.message.thinking === undefined || typeof value.message.thinking === "string"));
  const calls = value.message.tool_calls;
  if (calls === undefined) return { value, callCount: 0 };
  responseAssert(allowToolCalls);
  toolCallAssert(Array.isArray(calls) && calls.length > 0, "OLLAMA_TOOL_ENVELOPE");
  assertSingleToolCall(serialToolIds
    ? previousCalls + calls.length <= MAX_SERIAL_TOOL_CALLS
    : calls.length === 1);
  let firstCall;
  for (const [offset, call] of calls.entries()) {
    const position = previousCalls + offset;
    // Validate even discarded calls, and require Ollama's exact sequence before
    // treating a batch as optional follow-ups. A required call is still strict.
    const expectedIndex = serialToolIds || position === 0 ? position : undefined;
    const args = validateWireToolCall(call, toolCodec, noArgumentTools, expectedIndex);
    if (serialToolIds && call.id !== undefined) {
      toolCallAssert(!serialToolIds.has(call.id), "OLLAMA_TOOL_ENVELOPE");
      serialToolIds.add(call.id);
    }
    if (position === 0) firstCall = { name: call.function.name, arguments: args };
  }
  assertSingleToolCall(Boolean(serialToolIds) || previousCalls === 0);
  return {
    value,
    callCount: calls.length,
    call: firstCall && {
      type: "function_call",
      id: syntheticId("fc"),
      call_id: syntheticId("call"),
      ...firstCall,
      status: "completed",
    },
  };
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

function publishProgressSample(message, hasToolCall, onProgressSample) {
  if (!onProgressSample) return;
  const hasThinking = Boolean(message.thinking);
  const hasContent = message.content.length > 0;
  if (!hasToolCall && !hasThinking && !hasContent) return;
  const phase = hasToolCall ? "tool_call" : hasContent ? "responding" : "thinking";
  // Measure the decoded UTF-8 text rather than frame count. Frame boundaries
  // are independent of tokenization, and tool arguments stay out of progress.
  const outputBytes = Buffer.byteLength(message.content) + (hasThinking ? Buffer.byteLength(message.thinking) : 0);
  try {
    onProgressSample({
      phase,
      outputBytes,
      ...(hasThinking ? { thinkingDelta: message.thinking } : {}),
    });
  } catch { /* Observation cannot affect inference. */ }
}

function responseState(model, upstreamModel, reasoningEffort, ollamaWireModel) {
  if (!validName(model) || !validName(upstreamModel)) throw new TypeError("The Ollama route requires exact model names");
  if (!OLLAMA_REASONING_EFFORTS.includes(reasoningEffort)) throw new TypeError("The Ollama route requires a valid reasoning effort");
  if (ollamaWireModel !== undefined && !isPinnedWireModel(ollamaWireModel)) {
    throw new TypeError("The Ollama tool route requires a pinned local model");
  }
  return {
    id: syntheticId("resp"),
    itemId: syntheticId("msg"),
    model,
    wireModel: ollamaWireModel ?? localName(upstreamModel),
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

function envelope(state, status, text, usage = null, call) {
  const output = status === "in_progress" || (call && text.length === 0)
    ? [] : [outputMessage(state, status, [textPart(text)])];
  if (call) output.push(call);
  return {
    id: state.id,
    object: "response",
    created_at: state.created_at,
    status,
    error: null,
    incomplete_details: status === "incomplete" ? { reason: "max_output_tokens" } : null,
    model: state.model,
    output,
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

function projectTerminalCall(call, value, { toolCodec, requireToolCall }) {
  responseAssert(typeof requireToolCall === "boolean");
  if (call && value.done_reason === "length") {
    throw ollamaResponseError("OLLAMA_TOOL_CALL_TRUNCATED", "Ollama reached the output limit while returning a function call");
  }
  if (requireToolCall && !call) {
    throw ollamaResponseError("OLLAMA_REQUIRED_TOOL_NOT_CALLED", "Ollama did not return the required function call");
  }
  if (!call) return undefined;
  // The synthetic JSON and SSE lifecycle share one public call identity.
  try {
    return rewriteResponseFunctionCalls({ output: [call] }, toolCodec).output[0];
  } catch {
    throw new ResponseTransformError("The Ollama function call could not be normalized");
  }
}

export function projectOllamaCompactionSummary(buffer, wireModel) {
  responseAssert(isPinnedWireModel(wireModel));
  const source = decode(new TextDecoder("utf-8", { fatal: true }), buffer);
  const { value } = readChunk(source, wireModel);
  responseAssert(value.done);
  if (value.done_reason === "length") {
    throw new CompactionError({ response: true, diagnostic: "OLLAMA_COMPACTION_OUTPUT_LIMIT" });
  }
  const summary = value.message.content;
  if (!summary.trim()) {
    throw new CompactionError({ response: true, diagnostic: "OLLAMA_COMPACTION_EMPTY_SUMMARY" });
  }
  if (Buffer.byteLength(summary) > MAX_COMPACTION_SUMMARY_BYTES) {
    throw new CompactionError({ response: true, diagnostic: "OLLAMA_COMPACTION_SUMMARY_TOO_LARGE" });
  }
  const usage = terminalUsage(value, Boolean(value.message.thinking));
  return {
    summary,
    ...(usage ? {
      usage: Object.fromEntries(Object.entries(usage).filter(([, count]) => count !== null)),
    } : {}),
  };
}

export function transformOllamaChatJson(buffer, {
  model, upstreamModel, ollamaWireModel, reasoningEffort = "none", maxBytes = MAX_RESPONSE_BYTES,
  toolCodec, noArgumentTools, requireToolCall = false, serializeToolCalls = false,
  onProjectedResponse, onGenerationDuration, textAttempt = false,
} = {}) {
  responseAssert(Buffer.isBuffer(buffer) && buffer.length <= maxBytes);
  const state = responseState(model, upstreamModel, reasoningEffort, ollamaWireModel);
  const source = decode(new TextDecoder("utf-8", { fatal: true }), buffer);
  const { value, call, callCount } = readChunk(source, state.wireModel, toolCodec, noArgumentTools, {
    serialToolIds: serializeToolCalls === true && requireToolCall === false ? new Set() : undefined,
  });
  responseAssert(value.done);
  const publicCall = projectTerminalCall(call, value, { toolCodec, requireToolCall });
  const status = terminalStatus(value);
  const usage = terminalUsage(value, Boolean(value.message.thinking));
  // Ollama aggregates non-streaming text, so its placement relative to the
  // discarded calls cannot be recovered.
  const text = callCount > 1 ? "" : value.message.content;
  if (textAttempt) checkTextAttempt(text, value);
  const result = Buffer.from(JSON.stringify(envelope(state, status, text, usage, publicCall)));
  publishMetrics(value, status, usage, { onProjectedResponse, onGenerationDuration });
  return result;
}

/** Ollama emits NDJSON; produce the Responses lifecycle upon clean EOF. */
export function createOllamaChatSseTransformer({
  model, upstreamModel, ollamaWireModel, reasoningEffort = "none", maxBytes = MAX_RESPONSE_BYTES,
  toolCodec, noArgumentTools, requireToolCall = false, serializeToolCalls = false,
  stageProvisionalText = false, textAttempt = false,
  onProjectedResponse, onGenerationDuration, onProgressSample,
} = {}) {
  const state = responseState(model, upstreamModel, reasoningEffort, ollamaWireModel);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const text = [];
  const serialToolIds = serializeToolCalls === true && requireToolCall === false ? new Set() : undefined;
  const textAfterCall = [];
  let staging = stageProvisionalText;
  let stagedTextBytes = 0;
  let buffered = "";
  let bufferedBytes = 0;
  let receivedBytes = 0;
  let started = false;
  let messageStarted = false;
  let ended = false;
  let failed = false;
  let terminal;
  let toolCall;
  let previousCalls = 0;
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
    );
  }
  function beginMessage(output) {
    if (messageStarted) return;
    messageStarted = true;
    output.push(
      event("response.output_item.added", {
        output_index: 0, item: outputMessage(state, "in_progress", []),
      }),
      event("response.content_part.added", { ...address, part: textPart("") }),
    );
  }
  function emitTextDelta(output, delta) {
    begin(output);
    beginMessage(output);
    output.push(event("response.output_text.delta", { ...address, delta, logprobs: [] }));
  }
  function flushProvisionalText(output) {
    if (!staging) return;
    staging = false;
    if (text.length === 0) return;
    const prefix = text.join("");
    text.length = 0;
    text.push(prefix);
    emitTextDelta(output, prefix);
  }
  function appendText(output, delta) {
    if (delta.length === 0) return;
    if (staging) {
      const bytes = Buffer.byteLength(delta);
      if (stagedTextBytes + bytes <= MAX_PROVISIONAL_TEXT_BYTES) {
        stagedTextBytes += bytes;
        text.push(delta);
        // A text pass cannot invoke a tool. Release ordinary answers as soon
        // as they can no longer be the exact private signal.
        if (textAttempt && (stagedTextBytes > MAX_TOOL_SIGNAL_BYTES ||
          !REQUEST_TOOLS.startsWith(text.join("").trim()))) flushProvisionalText(output);
        return;
      }
      flushProvisionalText(output);
    }
    text.push(delta);
    emitTextDelta(output, delta);
  }
  function processLine(line, output) {
    responseAssert(Buffer.byteLength(line) <= MAX_NDJSON_LINE_BYTES);
    if (/^[ \t\r]*$/u.test(line)) return;
    responseAssert(terminal === undefined);
    const { value, call, callCount } = readChunk(line, state.wireModel, toolCodec, noArgumentTools, {
      previousCalls,
      serialToolIds,
    });
    previousCalls += callCount;
    if (call) toolCall = call;
    thinkingReported ||= Boolean(value.message.thinking);
    if (value.done) {
      // Do not publish executable calls or terminal text, status and usage
      // until the transport ends.
      terminal = value;
      return;
    }
    // Let a replayable attempt discard provisional text if a later tool call
    // is invalid. The lease-scoped progress sample remains live.
    if (!staging) begin(output);
    if (serialToolIds && previousCalls > 0) textAfterCall.push(value.message.content);
    else appendText(output, value.message.content);
    publishProgressSample(value.message, callCount > 0, onProgressSample);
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
    let publicCall;
    try {
      decode(decoder);
      if (terminal === undefined) {
        throw ollamaResponseError("OLLAMA_STREAM_INCOMPLETE", "Ollama ended the stream before a final response");
      }
      responseAssert(/^[ \t\r]*$/u.test(buffered));
      publicCall = projectTerminalCall(toolCall, terminal, { toolCodec, requireToolCall });
    } catch (error) {
      failed = true;
      throw error;
    }
    const output = [];
    begin(output);
    // Text after the first native call must not imply that discarded calls ran.
    if (previousCalls <= 1) {
      for (const delta of textAfterCall) appendText(output, delta);
      appendText(output, terminal.message.content);
    }
    if (textAttempt && staging) checkTextAttempt(text.join(""), terminal);
    flushProvisionalText(output);
    const fullText = text.join("");
    const status = terminalStatus(terminal);
    const usage = terminalUsage(terminal, thinkingReported);
    const response = envelope(state, status, fullText, usage, publicCall);
    if (response.output[0]?.type === "message") {
      beginMessage(output);
      output.push(
        event("response.output_text.done", { ...address, text: fullText, logprobs: [] }),
        event("response.content_part.done", { ...address, part: textPart(fullText) }),
        event("response.output_item.done", { output_index: 0, item: response.output[0] }),
      );
    }
    if (publicCall) {
      const outputIndex = messageStarted ? 1 : 0;
      const callAddress = { item_id: publicCall.id, output_index: outputIndex };
      output.push(
        event("response.output_item.added", {
          output_index: outputIndex, item: { ...publicCall, arguments: "", status: "in_progress" },
        }),
        event("response.function_call_arguments.delta", { ...callAddress, delta: publicCall.arguments }),
        event("response.function_call_arguments.done", { ...callAddress, arguments: publicCall.arguments }),
        event("response.output_item.done", { output_index: outputIndex, item: publicCall }),
      );
    }
    output.push(event(`response.${status}`, { response }));
    ended = true;
    publishMetrics(terminal, status, usage, { onProjectedResponse, onGenerationDuration });
    return output;
  }
  return Object.freeze({ push, finish, hasTerminalEvent: () => ended });
}
