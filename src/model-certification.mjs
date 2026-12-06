import { supportsMlxTools } from "./mlx-capabilities.mjs";
import { supportsOllamaTools, supportsOllamaVision } from "./ollama-capabilities.mjs";

import { createHash, randomBytes } from "node:crypto";
import {
  chmod,
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";

export const MODEL_CERTIFICATION_CONTRACT_VERSION = 1;
export const EFFICIENT_FIDELITY_CERTIFICATION_GATE = "toolSearch";
export const OLLAMA_VISION_CERTIFICATION_GATE = "vision";

export const REQUIRED_CERTIFICATION_GATES = Object.freeze([
  "text",
  "stream",
  "function",
  "parameterless",
  "namespaceJson",
  "namespaceStream",
  "toolResult",
  "longContext",
]);

const STORE_KEYS = new Set([
  "contractVersion",
  "pendingDeactivations",
  "probeAuthorizations",
  "receipts",
  "visionReceipts",
]);
const RECEIPT_KEYS = new Set(["fingerprint", "passedAt", "gates"]);
const SUBJECT_KEYS = new Set([
  "providerId",
  "providerKind",
  "baseUrl",
  "publicModelId",
  "upstreamModelId",
  "contextWindow",
  "reasoning",
  "capabilities",
  "ollamaVision",
  "codexClientVersion",
]);
const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/u;

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requirePlainObject(value, label) {
  if (!isPlainObject(value)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return value;
}

function assertOnlyKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new Error(`${label} contains unsupported property ${key}`);
    }
  }
}

function requireSingleLine(value, label) {
  if (typeof value !== "string") {
    throw new Error(`${label} must be a non-empty single line`);
  }
  const normalized = value.trim();
  if (!normalized || /[\u0000-\u001f\u007f]/u.test(normalized)) {
    throw new Error(`${label} must be a non-empty single line`);
  }
  return normalized;
}

function normalizeBaseUrl(value) {
  const input = requireSingleLine(value, "baseUrl");
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error("baseUrl must be an absolute HTTP or HTTPS URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("baseUrl must use HTTP or HTTPS");
  }
  if (url.username || url.password || url.search || url.hash || !url.hostname) {
    throw new Error("baseUrl must not contain credentials, a query, or a fragment");
  }
  return url.toString().replace(/\/+$/u, "");
}

function canonicalJsonValue(value, label, ancestors = new Set()) {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`${label} contains a non-finite number`);
    }
    return value;
  }
  if (typeof value !== "object" || value === null) {
    throw new Error(`${label} must contain only JSON values`);
  }
  if (ancestors.has(value)) {
    throw new Error(`${label} must not contain circular references`);
  }

  const nextAncestors = new Set(ancestors);
  nextAncestors.add(value);
  if (Array.isArray(value)) {
    return value.map((item, index) =>
      canonicalJsonValue(item, `${label}[${index}]`, nextAncestors),
    );
  }
  requirePlainObject(value, label);
  const normalized = {};
  for (const key of Object.keys(value).sort()) {
    normalized[key] = canonicalJsonValue(
      value[key],
      `${label}.${key}`,
      nextAncestors,
    );
  }
  return normalized;
}

/**
 * Produce the complete, canonical input to a certification fingerprint. The
 * returned object is safe to hash, but is deliberately never written to the
 * receipt store: probe prompts, answers and credentials have no store field.
 */
export function createCertificationSubject(input) {
  requirePlainObject(input, "Certification subject");
  assertOnlyKeys(input, SUBJECT_KEYS, "Certification subject");
  const contextWindow = input.contextWindow;
  if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0) {
    throw new Error("contextWindow must be a positive integer");
  }
  requirePlainObject(input.reasoning, "reasoning");
  requirePlainObject(input.capabilities, "capabilities");
  if (input.ollamaVision !== undefined &&
    (input.providerKind !== "ollama-chat" || !supportsOllamaVision(input.ollamaVision))) {
    throw new Error("Certification subject has an invalid Ollama vision identity");
  }

  return {
    providerId: requireSingleLine(input.providerId, "providerId"),
    providerKind: requireSingleLine(input.providerKind, "providerKind"),
    baseUrl: normalizeBaseUrl(input.baseUrl),
    publicModelId: requireSingleLine(input.publicModelId, "publicModelId"),
    upstreamModelId: requireSingleLine(input.upstreamModelId, "upstreamModelId"),
    contextWindow,
    reasoning: canonicalJsonValue(input.reasoning, "reasoning"),
    capabilities: canonicalJsonValue(input.capabilities, "capabilities"),
    ...(input.ollamaVision === undefined ? {} : {
      ollamaVision: canonicalJsonValue(input.ollamaVision, "ollamaVision"),
    }),
    codexClientVersion: requireSingleLine(
      input.codexClientVersion,
      "codexClientVersion",
    ),
  };
}

