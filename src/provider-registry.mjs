import { normalizeMlxCapabilities, supportsMlxTools } from "./mlx-capabilities.mjs";

import { validateBridgeConfig } from "./bridge-config.mjs";
import { MODEL_DEFAULT_REASONING_DESCRIPTION, publishedOllamaThinkProfile } from "./catalog.mjs";
import { certificationSubjectForModel } from "./certification-runner.mjs";
import { computeCertificationFingerprint, computeOllamaVisionFingerprint } from "./model-certification.mjs";
import { ollamaPinnedModel, ollamaPinnedModelForVision } from "./ollama-capabilities.mjs";
import { normalizeOllamaThinkProfile, OLLAMA_PLAIN_THINKING } from "./ollama-thinking.mjs";

export const NATIVE_CODEX_BASE_URL =
  "https://chatgpt.com/backend-api/codex";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function freezeRoute(route) {
  if (route.model) Object.freeze(route.model);
  if (route.reasoningEfforts) Object.freeze(route.reasoningEfforts);
  if (route.reasoningEffortMap) Object.freeze(route.reasoningEffortMap);
  if (route.reasoningOmitEfforts) Object.freeze(route.reasoningOmitEfforts);
  if (route.ollamaThinkByEffort) Object.freeze(route.ollamaThinkByEffort);
  return Object.freeze(route);
}

function safeModelLabel(value) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/gu, "").slice(0, 200)
    : "<non-string>";
}

export class UnknownModelError extends Error {
  constructor(model) {
    super(`No route is configured for model ${safeModelLabel(model)}`);
    this.name = "UnknownModelError";
    this.code = "UNKNOWN_MODEL";
    this.statusCode = 400;
  }
}

function nativeRoutes(bundledCatalog) {
  if (!isPlainObject(bundledCatalog) || !Array.isArray(bundledCatalog.models)) {
    throw new Error("bundledCatalog must contain a models array");
  }

  const routes = [];
  const seen = new Set();
  for (const [index, sourceModel] of bundledCatalog.models.entries()) {
    if (
      !isPlainObject(sourceModel) ||
      typeof sourceModel.slug !== "string" ||
      !sourceModel.slug ||
      /[\u0000-\u001f\u007f]/u.test(sourceModel.slug)
    ) {
      throw new Error(`bundledCatalog.models[${index}] has no valid slug`);
    }
    if (seen.has(sourceModel.slug)) {
      throw new Error(`Duplicate native model slug: ${sourceModel.slug}`);
    }
    seen.add(sourceModel.slug);
    const model = cloneJson(sourceModel);
    routes.push(
      freezeRoute({
        kind: "native-openai",
        slug: sourceModel.slug,
        upstreamModel: sourceModel.slug,
        baseUrl: NATIVE_CODEX_BASE_URL,
        model,
      }),
    );
  }
  return routes;
}

function configuredExternalRoutes(config) {
  const routes = [];
  for (const provider of config.providers) {
    for (const configuredModel of provider.models) {
      const model = { ...configuredModel };
      const route = {
        kind: "external",
        slug: configuredModel.slug,
        upstreamModel: configuredModel.id,
        providerId: provider.id,
        providerKind: provider.kind,
        baseUrl: provider.baseUrl,
        allowPrivateNetwork: provider.allowPrivateNetwork,
        toolsEnabled: false,
        model,
      };
      if (provider.credentialEnv !== undefined) {
        route.credentialEnv = provider.credentialEnv;
      }
      if (provider.credentialKeychain === true) {
        route.credentialKeychain = true;
      }
      if (configuredModel.reasoningEffort !== undefined) {
        route.reasoningEffort = configuredModel.reasoningEffort;
      }
      if (configuredModel.reasoningEfforts !== undefined) {
        route.reasoningEfforts = [...configuredModel.reasoningEfforts];
      }
      if (configuredModel.reasoningEffortMap !== undefined) {
        route.reasoningEffortMap = { ...configuredModel.reasoningEffortMap };
      }
      if (provider.kind === "ollama-chat") route.ollamaThinkByEffort = OLLAMA_PLAIN_THINKING.ollamaThinkByEffort;
      routes.push(freezeRoute(route));
    }
  }
  return routes;
}

