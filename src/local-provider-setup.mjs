import { createHash } from "node:crypto";
import path from "node:path";

import {
  guidedLocalProviderKind,
  LOCAL_PROVIDER_PROFILE_MAX_MODELS,
  loadBridgeConfig,
  validateBridgeConfig,
} from "./bridge-config.mjs";
import { readCompanionServiceConfigSnapshot } from "./companion-config.mjs";
import { previewConfigIntegration } from "./config-manager.mjs";
import { BUNDLED_LMSTUDIO_CONFIG_FILE } from "./native-only-setup.mjs";

export const LOCAL_PROVIDER_SETUP_CAPABILITY = "local-provider-setup-v1";
export const RETAINED_LOCAL_PROVIDER_STATUS = "deactivated-alias-missing";
export const LOCAL_PROVIDER_KINDS = Object.freeze(["lmstudio", "ollama"]);
export const LOCAL_PROVIDER_CONFIGURATIONS = Object.freeze(["native-only", ...LOCAL_PROVIDER_KINDS, "custom"]);
const DEFAULT_LM_STUDIO_PORT = 1_234;
const PREVIEW_TOKEN = /^[a-f0-9]{64}$/u;

function conflict() {
  const error = new Error("Local provider configuration cannot be changed safely.");
  error.code = "CONFIGURATION_CONFLICT";
  return error;
}