/** A stable fingerprint changes whenever any routed model contract changes. */
export function computeCertificationFingerprint(input) {
  const { ollamaVision: _vision, ...subject } = createCertificationSubject(input);
  const hash = createHash("sha256")
    .update(`model-bridge-certification-v${MODEL_CERTIFICATION_CONTRACT_VERSION}\0`);
  // Keep recovery records readable when a provider's probe contract changes.
  if (subject.providerKind === "lmstudio-responses") {
    hash.update("lmstudio-certification-probes-v2\0");
  } else if (subject.providerKind === "ollama-chat") {
    hash.update("ollama-chat-certification-probes-v2\0");
  }
  hash.update(JSON.stringify(subject));
  return `sha256:${hash.digest("hex")}`;
}

export function computeOllamaVisionFingerprint(input) {
  const subject = createCertificationSubject(input);
  const digest = createHash("sha256")
    .update("model-bridge-ollama-vision-certification-v1\0")
    .update(JSON.stringify(subject))
    .digest("hex");
  return `sha256:${digest}`;
}

function normalizeGates(gates, label = "Certification gates") {
  requirePlainObject(gates, label);
  const supplied = Object.keys(gates).sort();
  const required = [...REQUIRED_CERTIFICATION_GATES].sort();
  const efficient = [...required, EFFICIENT_FIDELITY_CERTIFICATION_GATE].sort();
  const matches = (expected) =>
    supplied.length === expected.length &&
    supplied.every((key, index) => key === expected[index]);
  if (!matches(required) && !matches(efficient)) {
    throw new Error(
      `${label} must contain exactly the direct gates and optionally ${EFFICIENT_FIDELITY_CERTIFICATION_GATE}`,
    );
  }
  const normalized = {};
  const ordered = [
    ...REQUIRED_CERTIFICATION_GATES,
    ...(supplied.includes(EFFICIENT_FIDELITY_CERTIFICATION_GATE)
      ? [EFFICIENT_FIDELITY_CERTIFICATION_GATE]
      : []),
  ];
  for (const gate of ordered) {
    if (gates[gate] !== true) {
      throw new Error(`${label}.${gate} must be true`);
    }
    normalized[gate] = true;
  }
  return normalized;
}

function normalizeEfficientFidelityGates(gates) {
  requirePlainObject(gates, "Efficient Fidelity certification gates");
  const keys = Object.keys(gates);
  if (
    keys.length !== 1 ||
    keys[0] !== EFFICIENT_FIDELITY_CERTIFICATION_GATE ||
    gates[EFFICIENT_FIDELITY_CERTIFICATION_GATE] !== true
  ) {
    throw new Error(
      `Efficient Fidelity certification gates must contain exactly ${EFFICIENT_FIDELITY_CERTIFICATION_GATE}=true`,
    );
  }
  return { [EFFICIENT_FIDELITY_CERTIFICATION_GATE]: true };
}

function normalizePassedAt(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.valueOf())) {
    throw new Error("passedAt must be a valid date");
  }
  return date.toISOString();
}

function normalizeVisionGates(gates, label = "Ollama vision certification gates") {
  requirePlainObject(gates, label);
  const keys = Object.keys(gates);
  if (keys.length !== 1 || keys[0] !== OLLAMA_VISION_CERTIFICATION_GATE ||
    gates[OLLAMA_VISION_CERTIFICATION_GATE] !== true) {
    throw new Error(`${label} must contain exactly ${OLLAMA_VISION_CERTIFICATION_GATE}=true`);
  }
  return { [OLLAMA_VISION_CERTIFICATION_GATE]: true };
}