function isLoadedDiscoveryProvider(provider) {
  return provider.kind === "lmstudio-responses" &&
    provider.discovery?.mode === "loaded";
}

function catalogReasoning(model) {
  const reasoningLevels = Array.isArray(model?.supported_reasoning_levels)
    ? model.supported_reasoning_levels
    : [];
  const reasoningEfforts = reasoningLevels.length > 0
    ? reasoningLevels
        .map((level) => level?.effort)
        .filter((effort) => typeof effort === "string" && effort)
    : [];
  const bridgeGenerated = isCurrentBridgeCatalogModel(model);
  const reasoningOmitEfforts = bridgeGenerated
    ? reasoningLevels
        .filter(
          (level) =>
            level?.description === MODEL_DEFAULT_REASONING_DESCRIPTION &&
            typeof level?.effort === "string" &&
            level.effort,
        )
        .map((level) => level.effort)
    : [];
  const reasoningEffort =
    typeof model?.default_reasoning_level === "string" &&
    reasoningEfforts.includes(model.default_reasoning_level)
      ? model.default_reasoning_level
      : reasoningEfforts[0];
  return {
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(reasoningEfforts.length > 0 ? { reasoningEfforts } : {}),
    ...(reasoningOmitEfforts.length > 0 ? { reasoningOmitEfforts } : {}),
  };
}

function isCurrentBridgeCatalogModel(model) {
  return (
    typeof model?.comp_hash === "string" &&
    /^model-bridge-p6-[0-9a-f]{16}$/u.test(model.comp_hash)
  );
}

function fallbackLmStudioReasoningMap(reasoningEfforts) {
  if (!Array.isArray(reasoningEfforts)) return undefined;
  return Object.fromEntries(
    reasoningEfforts.map((effort) => [effort, effort]),
  );
}

function discoveredBySlug(discoveredModels) {
  const result = new Map();
  for (const [index, model] of (discoveredModels ?? []).entries()) {
    if (!isPlainObject(model) || typeof model.id !== "string" || !model.id) {
      throw new Error(`discoveredModels[${index}] has no valid public model id`);
    }
    if (result.has(model.id)) {
      throw new Error(`Duplicate discovered public model id: ${model.id}`);
    }
    result.set(model.id, model);
  }
  return result;
}

