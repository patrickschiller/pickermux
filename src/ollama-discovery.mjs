import {
  DiscoveryError,
  DiscoveryHttpError,
  classifyDiscoveryFailure,
} from "./discovery.mjs";
import {
  OLLAMA_TOOL_PROTOCOL, normalizeOllamaModelDigest, ollamaPinnedModelForVision, supportsOllamaPinnedVersion,
} from "./ollama-capabilities.mjs";
import { measureOllamaThinkProfile } from "./ollama-thinking.mjs";

const MAX_DISCOVERY_BYTES = 4 * 1024 * 1024;
// 0.18.1 fixed tagged :local lookups in /api/show.
const MIN_OLLAMA_MINOR_VERSION = 18;
const MIN_OLLAMA_PATCH_VERSION = 1;

function invalidDiscovery(message) {
  return new DiscoveryError("PROVIDER_RESPONSE_INVALID", message);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function supportsLocalModelSource(value) {
  if (typeof value !== "string") return false;
  const version = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(value);
  if (!version || version[0] !== value) return false;
  const [major, minor, patch] = version.slice(1).map(Number);
  return [major, minor, patch].every(Number.isSafeInteger) &&
    (major > 0 || minor > MIN_OLLAMA_MINOR_VERSION ||
      (minor === MIN_OLLAMA_MINOR_VERSION && patch >= MIN_OLLAMA_PATCH_VERSION));
}

async function fetchDiscoveryJson({ baseUrl, path, body, fetchImpl, signal }) {
  const response = await fetchImpl(baseUrl + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      accept: "application/json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new DiscoveryHttpError("Ollama model discovery returned HTTP " + response.status, response.status);
  }

  if (!response.body) throw invalidDiscovery("Ollama model discovery returned no body");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_DISCOVERY_BYTES) {
      throw invalidDiscovery("Ollama model discovery exceeded its response size limit");
    }
    chunks.push(chunk);
  }
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return JSON.parse(decoder.decode(Buffer.concat(chunks, bytes)));
  } catch {
    throw invalidDiscovery("Ollama model discovery returned invalid JSON");
  }
}

function isLocal(value) {
  return (value.remote_host === undefined || value.remote_host === "") &&
    (value.remote_model === undefined || value.remote_model === "");
}

function listedModelIsLocal(entry, id) {
  return isObject(entry) &&
    entry.model === id && (entry.name === undefined || entry.name === id) &&
    isLocal(entry);
}

function validateModelDetails(details, model) {
  if (!isObject(details) || !isLocal(details) ||
    !Array.isArray(details.capabilities) ||
    !details.capabilities.every((capability) => typeof capability === "string") ||
    !details.capabilities.includes("completion")) {
    throw invalidDiscovery("The allowlisted Ollama model must support local text completion");
  }
  const modelInfo = details.model_info;
  const architecture = modelInfo?.["general.architecture"];
  const contextWindow = isObject(modelInfo) &&
    typeof architecture === "string" &&
    /^[a-z0-9_][a-z0-9_-]{0,79}$/u.test(architecture)
    ? modelInfo[architecture + ".context_length"]
    : undefined;
  if (!Number.isSafeInteger(contextWindow) || contextWindow < model.contextWindow) {
    throw invalidDiscovery("The Ollama model metadata does not support the configured contextWindow");
  }
}

/** Check the server version that resolved the pinned manifest during certification. */
export async function verifyOllamaModelServer({ baseUrl, capabilities, fetchImpl = fetch, timeoutMs = 2_500 }) {
  const reply = await fetchDiscoveryJson({
    baseUrl, path: "/api/version", fetchImpl, signal: AbortSignal.timeout(Math.min(timeoutMs, 2_500)),
  });
  return isObject(reply) && reply.version === capabilities.ollamaVersion;
}

export async function discoverOllamaModels({ provider, fetchImpl, timeoutMs }) {
  const signal = AbortSignal.timeout(timeoutMs);
  const fetchJson = (path, body) =>
    fetchDiscoveryJson({ baseUrl: provider.baseUrl, path, body, fetchImpl, signal });

  try {
    const version = await fetchJson("/api/version");
    if (!isObject(version) || !supportsLocalModelSource(version.version)) {
      throw invalidDiscovery("Local Ollama model discovery requires Ollama 0.18.1 or newer");
    }
    const tags = await fetchJson("/api/tags");
    if (!isObject(tags) || !Array.isArray(tags.models)) {
      throw invalidDiscovery("Ollama model discovery returned an unexpected model list");
    }

    const models = [];
    for (const model of provider.models) {
      const matches = tags.models.filter((entry) => entry?.model === model.id || entry?.name === model.id);
      if (matches.length !== 1 || !listedModelIsLocal(matches[0], model.id)) {
        throw invalidDiscovery("Each allowlisted Ollama model must match exactly one installed local model");
      }
      // Ollama's source suffix blocks remote aliases at lookup. Never retry
      // without it, even when the unqualified tag appears in the inventory.
      const details = await fetchJson("/api/show", { model: model.id + ":local" });
      validateModelDetails(details, model);
      let capabilities = {};
      let ollamaVision;
      let thinking = measureOllamaThinkProfile(details);
      const digest = normalizeOllamaModelDigest(matches[0].digest);
      const reportsTools = details.capabilities.includes("tools");
      const reportsVision = details.capabilities.includes("vision");
      if (digest && supportsOllamaPinnedVersion(version.version) && (reportsTools || reportsVision)) {
        const identity = { ollamaModelDigest: digest, ollamaVersion: version.version };
        try {
          const pinned = await fetchJson("/api/show", { model: ollamaPinnedModelForVision(identity) });
          validateModelDetails(pinned, model);
          const pinnedTools = reportsTools && pinned.capabilities.includes("tools");
          const pinnedVision = reportsVision && pinned.capabilities.includes("vision");
          if (pinnedTools) {
            capabilities = { ollamaToolProtocol: OLLAMA_TOOL_PROTOCOL, ...identity };
          }
          if (pinnedVision) ollamaVision = identity;
          if (pinnedTools || pinnedVision) {
            thinking = measureOllamaThinkProfile(pinned);
          }
        } catch {
          // Older or incompatible digest lookups leave the normal text route usable.
        }
      }
      models.push({
        id: model.slug,
        upstreamId: model.id,
        providerId: provider.id,
        providerKind: provider.kind,
        providerBaseUrl: provider.baseUrl,
        displayName: model.displayName,
        type: "llm",
        contextWindow: model.contextWindow,
        source: "ollama-chat",
        capabilities,
        ...(ollamaVision ? { ollamaVision } : {}),
        ...thinking,
      });
    }
    return models;
  } catch (error) {
    if (signal.aborted) {
      throw new DiscoveryError("PROVIDER_TIMEOUT", "Ollama model discovery timed out");
    }
    if (error instanceof DiscoveryError) throw error;
    throw new DiscoveryError(classifyDiscoveryFailure(error), "Ollama model discovery failed");
  }
}
