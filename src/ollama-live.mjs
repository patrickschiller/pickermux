import { TextDecoder } from "node:util";

export const OLLAMA_LIVE_CONTRACT_VERSION = 1;
export const OLLAMA_LIVE_PATH = "/ollama-progress";
export const OLLAMA_LIVE_MAX_REQUEST_BYTES = 256;
export const OLLAMA_LIVE_MAX_THINKING_BYTES = 16 * 1024;
const MAX_ACTIVE_REQUESTS = 128;
const MAX_ELAPSED_MS = 3_600_000;
const BYTES_PER_ESTIMATED_TOKEN = 4;
const MAX_OUTPUT_TOKEN_ESTIMATE = 1_000_000;
const MAX_OUTPUT_BYTES = MAX_OUTPUT_TOKEN_ESTIMATE * BYTES_PER_ESTIMATED_TOKEN;
const MAX_SAMPLE_BYTES = 1024 * 1024;
const MAX_TOKENS_PER_SECOND = 1_000_000;
const THINKING_LEASE_MS = 4_000;
const PHASES = ["preparing", "thinking", "responding", "tool_call"];
const PROGRESS_KEYS = ["schemaVersion", "activeRequests", "request"];
const REQUEST_KEYS = [
  "phase", "elapsedMs", "outputTokenEstimate", "outputTokensPerSecond", "thinking", "thinkingTruncated",
];

function onlyKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key));
}

function count(value, max) {
  return Number.isSafeInteger(value) && value >= 0 && value <= max;
}

/** The two-key consent grammar rejects duplicate or escaped-equivalent keys. */
export function parseOllamaLiveRequest(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length > OLLAMA_LIVE_MAX_REQUEST_BYTES) return null;
  try {
    const source = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    const value = JSON.parse(source);
    if (!onlyKeys(value, ["schemaVersion", "showThinking"]) || value.schemaVersion !== OLLAMA_LIVE_CONTRACT_VERSION ||
      typeof value.showThinking !== "boolean" ||
      [...source.matchAll(/"(?:[^"\\]|\\.)*"[ \t\r\n]*:/gu)].length !== 2) return null;
    return { schemaVersion: OLLAMA_LIVE_CONTRACT_VERSION, showThinking: value.showThinking };
  } catch {
    return null;
  }
}

/** Rebuild the finite projection before exposing it outside the bridge. */
export function projectOllamaLiveProgress(value, { showThinking = false } = {}) {
  if (!onlyKeys(value, PROGRESS_KEYS) || value.schemaVersion !== OLLAMA_LIVE_CONTRACT_VERSION ||
    !count(value.activeRequests, MAX_ACTIVE_REQUESTS)) return null;
  const { activeRequests, request } = value;
  if (activeRequests === 0) {
    return request === null ? { schemaVersion: OLLAMA_LIVE_CONTRACT_VERSION, activeRequests, request: null } : null;
  }
  if (!onlyKeys(request, REQUEST_KEYS) || !PHASES.includes(request.phase) || !count(request.elapsedMs, MAX_ELAPSED_MS)) return null;
  const { phase, elapsedMs, outputTokenEstimate, outputTokensPerSecond, thinking, thinkingTruncated } = request;
  if (outputTokenEstimate !== undefined &&
    (!count(outputTokenEstimate, MAX_OUTPUT_TOKEN_ESTIMATE) || outputTokenEstimate < 1)) return null;
  if (outputTokensPerSecond !== undefined &&
    (outputTokenEstimate === undefined || !Number.isFinite(outputTokensPerSecond) ||
      outputTokensPerSecond <= 0 || outputTokensPerSecond > MAX_TOKENS_PER_SECOND)) return null;
  if (Object.hasOwn(request, "thinking") || Object.hasOwn(request, "thinkingTruncated")) {
    if (typeof thinking !== "string" || thinking.length === 0 ||
      thinking.length > OLLAMA_LIVE_MAX_THINKING_BYTES || Buffer.byteLength(thinking) > OLLAMA_LIVE_MAX_THINKING_BYTES ||
      typeof thinkingTruncated !== "boolean") return null;
  }
  const projected = { phase, elapsedMs };
  if (outputTokenEstimate !== undefined) projected.outputTokenEstimate = outputTokenEstimate;
  if (outputTokensPerSecond !== undefined) projected.outputTokensPerSecond = outputTokensPerSecond;
  if (showThinking === true && thinking !== undefined) Object.assign(projected, { thinking, thinkingTruncated });
  return { schemaVersion: OLLAMA_LIVE_CONTRACT_VERSION, activeRequests, request: projected };
}