function mixedExternalRoutes(config, assignments, {
  discoveredModels, certifiedModelSlugs, visionModelSlugs, codexClientVersion,
}) {
  const discovered = discoveredBySlug(discoveredModels);
  const direct = new Set(certifiedModelSlugs);
  const vision = new Set(visionModelSlugs);
  return assignments.map(({ provider, configuredModel, catalogModel, upstreamModel }) => {
    const live = discovered.get(catalogModel.slug);
    const mlx = provider.kind === "mlx-chat-completions";
    const ollama = provider.kind === "ollama-chat";
    const fixedModelProfile = mlx || ollama;
    const mlxIdentityMatches = mlx && live?.upstreamId === upstreamModel &&
      live?.contextWindow === configuredModel?.contextWindow &&
      (configuredModel?.mlxProfileDigest === undefined ||
        live?.capabilities?.mlxProfileDigest === configuredModel.mlxProfileDigest);
    const publishedThink = ollama ? publishedOllamaThinkProfile(catalogModel, {
      slug: catalogModel.slug,
      contextWindow: configuredModel.contextWindow,
      upstreamModel,
      baseUrl: provider.baseUrl,
    }) : undefined;
    const mlxCapabilities = mlxIdentityMatches ? normalizeMlxCapabilities(live.capabilities) : {};
    const mlxTools = mlxIdentityMatches && supportsMlxTools(mlxCapabilities) &&
      isCurrentBridgeCatalogModel(catalogModel);
    const ollamaIdentityMatches = ollama && live?.providerId === provider.id &&
      live.upstreamId === upstreamModel && live.contextWindow === configuredModel.contextWindow;
    const ollamaWireModel = ollamaIdentityMatches ? ollamaPinnedModel(live.capabilities) : undefined;
    const liveThink = ollamaIdentityMatches ? normalizeOllamaThinkProfile(live) : undefined;
    const visionCandidate = ollamaIdentityMatches && live.providerKind === provider.kind &&
      live.providerBaseUrl === provider.baseUrl && liveThink
      ? ollamaPinnedModelForVision(live.ollamaVision) : undefined;
    const ollamaVisionWireModel = ollamaWireModel &&
      (visionCandidate !== ollamaWireModel || live.ollamaVision?.ollamaVersion !== live.capabilities.ollamaVersion)
      ? undefined : visionCandidate;
    const ollamaThink = ((ollamaWireModel || ollamaVisionWireModel) && liveThink) || publishedThink;
    const ollamaCertificationFingerprint = ollamaWireModel && codexClientVersion &&
      direct.has(catalogModel.slug) && isCurrentBridgeCatalogModel(catalogModel)
      ? computeCertificationFingerprint(certificationSubjectForModel({ config, model: live, codexClientVersion }))
      : undefined;
    const imageModalities = catalogModel.input_modalities;
    const publishedEfforts = catalogModel.supported_reasoning_levels;
    const visionPublished = ollamaVisionWireModel && isCurrentBridgeCatalogModel(catalogModel) &&
      Array.isArray(imageModalities) && imageModalities.length === 2 &&
      imageModalities[0] === "text" && imageModalities[1] === "image" &&
      catalogModel.context_window === configuredModel?.contextWindow &&
      catalogModel.max_context_window === configuredModel?.contextWindow &&
      catalogModel.default_reasoning_level === liveThink.reasoningEffort &&
      Array.isArray(publishedEfforts) && publishedEfforts.length === liveThink.reasoningEfforts.length &&
      liveThink.reasoningEfforts.every((effort, index) => publishedEfforts[index]?.effort === effort) &&
      JSON.stringify(publishedThink) === JSON.stringify(liveThink);
    const ollamaVisionCertificationFingerprint = visionPublished && codexClientVersion && vision.has(catalogModel.slug)
      ? computeOllamaVisionFingerprint(certificationSubjectForModel({ config, model: live, codexClientVersion }))
      : undefined;
    const catalogProfile = catalogReasoning(catalogModel);
    const model = configuredModel
      ? { ...configuredModel }
      : {
          id: upstreamModel,
          slug: catalogModel.slug,
          displayName: catalogModel.display_name ?? catalogModel.slug,
          type: "llm",
          contextWindow: catalogModel.context_window,
        };
    if (live && !fixedModelProfile) {
      model.displayName = live.displayName ?? model.displayName;
      model.type = live.type ?? model.type;
      model.contextWindow = live.contextWindow ?? model.contextWindow;
    }
    const reasoningEffort = fixedModelProfile ? ollamaThink?.reasoningEffort ?? "none" :
      live?.reasoningEffort ?? configuredModel?.reasoningEffort ?? catalogProfile.reasoningEffort;
    const reasoningEfforts = fixedModelProfile ? ollamaThink?.reasoningEfforts ?? ["none"] :
      live?.reasoningEfforts ?? configuredModel?.reasoningEfforts ?? catalogProfile.reasoningEfforts;
    const reasoningEffortMap = fixedModelProfile ? undefined :
      live?.reasoningEffortMap ??
      configuredModel?.reasoningEffortMap ??
      (provider.kind === "lmstudio-responses"
        ? fallbackLmStudioReasoningMap(reasoningEfforts)
        : undefined);
    const reasoningOmitEfforts =
      provider.kind === "lmstudio-responses"
        ? live?.reasoningOmitEfforts ??
          catalogProfile.reasoningOmitEfforts ??
          []
        : undefined;
    const route = {
      kind: "external",
      slug: catalogModel.slug,
      compactionModelHash: catalogModel.comp_hash,
      upstreamModel: fixedModelProfile ? upstreamModel : live?.upstreamId ?? upstreamModel,
      providerId: provider.id,
      providerKind: provider.kind,
      baseUrl: provider.baseUrl,
      allowPrivateNetwork: provider.allowPrivateNetwork,
      toolsEnabled:
        (!ollama || ollamaCertificationFingerprint !== undefined) &&
        (!mlx || mlxTools) && catalogModel.tool_mode === "direct" &&
        catalogModel.shell_type === "unified_exec",
      clientToolSearchEnabled:
        (provider.kind === "lmstudio-responses" || mlxTools) &&
        catalogModel.tool_mode === "direct" &&
        catalogModel.shell_type === "unified_exec" &&
        catalogModel.supports_search_tool === true &&
        isCurrentBridgeCatalogModel(catalogModel),
      ...(mlx ? { mlxCapabilities: Object.freeze({ ...mlxCapabilities }) } : {}),
      ...(ollamaThink ? { ollamaThinkByEffort: { ...ollamaThink.ollamaThinkByEffort } } : {}),
      ...(ollamaWireModel ? {
        ollamaWireModel,
        ollamaCapabilities: Object.freeze({ ...live.capabilities }),
        ...(ollamaCertificationFingerprint ? { ollamaCertificationFingerprint } : {}),
      } : {}),
      ...(ollamaVisionWireModel ? {
        ollamaVisionWireModel,
        ollamaVision: Object.freeze({ ...live.ollamaVision }),
        ...(ollamaVisionCertificationFingerprint ? { ollamaVisionCertificationFingerprint } : {}),
      } : {}),
      model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(reasoningEfforts?.length ? { reasoningEfforts: [...reasoningEfforts] } : {}),
      ...(reasoningEffortMap ? { reasoningEffortMap: { ...reasoningEffortMap } } : {}),
      ...(reasoningOmitEfforts
        ? { reasoningOmitEfforts: [...reasoningOmitEfforts] }
        : {}),
    };
    if (provider.credentialEnv !== undefined) {
      route.credentialEnv = provider.credentialEnv;
    }
    if (provider.credentialKeychain === true) {
      route.credentialKeychain = true;
    }
    return freezeRoute(route);
  });
}