function normalizeReceipt(value, publicModelId, normalizeReceiptGates) {
  requirePlainObject(value, `Receipt ${publicModelId}`);
  assertOnlyKeys(value, RECEIPT_KEYS, `Receipt ${publicModelId}`);
  if (!FINGERPRINT_PATTERN.test(value.fingerprint ?? "")) {
    throw new Error(`Receipt ${publicModelId} has an invalid fingerprint`);
  }
  return {
    fingerprint: value.fingerprint,
    passedAt: normalizePassedAt(value.passedAt),
    gates: normalizeReceiptGates(value.gates, `Receipt ${publicModelId}.gates`),
  };
}

function normalizeReceiptMap(value, label, normalizeReceiptGates) {
  requirePlainObject(value, label);
  return Object.fromEntries(Object.keys(value).sort().map((publicModelId) => {
    requireSingleLine(publicModelId, "Receipt public model id");
    return [publicModelId, normalizeReceipt(value[publicModelId], publicModelId, normalizeReceiptGates)];
  }));
}

function normalizeModelIdList(value = [], {
  property,
  itemLabel,
}) {
  if (!Array.isArray(value)) {
    throw new Error(`Certification store ${property} must be an array`);
  }
  const normalized = value.map((publicModelId) =>
    requireSingleLine(publicModelId, itemLabel),
  );
  if (new Set(normalized).size !== normalized.length) {
    throw new Error(
      `Certification store ${property} must not contain duplicates`,
    );
  }
  return normalized.sort();
}

function emptyStore() {
  return { contractVersion: MODEL_CERTIFICATION_CONTRACT_VERSION, receipts: {} };
}

export function validateCertificationStore(value) {
  requirePlainObject(value, "Certification store");
  assertOnlyKeys(value, STORE_KEYS, "Certification store");
  if (value.contractVersion !== MODEL_CERTIFICATION_CONTRACT_VERSION) {
    throw new Error(
      `Certification store contractVersion must be ${MODEL_CERTIFICATION_CONTRACT_VERSION}`,
    );
  }
  const pendingDeactivations = normalizeModelIdList(
    value.pendingDeactivations,
    {
      property: "pendingDeactivations",
      itemLabel: "Pending certification public model id",
    },
  );
  const probeAuthorizations = normalizeModelIdList(
    value.probeAuthorizations,
    {
      property: "probeAuthorizations",
      itemLabel: "Authorized certification probe public model id",
    },
  );
  const pending = new Set(pendingDeactivations);
  if (probeAuthorizations.some((publicModelId) => !pending.has(publicModelId))) {
    throw new Error(
      "Certification store probeAuthorizations must be pending deactivations",
    );
  }
  const receipts = normalizeReceiptMap(value.receipts, "Certification store receipts", normalizeGates);
  const visionReceipts = normalizeReceiptMap(
    value.visionReceipts === undefined ? {} : value.visionReceipts,
    "Certification store vision receipts",
    normalizeVisionGates,
  );
  return {
    contractVersion: MODEL_CERTIFICATION_CONTRACT_VERSION,
    ...(pendingDeactivations.length > 0 ? { pendingDeactivations } : {}),
    ...(probeAuthorizations.length > 0 ? { probeAuthorizations } : {}),
    receipts,
    ...(Object.keys(visionReceipts).length > 0 ? { visionReceipts } : {}),
  };
}

function requireStorePath(storePath) {
  if (typeof storePath !== "string" || !storePath.trim()) {
    throw new Error("Certification store path must not be empty");
  }
  return path.resolve(storePath);
}