function exactProperties(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function validPort(port) {
  return Number.isSafeInteger(port) && port >= 1 && port <= 65_535;
}

function baseUrl(kind, port) {
  return "http://127.0.0.1:" + port + (kind === "lmstudio" ? "/v1" : "");
}

function ollamaProvider(port, models, previous) {
  const existing = new Map((previous?.models ?? []).map((model) => [model.id, model]));
  return {
    id: "ollama",
    kind: "ollama-chat",
    baseUrl: baseUrl("ollama", port),
    allowPrivateNetwork: true,
    // Preserve the previous policy where it can still hold the chosen list.
    discovery: previous?.discovery.maxModels >= models.length ? previous.discovery : undefined,
    models: models.map(({ id, contextWindow }) => ({
      id,
      slug: existing.get(id)?.slug ?? "ollama/" + id,
      displayName: existing.get(id)?.displayName ?? id + " – Ollama",
      type: "llm",
      contextWindow,
    })),
  };
}

/** Validate user input through the same provider schema used for installed routing. */
export function projectLocalProviderSelection(value) {
  if (!validPort(value?.port)) return undefined;
  if (value.kind === "lmstudio" && exactProperties(value, ["kind", "port"])) {
    return { kind: "lmstudio", port: value.port };
  }
  if (value.kind !== "ollama" || !exactProperties(value, ["kind", "port", "models"]) ||
    !Array.isArray(value.models) || value.models.length < 1 ||
    value.models.length > LOCAL_PROVIDER_PROFILE_MAX_MODELS ||
    !value.models.every((model) => exactProperties(model, ["id", "contextWindow"]))) return undefined;
  try {
    const provider = validateBridgeConfig({
      schemaVersion: 2,
      bridge: {},
      providers: [ollamaProvider(value.port, value.models)],
    }).providers[0];
    if (guidedLocalProviderKind(provider) !== "ollama") return undefined;
    return {
      kind: "ollama",
      port: value.port,
      models: provider.models.map(({ id, contextWindow }) => ({ id, contextWindow })),
    };
  } catch {
    return undefined;
  }
}

export function localProviderConfigurationKind(config) {
  const providers = config?.providers;
  if (!Array.isArray(providers)) return "unknown";
  if (providers.length === 0) return "native-only";
  if (providers.length !== 1) return "custom";
  return guidedLocalProviderKind(providers[0]) ?? "custom";
}

function storedProfiles(config) {
  const profiles = { ...config?.localProviderProfiles };
  const active = localProviderConfigurationKind(config);
  if (LOCAL_PROVIDER_KINDS.includes(active)) profiles[active] = config.providers[0];
  return profiles;
}

function summary(provider) {
  const kind = guidedLocalProviderKind(provider);
  if (!kind) throw conflict();
  const port = Number(new URL(provider.baseUrl).port || 80);
  const models = provider.models.map(({ id, contextWindow }) => ({ id, contextWindow }));
  return kind === "ollama" ? { kind, port, models } : { kind, port };
}

export async function readLocalProviderSettings({ paths, fresh, readSnapshotImpl = readCompanionServiceConfigSnapshot }) {
  const snapshot = await readSnapshotImpl({ paths, allowMissing: fresh });
  if (fresh !== (snapshot === null)) throw conflict();
  return {
    status: "ready",
    localProviderKind: fresh ? "native-only" : localProviderConfigurationKind(snapshot.config),
    localProviderProfiles: Object.fromEntries(Object.entries(storedProfiles(snapshot?.config))
      .map(([kind, provider]) => [kind, summary(provider)])),
  };
}

function token({ sourceRoot, installedBytes, targetConfig, integrationToken, providerUpgrade, reactivating }) {
  return createHash("sha256").update(JSON.stringify([
    LOCAL_PROVIDER_SETUP_CAPABILITY,
    sourceRoot,
    installedBytes === null ? null : createHash("sha256").update(installedBytes).digest("hex"),
    targetConfig,
    integrationToken,
    providerUpgrade ? [
      providerUpgrade.sourceVersion,
      providerUpgrade.sourceSha256,
      createHash("sha256").update(providerUpgrade.installedReceipt).digest("hex"),
    ] : null,
    ...(reactivating ? ["reactivate-retained-local-provider"] : []),
  ])).digest("hex");
}

export async function assertLocalProviderIntegration({
  paths, fresh, reactivating = false, integrationToken, integrationPreviewImpl = previewConfigIntegration,
}) {
  const integration = await integrationPreviewImpl({
    configPath: paths.configPath, statePath: paths.statePath, backupDirectory: paths.backupDirectory,
    ...(reactivating ? { allowMissingHistoricalAlias: true } : {}),
  });
  if (integration?.status !== (fresh || reactivating ? "none" : "pickermux") ||
    integration.canApply !== true || !PREVIEW_TOKEN.test(integration.previewToken ?? "") ||
    (reactivating && (!integration.requiresConfirmation ||
      !integration.changes?.includes("reactivate-integration") ||
      !integration.changes?.includes("review-paused-config-changes"))) ||
    (integrationToken !== undefined && integration.previewToken !== integrationToken)) throw conflict();
  return integration.previewToken;
}

/** Bind the service snapshot (or verified absence), Codex state, and requested fixed provider. */
export async function previewLocalProviderSetup({
  paths, sourceRoot, fresh, reactivating = false, selection, providerUpgrade,
  readSnapshotImpl = readCompanionServiceConfigSnapshot,
  loadBundledImpl = loadBridgeConfig,
  integrationPreviewImpl = previewConfigIntegration,
}) {
  const target = projectLocalProviderSelection(selection);
  if (!target || typeof fresh !== "boolean" || typeof reactivating !== "boolean" ||
    (reactivating && (fresh || providerUpgrade !== undefined)) || typeof sourceRoot !== "string" ||
    !path.isAbsolute(sourceRoot) || path.resolve(sourceRoot) !== sourceRoot ||
    sourceRoot === path.parse(sourceRoot).root) throw conflict();
  const [snapshot, bundled, integrationToken] = await Promise.all([
    readSnapshotImpl({ paths, allowMissing: fresh }),
    loadBundledImpl(path.join(sourceRoot, BUNDLED_LMSTUDIO_CONFIG_FILE)),
    assertLocalProviderIntegration({ paths, fresh, reactivating, integrationPreviewImpl }),
  ]);
  const installedKind = localProviderConfigurationKind(snapshot?.config);
  if (fresh !== (snapshot === null) ||
    (!fresh && (!Buffer.isBuffer(snapshot.bytes) || !["native-only", ...LOCAL_PROVIDER_KINDS].includes(installedKind)))) {
    throw conflict();
  }
  const defaults = bundled.providers?.[0];
  if (bundled.providers?.length !== 1 || guidedLocalProviderKind(defaults) !== "lmstudio" ||
    defaults.baseUrl !== baseUrl("lmstudio", DEFAULT_LM_STUDIO_PORT)) throw conflict();
  const profiles = storedProfiles(snapshot?.config);
  const provider = target.kind === "lmstudio"
    ? { ...(profiles.lmstudio ?? defaults), baseUrl: baseUrl("lmstudio", target.port) }
    : ollamaProvider(target.port, target.models, profiles.ollama);
  const initialConfig = snapshot?.config ?? bundled;
  if (target.port === initialConfig.bridge.port) throw conflict();
  const targetConfig = validateBridgeConfig({
    schemaVersion: initialConfig.schemaVersion,
    bridge: initialConfig.bridge,
    providers: [provider],
    localProviderProfiles: { ...profiles, [target.kind]: provider },
  });
  const installedBytes = snapshot ? Buffer.from(snapshot.bytes) : null;
  return {
    status: "ready",
    canApply: true,
    requiresConfirmation: true,
    localProviderKind: target.kind,
    previewToken: token({ sourceRoot, installedBytes, targetConfig, integrationToken, providerUpgrade, reactivating }),
    integrationToken,
    installedBytes,
    targetConfig,
  };
}
