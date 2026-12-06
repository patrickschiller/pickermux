import { validateBridgeConfig } from "./bridge-config.mjs";
import { discoverBridgeModels } from "./bridge-discovery.mjs";
import { resolveModelCapabilitySlugs } from "./certification-runner.mjs";
import { supportsOllamaTools, supportsOllamaVision } from "./ollama-capabilities.mjs";
import { buildProviderRegistry } from "./provider-registry.mjs";

/** Bind local startup routes to live identity before accepting probe or tool traffic. */
export async function buildBridgeStartupRegistry({
  config,
  mixedCatalog,
  certificationPath,
  codexClientVersion,
  credentialResolver,
}, {
  discoverImpl = discoverBridgeModels,
  resolveCapabilitiesImpl = resolveModelCapabilitySlugs,
} = {}) {
  const normalized = validateBridgeConfig(config);
  const mlxProviders = normalized.providers.filter((provider) =>
    provider.kind === "mlx-chat-completions",
  );
  const ollamaProviders = normalized.providers.filter((provider) => provider.kind === "ollama-chat");
  if (mlxProviders.length === 0 && ollamaProviders.length === 0) {
    return buildProviderRegistry({ config: normalized, mixedCatalog });
  }

  const mlxDiscovery = mlxProviders.length > 0
    ? await discoverImpl({ config: { ...normalized, providers: mlxProviders }, credentialResolver })
    : { models: [] };
  const expected = new Map(mlxProviders.flatMap((provider) =>
    provider.models.map((model) => [model.slug, { provider, model }]),
  ));
  if (!Array.isArray(mlxDiscovery?.models) || mlxDiscovery.models.length !== expected.size) {
    throw new Error("The local MLX startup discovery is incomplete");
  }
  const seen = new Set();
  for (const live of mlxDiscovery.models) {
    const entry = expected.get(live?.id);
    if (!entry || seen.has(live.id) || live.providerId !== entry.provider.id ||
        live.upstreamId !== entry.model.id || live.contextWindow !== entry.model.contextWindow ||
        (entry.model.mlxProfileDigest !== undefined &&
          live.capabilities?.mlxProfileDigest !== entry.model.mlxProfileDigest)) {
      throw new Error("The local MLX startup identity does not match its configuration");
    }
    seen.add(live.id);
  }
  const ollamaModels = (await Promise.all(ollamaProviders.map(async (provider) => {
    // Ollama may be started after PickerMux. Its published text route is
    // recoverable offline, and a later refresh can restore certification.
    try {
      const discovery = await discoverImpl({ config: { ...normalized, providers: [provider] }, credentialResolver });
      const configured = new Map(provider.models.map((model) => [model.slug, model]));
      return discovery.models.filter((live) => {
        const model = configured.get(live?.id);
        return model && live.providerId === provider.id && live.upstreamId === model.id &&
          live.contextWindow === model.contextWindow &&
          (supportsOllamaTools(live.capabilities) ||
            (live.providerKind === provider.kind && live.providerBaseUrl === provider.baseUrl &&
              supportsOllamaVision(live.ollamaVision)));
      });
    } catch {
      return [];
    }
  }))).flat();
  const localSlugs = new Set([...expected.keys(), ...ollamaProviders.flatMap((provider) =>
    provider.models.map((model) => model.slug))]);
  let discoveredModels = [...mlxDiscovery.models, ...ollamaModels];
  let grants = { certifiedModelSlugs: [], efficientFidelityModelSlugs: [] };
  if (discoveredModels.length > 0) {
    try {
      grants = await resolveCapabilitiesImpl({
        storePath: certificationPath,
        config: { ...normalized, providers: [...mlxProviders, ...ollamaProviders] },
        models: discoveredModels,
        codexClientVersion,
      });
    } catch (error) {
      if (mlxProviders.length > 0) throw error;
      // Preserve native startup when Ollama certification state is unreadable.
      discoveredModels = [];
    }
  }
  const direct = new Set(grants.certifiedModelSlugs);
  const efficient = new Set(grants.efficientFidelityModelSlugs);
  // Catalog flags cannot preserve authority after the live runtime or receipt
  // changes. Its conservative flags still admit separately authorized probes.
  const catalog = {
    ...mixedCatalog,
    models: mixedCatalog.models.map((model) => {
      if (!localSlugs.has(model.slug)) return model;
      if (!direct.has(model.slug)) {
        return { ...model, tool_mode: null, shell_type: "disabled", supports_search_tool: false };
      }
      return efficient.has(model.slug) ? model : { ...model, supports_search_tool: false };
    }),
  };
  return buildProviderRegistry({
    config: normalized,
    mixedCatalog: catalog,
    discoveredModels,
    certifiedModelSlugs: grants.certifiedModelSlugs,
    visionModelSlugs: grants.visionModelSlugs,
    codexClientVersion,
  });
}