function descriptor(route) {
  const item = {
    id: route.slug,
    object: "model",
    owned_by: route.kind === "native-openai" ? "openai" : route.providerId,
    kind: route.kind,
  };
  const displayName =
    route.kind === "native-openai"
      ? route.model.display_name
      : route.model.displayName;
  if (typeof displayName === "string" && displayName) {
    item.display_name = displayName;
  }
  return Object.freeze(item);
}

/**
 * Build an immutable exact-match routing table. Native model slugs always go
 * to the hard-coded ChatGPT Codex backend; the config can only add namespaced
 * external routes.
 */
export function splitMixedCatalog(mixedCatalog, config) {
  if (!isPlainObject(mixedCatalog) || !Array.isArray(mixedCatalog.models)) {
    throw new Error("mixedCatalog must contain a models array");
  }
  const configuredBySlug = new Map();
  for (const provider of config.providers) {
    for (const model of provider.models) {
      configuredBySlug.set(model.slug, { provider, configuredModel: model });
    }
  }
  const loadedProviders = config.providers.filter(isLoadedDiscoveryProvider);
  const seen = new Set();
  const nativeModels = [];
  const externalAssignments = [];
  for (const [index, model] of mixedCatalog.models.entries()) {
    if (!isPlainObject(model) || typeof model.slug !== "string" || !model.slug) {
      throw new Error(`mixedCatalog.models[${index}] has no valid slug`);
    }
    if (seen.has(model.slug)) {
      throw new Error(`Duplicate mixed catalog model slug: ${model.slug}`);
    }
    seen.add(model.slug);
    let assignment = configuredBySlug.get(model.slug);
    if (!assignment) {
      const provider = loadedProviders.find((candidate) =>
        model.slug.startsWith(`${candidate.id}/`) &&
        model.slug.length > candidate.id.length + 1,
      );
      if (provider) {
        assignment = {
          provider,
          configuredModel: undefined,
          upstreamModel: model.slug.slice(provider.id.length + 1),
        };
      }
    }
    if (assignment) {
      externalAssignments.push({
        ...assignment,
        catalogModel: model,
        upstreamModel: assignment.configuredModel?.id ?? assignment.upstreamModel,
      });
    } else {
      nativeModels.push(model);
    }
  }
  for (const provider of config.providers) {
    if (isLoadedDiscoveryProvider(provider)) continue;
    for (const model of provider.models) {
      if (!seen.has(model.slug)) {
        throw new Error(`mixedCatalog is missing configured external model ${model.slug}`);
      }
    }
  }
  const unclaimedNamespaced = nativeModels.find((model) => model.slug.includes("/"));
  if (unclaimedNamespaced) {
    throw new Error(
      `Refusing to classify unclaimed namespaced model as native: ${unclaimedNamespaced.slug}`,
    );
  }
  return { nativeCatalog: { models: nativeModels }, externalAssignments };
}

