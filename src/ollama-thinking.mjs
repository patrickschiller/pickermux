import { createHash } from "node:crypto";

const NAMED_EFFORTS = Object.freeze(["minimal", "low", "medium", "high", "xhigh", "max"]);
export const OLLAMA_REASONING_EFFORTS = Object.freeze(["none", ...NAMED_EFFORTS]);

export const OLLAMA_BOOLEAN_THINKING_DESCRIPTION = "Thinking on (Ollama)";
export const OLLAMA_PLAIN_THINKING = Object.freeze({
  reasoningEffort: "none",
  reasoningEfforts: Object.freeze(["none"]),
  ollamaThinkByEffort: Object.freeze({ none: false }),
});

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function thinkProfile(map, preferred) {
  const reasoningEfforts = OLLAMA_REASONING_EFFORTS.filter((effort) => Object.hasOwn(map, effort));
  const reasoningEffort = [preferred, "none", ...reasoningEfforts].find((effort) =>
    Object.hasOwn(map, effort));
  if (reasoningEfforts.length !== Object.keys(map).length || reasoningEffort === undefined) return undefined;
  return {
    reasoningEffort,
    reasoningEfforts,
    ollamaThinkByEffort: Object.fromEntries(reasoningEfforts.map((effort) => [effort, map[effort]])),
  };
}

export function normalizeOllamaThinkProfile(input) {
  const map = input?.ollamaThinkByEffort;
  if (!isRecord(map) || typeof input.reasoningEffort !== "string" ||
    !Object.hasOwn(map, input.reasoningEffort)) return undefined;
  const entries = Object.entries(map);
  if (entries.some(([effort, value]) => {
    if (effort === "none") return value !== false;
    if (value === true) return effort !== "high" || entries.some(([, option]) => typeof option === "string");
    return !NAMED_EFFORTS.includes(effort) || value !== effort;
  })) return undefined;
  const profile = thinkProfile(map, input.reasoningEffort);
  if (input.reasoningEfforts !== undefined && (!profile || !Array.isArray(input.reasoningEfforts) ||
    input.reasoningEfforts.length !== profile.reasoningEfforts.length ||
    profile.reasoningEfforts.some((effort, index) => effort !== input.reasoningEfforts[index]))) return undefined;
  return profile;
}

/** Use only model-advertised native controls, never infer levels from a family name. */
export function measureOllamaThinkProfile(details) {
  if (!details.capabilities.includes("thinking")) return OLLAMA_PLAIN_THINKING;
  const { values, default: defaultValue } = details.thinking ?? {};
  if (!Array.isArray(values) || values.length === 0 || values.length > 16 ||
    values.some((value) => typeof value !== "boolean" &&
      (typeof value !== "string" || value.length === 0 || value.length > 80)) ||
    new Set(values).size !== values.length || !values.includes(defaultValue)) {
    return OLLAMA_PLAIN_THINKING;
  }
  const entries = NAMED_EFFORTS.filter((effort) => values.includes(effort)).map((effort) => [effort, effort]);
  if (entries.length === 0 && values.includes(true)) entries.push(["high", true]);
  if (values.includes(false)) entries.unshift(["none", false]);
  const preferred = entries.find(([, value]) => value === defaultValue)?.[0];
  return thinkProfile(Object.fromEntries(entries), preferred) ?? OLLAMA_PLAIN_THINKING;
}

/** Bind published options to the exact configured route without adding a Codex catalog field. */
export function ollamaThinkCatalogHash(profile, { slug, contextWindow, upstreamModel, baseUrl }) {
  const fingerprint = createHash("sha256").update(JSON.stringify([
    "model-bridge-ollama-thinking-v1", slug, contextWindow, upstreamModel, baseUrl,
    profile.reasoningEffort, Object.entries(profile.ollamaThinkByEffort),
  ])).digest("hex").slice(0, 16);
  return "model-bridge-p6-" + fingerprint;
}
