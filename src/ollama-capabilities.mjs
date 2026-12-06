export const OLLAMA_TOOL_PROTOCOL = "pickermux-ollama-chat-tools-v1";

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;
const digestPattern = /^sha256:[0-9a-f]{64}$/u;

export function supportsOllamaPinnedVersion(value) {
  const match = typeof value === "string" && versionPattern.exec(value);
  if (!match || match[0] !== value) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  return [major, minor, patch].every(Number.isSafeInteger) &&
    (major > 0 || minor > 40 || (minor === 40 && patch >= 18));
}

export function normalizeOllamaModelDigest(value) {
  if (typeof value !== "string") return undefined;
  const digest = value.length === 64 ? `sha256:${value}` : value;
  return digest.length === 71 && digestPattern.test(digest) ? digest : undefined;
}

function hasPinnedOllamaIdentity(value) {
  return supportsOllamaPinnedVersion(value.ollamaVersion) &&
    typeof value.ollamaModelDigest === "string" &&
    normalizeOllamaModelDigest(value.ollamaModelDigest) === value.ollamaModelDigest;
}

export function supportsOllamaTools(value) {
  return value?.ollamaToolProtocol === OLLAMA_TOOL_PROTOCOL &&
    Object.keys(value).length === 3 && hasPinnedOllamaIdentity(value);
}

export function ollamaPinnedModel(capabilities) {
  return supportsOllamaTools(capabilities) ? `${capabilities.ollamaModelDigest}:local` : undefined;
}

export function supportsOllamaVision(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === 2 && Object.hasOwn(value, "ollamaModelDigest") &&
    Object.hasOwn(value, "ollamaVersion") && hasPinnedOllamaIdentity(value);
}

export function ollamaPinnedModelForVision(vision) {
  return supportsOllamaVision(vision) ? `${vision.ollamaModelDigest}:local` : undefined;
}