/** Volatile samples have no authority over inference or its terminal usage. */
export function createOllamaLiveTracker({
  now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  const active = new Set();
  let latest;
  let closed = false;
  let lease;
  let timer;
  let thinking = "";
  let thinkingTruncated = false;

  function clearThinking() {
    thinking = "";
    thinkingTruncated = false;
  }

  function stopShowingThinking() {
    if (timer !== undefined) clearTimer(timer);
    lease = undefined;
    timer = undefined;
    clearThinking();
  }

  function expireThinking(time) {
    if (lease !== undefined && time >= lease.deadline) stopShowingThinking();
  }

  function appendThinking(delta) {
    const cutoff = Math.max(0, delta.length - OLLAMA_LIVE_MAX_THINKING_BYTES);
    // Start at a complete Unicode character even if a large incoming frame
    // or multibyte UTF-8 character crosses the retained tail boundary.
    const leadingSurrogate = cutoff > 0 && /[\uDC00-\uDFFF]/u.test(delta[cutoff]);
    const text = Buffer.from(thinking + delta.slice(cutoff + Number(leadingSurrogate)));
    let start = Math.max(0, text.length - OLLAMA_LIVE_MAX_THINKING_BYTES);
    while ((text[start] & 0xc0) === 0x80) start += 1;
    thinking = text.subarray(start).toString("utf8");
    thinkingTruncated ||= cutoff > 0 || start > 0;
  }

  function begin() {
    if (closed || active.size >= MAX_ACTIVE_REQUESTS) return undefined;
    const startedAt = now();
    if (!Number.isFinite(startedAt)) return undefined;
    const request = {
      phase: "preparing", startedAt, firstOutputAt: undefined, firstOutputBytes: 0,
      lastOutputAt: undefined, outputBytes: 0, outputSamples: 0,
    };
    active.add(request);
    latest = request;
    clearThinking();
    return {
      sample(sample) {
        if (!active.has(request) || sample?.phase === "preparing" || !PHASES.includes(sample?.phase) ||
          !count(sample.outputBytes, MAX_SAMPLE_BYTES)) return;
        const time = now();
        if (!Number.isFinite(time) || time < request.startedAt) return;
        request.phase = sample.phase;
        if (sample.outputBytes > 0 && request.outputBytes < MAX_OUTPUT_BYTES) {
          if (request.firstOutputAt === undefined) {
            request.firstOutputAt = time;
            request.firstOutputBytes = sample.outputBytes;
          }
          request.lastOutputAt = time;
          request.outputSamples += 1;
          request.outputBytes = Math.min(MAX_OUTPUT_BYTES, request.outputBytes + sample.outputBytes);
        }
        expireThinking(time);
        if (latest === request && lease !== undefined && typeof sample.thinkingDelta === "string" &&
          sample.thinkingDelta.length > 0) appendThinking(sample.thinkingDelta);
      },
      finish() {
        if (!active.delete(request) || latest !== request) return;
        latest = [...active].at(-1);
        clearThinking();
      },
    };
  }

  function snapshot({ showThinking = false } = {}) {
    const time = now();
    if (!closed && showThinking === true && Number.isFinite(time)) {
      expireThinking(time);
      if (timer !== undefined) clearTimer(timer);
      const currentLease = { deadline: time + THINKING_LEASE_MS };
      lease = currentLease;
      timer = setTimer(() => {
        if (lease === currentLease) stopShowingThinking();
      }, THINKING_LEASE_MS);
      timer?.unref?.();
    } else {
      stopShowingThinking();
    }
    let request = null;
    if (latest) {
      const elapsedMs = Number.isFinite(time)
        ? Math.min(MAX_ELAPSED_MS, Math.max(0, Math.floor(time - latest.startedAt))) : 0;
      request = { phase: latest.phase, elapsedMs };
      if (latest.outputBytes > 0) {
        request.outputTokenEstimate = Math.max(1, Math.round(latest.outputBytes / BYTES_PER_ESTIMATED_TOKEN));
      }
      const observedMs = latest.lastOutputAt - latest.firstOutputAt;
      if (latest.outputSamples >= 3 && observedMs >= 200) {
        // The first sample has no preceding timed interval. Leave it out
        // of the rate, and use only the observed output window.
        const observedTokens = (latest.outputBytes - latest.firstOutputBytes) / BYTES_PER_ESTIMATED_TOKEN;
        const rate = Math.round(observedTokens * 10_000 / observedMs) / 10;
        if (rate > 0 && rate <= MAX_TOKENS_PER_SECOND) request.outputTokensPerSecond = rate;
      }
      if (lease !== undefined && thinking.length > 0) Object.assign(request, { thinking, thinkingTruncated });
    }
    return projectOllamaLiveProgress({ schemaVersion: OLLAMA_LIVE_CONTRACT_VERSION, activeRequests: active.size, request }, {
      showThinking,
    });
  }

  return Object.freeze({
    begin, snapshot,
    close() {
      closed = true;
      active.clear();
      latest = undefined;
      stopShowingThinking();
    },
  });
}