export async function readCertificationStore(storePath) {
  const destination = requireStorePath(storePath);
  let text;
  try {
    text = await readFile(destination, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return emptyStore();
    throw new Error(`Failed to read certification store ${destination}`, {
      cause: error,
    });
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Failed to parse certification store ${destination}`, {
      cause: error,
    });
  }
  return validateCertificationStore(parsed);
}

async function writeCertificationStoreAtomic(storePath, store) {
  const destination = requireStorePath(storePath);
  const normalized = validateCertificationStore(store);
  const directory = path.dirname(destination);
  const temporary = path.join(
    directory,
    `.${path.basename(destination)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
  );
  await mkdir(directory, { recursive: true, mode: 0o700 });

  let handle;
  try {
    handle = await open(temporary, "wx", 0o600);
    await handle.writeFile(`${JSON.stringify(normalized, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await chmod(temporary, 0o600);
    await rename(temporary, destination);

    try {
      const directoryHandle = await open(directory, "r");
      try {
        await directoryHandle.sync();
      } finally {
        await directoryHandle.close();
      }
    } catch {
      // The atomic rename already succeeded. Directory fsync is best effort.
    }
  } catch (error) {
    await handle?.close().catch(() => {});
    await unlink(temporary).catch(() => {});
    throw new Error(`Failed to atomically write certification store ${destination}`, {
      cause: error,
    });
  }

  const written = await stat(destination);
  if ((written.mode & 0o777) !== 0o600) {
    throw new Error(`Certification store permissions are not 0600: ${destination}`);
  }
  return normalized;
}

function evaluateStoredModelCertification(store, input) {
  const normalizedStore = validateCertificationStore(store);
  const subject = createCertificationSubject(input);
  const expectedFingerprint = computeCertificationFingerprint(subject);
  const storedReceipt = Object.hasOwn(normalizedStore.receipts, subject.publicModelId)
    ? normalizedStore.receipts[subject.publicModelId]
    : undefined;
  const reviewedOllama = subject.providerKind !== "ollama-chat" ||
    (supportsOllamaTools(subject.capabilities) &&
      storedReceipt?.gates[EFFICIENT_FIDELITY_CERTIFICATION_GATE] !== true);
  const reviewedMlx = subject.providerKind !== "mlx-chat-completions" || supportsMlxTools(subject.capabilities);
  const receipt = reviewedOllama && reviewedMlx ? storedReceipt : undefined;
  const result = !receipt
    ? {
      status: "missing",
      publicModelId: subject.publicModelId,
      expectedFingerprint,
    }
    : {
        status: receipt.fingerprint === expectedFingerprint ? "valid" : "stale",
        publicModelId: subject.publicModelId,
        expectedFingerprint,
        receipt,
      };
  return { normalizedStore, result };
}

export function evaluateModelCertification(store, input) {
  const { normalizedStore, result } = evaluateStoredModelCertification(
    store,
    input,
  );
  return normalizedStore.pendingDeactivations?.includes(result.publicModelId)
    ? { ...result, status: "pending" }
    : result;
}

export async function getModelCertificationStatus(storePath, input) {
  return evaluateModelCertification(await readCertificationStore(storePath), input);
}

export function evaluateEfficientFidelityCertification(store, input) {
  const subject = createCertificationSubject(input);
  const direct = evaluateModelCertification(store, subject);
  if (direct.status !== "valid") return direct;
  return {
    ...direct,
    status:
      (subject.providerKind === "lmstudio-responses" ||
        (subject.providerKind === "mlx-chat-completions" && supportsMlxTools(subject.capabilities))) &&
      direct.receipt.gates[EFFICIENT_FIDELITY_CERTIFICATION_GATE] === true
        ? "valid"
        : "missing",
  };
}

export function evaluateOllamaVisionCertification(store, input) {
  const normalizedStore = validateCertificationStore(store);
  const subject = createCertificationSubject(input);
  const { ollamaVision, providerKind, publicModelId } = subject;
  const expectedFingerprint = computeOllamaVisionFingerprint(subject);
  const receipts = normalizedStore.visionReceipts;
  const receipt = providerKind === "ollama-chat" && supportsOllamaVision(ollamaVision) &&
    receipts && Object.hasOwn(receipts, publicModelId) ? receipts[publicModelId] : undefined;
  if (normalizedStore.pendingDeactivations?.includes(publicModelId)) {
    return { status: "pending", publicModelId, expectedFingerprint };
  }
  if (!receipt) return { status: "missing", publicModelId, expectedFingerprint };
  return {
    status: receipt.fingerprint === expectedFingerprint ? "valid" : "stale",
    publicModelId,
    expectedFingerprint,
    receipt,
  };
}

/** Remove a previous pass before starting any new live certification probes. */
export async function invalidateModelCertification(storePath, input) {
  const subject = createCertificationSubject(input);
  const store = await readCertificationStore(storePath);
  if (!Object.hasOwn(store.receipts, subject.publicModelId) &&
    !Object.hasOwn(store.visionReceipts ?? {}, subject.publicModelId)) return false;
  delete store.receipts[subject.publicModelId];
  if (store.visionReceipts) delete store.visionReceipts[subject.publicModelId];
  await writeCertificationStoreAtomic(storePath, store);
  return true;
}

function normalizePublicModelIds(publicModelIds) {
  if (!Array.isArray(publicModelIds) || publicModelIds.length === 0) {
    throw new Error("Certification deactivation requires at least one model id");
  }
  const normalized = publicModelIds.map((publicModelId) =>
    requireSingleLine(publicModelId, "Certification deactivation model id"),
  );
  if (new Set(normalized).size !== normalized.length) {
    throw new Error("Certification deactivation model ids must not contain duplicates");
  }
  return normalized.sort();
}

/**
 * Persist a conservative publication barrier while keeping the last valid
 * receipts available for rollback. Evaluators suppress every staged model.
 */
export async function stageModelCertificationDeactivation(
  storePath,
  publicModelIds,
) {
  const normalizedIds = normalizePublicModelIds(publicModelIds);
  const store = await readCertificationStore(storePath);
  store.pendingDeactivations = [
    ...new Set([...(store.pendingDeactivations ?? []), ...normalizedIds]),
  ].sort();
  const staged = new Set(normalizedIds);
  const remainingAuthorizations = (store.probeAuthorizations ?? []).filter(
    (publicModelId) => !staged.has(publicModelId),
  );
  if (remainingAuthorizations.length > 0) {
    store.probeAuthorizations = remainingAuthorizations;
  } else {
    delete store.probeAuthorizations;
  }
  await writeCertificationStoreAtomic(storePath, store);
  return Object.freeze([...normalizedIds]);
}

/**
 * Remove the old receipts only after the staged text-only catalog is live.
 * The publication barrier remains in place throughout the live probes.
 */
export async function commitModelCertificationDeactivation(
  storePath,
  publicModelIds,
) {
  const normalizedIds = normalizePublicModelIds(publicModelIds);
  const store = await readCertificationStore(storePath);
  const pending = new Set(store.pendingDeactivations ?? []);
  if (normalizedIds.some((publicModelId) => !pending.has(publicModelId))) {
    throw new Error(
      "Certification deactivation was not staged for every requested model",
    );
  }
  for (const publicModelId of normalizedIds) {
    delete store.receipts[publicModelId];
    if (store.visionReceipts) delete store.visionReceipts[publicModelId];
  }
  store.probeAuthorizations = [
    ...new Set([...(store.probeAuthorizations ?? []), ...normalizedIds]),
  ].sort();
  await writeCertificationStoreAtomic(storePath, store);
  return Object.freeze([...normalizedIds]);
}

/** Clear only the requested publication barriers after success or safe abort. */
export async function clearModelCertificationDeactivation(
  storePath,
  publicModelIds,
  { discardReceipts = false } = {},
) {
  if (typeof discardReceipts !== "boolean") throw new TypeError("discardReceipts must be a boolean");
  const normalizedIds = normalizePublicModelIds(publicModelIds);
  const store = await readCertificationStore(storePath);
  const removed = new Set(normalizedIds);
  if (discardReceipts) {
    if (normalizedIds.some((modelId) => !store.pendingDeactivations?.includes(modelId))) {
      throw new Error("Certification deactivation was not staged for every requested model");
    }
    // A published text-only recovery must not resurrect a previous tool grant.
    for (const modelId of normalizedIds) {
      delete store.receipts[modelId];
      if (store.visionReceipts) delete store.visionReceipts[modelId];
    }
  }
  const remaining = (store.pendingDeactivations ?? []).filter(
    (publicModelId) => !removed.has(publicModelId),
  );
  const remainingAuthorizations = (store.probeAuthorizations ?? []).filter(
    (publicModelId) => !removed.has(publicModelId),
  );
  if (remaining.length > 0) store.pendingDeactivations = remaining;
  else delete store.pendingDeactivations;
  if (remainingAuthorizations.length > 0) {
    store.probeAuthorizations = remainingAuthorizations;
  } else {
    delete store.probeAuthorizations;
  }
  await writeCertificationStoreAtomic(storePath, store);
  return Object.freeze([...remaining]);
}

export async function assertNoPendingModelCertification(storePath) {
  const store = await readCertificationStore(storePath);
  if ((store.pendingDeactivations?.length ?? 0) > 0) {
    throw new Error(
      "Catalog synchronization is paused while model certification recovery is pending",
    );
  }
}

export async function listPendingModelCertificationIds(storePath) {
  const store = await readCertificationStore(storePath);
  return Object.freeze([...(store.pendingDeactivations ?? [])]);
}

/**
 * Fail closed at request time so a stale in-memory route cannot retain tool
 * authority after the persistent deactivation barrier has been staged.
 */
export async function assertModelCertificationRequestAllowed(
  storePath,
  publicModelId,
  {
    certificationRequest = false,
    requiresDirectReceipt = false,
    requiresEfficientFidelityReceipt = false,
    requiredDirectFingerprint,
    requiresVisionReceipt = false,
    requiredVisionFingerprint,
  } = {},
) {
  for (const [name, value] of Object.entries({
    certificationRequest,
    requiresDirectReceipt,
    requiresEfficientFidelityReceipt,
    requiresVisionReceipt,
  })) {
    if (typeof value !== "boolean") {
      throw new TypeError(`${name} must be a boolean`);
    }
  }
  if (requiresEfficientFidelityReceipt && !requiresDirectReceipt) {
    throw new TypeError(
      "requiresEfficientFidelityReceipt requires requiresDirectReceipt",
    );
  }
  if (requiredDirectFingerprint !== undefined &&
    (!requiresDirectReceipt || certificationRequest || typeof requiredDirectFingerprint !== "string" ||
      requiredDirectFingerprint.length !== 71 || !FINGERPRINT_PATTERN.test(requiredDirectFingerprint))) {
    throw new TypeError("requiredDirectFingerprint requires an ordinary Direct receipt check and an exact fingerprint");
  }
  if (requiresVisionReceipt
    ? certificationRequest || typeof requiredVisionFingerprint !== "string" ||
      requiredVisionFingerprint.length !== 71 || !FINGERPRINT_PATTERN.test(requiredVisionFingerprint)
    : requiredVisionFingerprint !== undefined) {
    throw new TypeError("Vision receipt checks require an ordinary request and an exact fingerprint");
  }
  const normalizedId = requireSingleLine(
    publicModelId,
    "Certification request public model id",
  );
  const store = await readCertificationStore(storePath);
  const pending = store.pendingDeactivations?.includes(normalizedId) === true;
  if (certificationRequest === true) {
    if (pending && store.probeAuthorizations?.includes(normalizedId)) return;
    throw new Error(
      "Certification probes are blocked outside an authorized conservative publication window",
    );
  }
  if (!pending) {
    const receipt = Object.hasOwn(store.receipts, normalizedId)
      ? store.receipts[normalizedId]
      : undefined;
    if (requiresDirectReceipt && (!receipt ||
      (requiredDirectFingerprint !== undefined && receipt.fingerprint !== requiredDirectFingerprint))) {
      throw new Error(
        "The selected model has no active direct certification receipt",
      );
    }
    if (
      requiresEfficientFidelityReceipt &&
      receipt?.gates[EFFICIENT_FIDELITY_CERTIFICATION_GATE] !== true
    ) {
      throw new Error(
        "The selected model has no active Efficient Fidelity certification receipt",
      );
    }
    if (requiresVisionReceipt) {
      const visionReceipt = Object.hasOwn(store.visionReceipts ?? {}, normalizedId)
        ? store.visionReceipts[normalizedId]
        : undefined;
      if (visionReceipt?.fingerprint !== requiredVisionFingerprint) {
        throw new Error("The selected model has no active Ollama vision certification receipt");
      }
    }
    return;
  }
  throw new Error(
    "The selected model is unavailable while certification recovery is pending",
  );
}

/** Publish a pass only after every required gate completed successfully. */
export async function recordPassedCertification(
  storePath,
  input,
  gates,
  { now = new Date() } = {},
) {
  const subject = createCertificationSubject(input);
  const receipt = createDirectReceipt(subject, gates, now);
  const store = await readCertificationStore(storePath);
  store.receipts[subject.publicModelId] = receipt;
  await writeCertificationStoreAtomic(storePath, store);
  return receipt;
}

function createDirectReceipt(subject, gates, now) {
  if (subject.providerKind === "ollama-chat" && !supportsOllamaTools(subject.capabilities)) {
    throw new Error("The local Ollama model has no reviewed tool protocol identity");
  }
  if (subject.providerKind === "mlx-chat-completions" && !supportsMlxTools(subject.capabilities)) {
    throw new Error("The local MLX model has no reviewed tool protocol identity");
  }
  const normalizedGates = normalizeGates(gates);
  if (normalizedGates[EFFICIENT_FIDELITY_CERTIFICATION_GATE] === true) {
    throw new Error(
      "Efficient Fidelity must be recorded only after a valid direct certification",
    );
  }
  return {
    fingerprint: computeCertificationFingerprint(subject),
    passedAt: normalizePassedAt(now),
    gates: normalizedGates,
  };
}

function createVisionReceipt(subject, gates, now) {
  if (subject.providerKind !== "ollama-chat" || !supportsOllamaVision(subject.ollamaVision)) {
    throw new Error("Ollama vision certification requires a reviewed local model identity");
  }
  return {
    fingerprint: computeOllamaVisionFingerprint(subject),
    passedAt: normalizePassedAt(now),
    gates: normalizeVisionGates(gates),
  };
}

export async function recordPassedOllamaVisionCertification(
  storePath,
  input,
  gates,
  { now = new Date() } = {},
) {
  const subject = createCertificationSubject(input);
  const receipt = createVisionReceipt(subject, gates, now);
  const store = await readCertificationStore(storePath);
  store.visionReceipts = { ...store.visionReceipts, [subject.publicModelId]: receipt };
  await writeCertificationStoreAtomic(storePath, store);
  return receipt;
}

export async function recordPassedOllamaCertification(
  storePath,
  input,
  { directGates, visionGates },
  { now = new Date() } = {},
) {
  const subject = createCertificationSubject(input);
  const directReceipt = createDirectReceipt(subject, directGates, now);
  const visionReceipt = createVisionReceipt(subject, visionGates, now);
  // A dual-capability pass publishes both outcomes in one atomic store write.
  const store = await readCertificationStore(storePath);
  store.receipts[subject.publicModelId] = directReceipt;
  store.visionReceipts = { ...store.visionReceipts, [subject.publicModelId]: visionReceipt };
  await writeCertificationStoreAtomic(storePath, store);
  return { directReceipt, visionReceipt };
}

/** Add the search grant without weakening or replacing a valid direct grant. */
export async function recordPassedEfficientFidelityCertification(
  storePath,
  input,
  gates,
  { now = new Date() } = {},
) {
  const subject = createCertificationSubject(input);
  const normalizedGates = normalizeEfficientFidelityGates(gates);
  if (subject.providerKind !== "lmstudio-responses" &&
    !(subject.providerKind === "mlx-chat-completions" && supportsMlxTools(subject.capabilities))) {
    throw new Error("Efficient Fidelity requires a reviewed provider tool protocol");
  }
  const store = await readCertificationStore(storePath);
  const { result: direct } = evaluateStoredModelCertification(store, subject);
  if (direct.status !== "valid") {
    throw new Error(
      "Efficient Fidelity requires a valid direct certification receipt",
    );
  }
  const receipt = {
    fingerprint: direct.receipt.fingerprint,
    passedAt: normalizePassedAt(now),
    gates: {
      ...direct.receipt.gates,
      ...normalizedGates,
    },
  };
  store.receipts[subject.publicModelId] = receipt;
  await writeCertificationStoreAtomic(storePath, store);
  return receipt;
}