export function buildProviderRegistry({
  bundledCatalog,
  mixedCatalog,
  config,
  discoveredModels,
  certifiedModelSlugs = [],
  visionModelSlugs = [],
  codexClientVersion,
} = {}) {
  const normalizedConfig = validateBridgeConfig(config);
  if (bundledCatalog !== undefined && mixedCatalog !== undefined) {
    throw new Error("Supply either bundledCatalog or mixedCatalog, not both");
  }
  const split = mixedCatalog === undefined
    ? undefined
    : splitMixedCatalog(mixedCatalog, normalizedConfig);
  const nativeCatalog = split?.nativeCatalog ?? bundledCatalog;
  const natives = nativeRoutes(nativeCatalog);
  const externals = split
    ? mixedExternalRoutes(
        normalizedConfig,
        split.externalAssignments,
        { discoveredModels, certifiedModelSlugs, visionModelSlugs, codexClientVersion },
      )
    : configuredExternalRoutes(normalizedConfig);
  const routeMap = new Map();

  for (const route of [...natives, ...externals]) {
    if (routeMap.has(route.slug)) {
      throw new Error(`Model route collides with existing slug: ${route.slug}`);
    }
    routeMap.set(route.slug, route);
  }

  const nativeModels = Object.freeze(natives.map(descriptor));
  const externalModels = Object.freeze(externals.map(descriptor));
  const allModels = Object.freeze([...nativeModels, ...externalModels]);

  return Object.freeze({
    nativeModels,
    externalModels,
    resolve(model) {
      if (typeof model !== "string" || !routeMap.has(model)) {
        throw new UnknownModelError(model);
      }
      return routeMap.get(model);
    },
    listModels() {
      return allModels.map((model) => ({ ...model }));
    },
  });
}

/** Stable facade whose immutable registry snapshot can be replaced atomically. */
export function createReloadableProviderRegistry(initialRegistry) {
  if (
    !initialRegistry ||
    typeof initialRegistry.resolve !== "function" ||
    typeof initialRegistry.listModels !== "function"
  ) {
    throw new TypeError("An initial provider registry is required");
  }
  let current = initialRegistry;
  return Object.freeze({
    get nativeModels() {
      return current.nativeModels;
    },
    get externalModels() {
      return current.externalModels;
    },
    resolve(model) {
      return current.resolve(model);
    },
    listModels() {
      return current.listModels();
    },
    replace(nextRegistry) {
      if (
        !nextRegistry ||
        typeof nextRegistry.resolve !== "function" ||
        typeof nextRegistry.listModels !== "function"
      ) {
        throw new TypeError("A replacement provider registry is required");
      }
      current = nextRegistry;
    },
  });
}
