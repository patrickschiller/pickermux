import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { validateBridgeConfig } from "../src/bridge-config.mjs";
import { certificationSubjectForModel, resolveModelCapabilitySlugs } from "../src/certification-runner.mjs";
import { runCertificationTransaction } from "../src/cli.mjs";
import {
  EFFICIENT_FIDELITY_CERTIFICATION_GATE,
  REQUIRED_CERTIFICATION_GATES,
  clearModelCertificationDeactivation,
  commitModelCertificationDeactivation,
  evaluateOllamaVisionCertification,
  getModelCertificationStatus,
  readCertificationStore,
  recordPassedCertification,
  recordPassedEfficientFidelityCertification,
  stageModelCertificationDeactivation,
} from "../src/model-certification.mjs";

const CODEX_VERSION = "0.116.0";

function config() {
  return validateBridgeConfig({
    schemaVersion: 2,
    bridge: {},
    providers: [
      {
        id: "lmstudio",
        kind: "lmstudio-responses",
        baseUrl: "http://127.0.0.1:1234/v1",
        allowPrivateNetwork: true,
        discovery: { mode: "loaded", maxModels: 32 },
        models: [],
      },
    ],
  });
}

function discoveredModel({
  upstreamId = "publisher/model-a",
  contextWindow = 32_768,
} = {}) {
  return {
    id: "lmstudio/publisher/model",
    upstreamId,
    providerId: "lmstudio",
    displayName: "Publisher Model – LM Studio",
    type: "llm",
    contextWindow,
    source: "lmstudio-rest",
    capabilities: {},
    reasoningEffort: "low",
    reasoningEfforts: ["low"],
    reasoningEffortMap: { low: "low" },
    reasoningOmitEfforts: [],
  };
}

function allDirectGates() {
  return Object.fromEntries(
    REQUIRED_CERTIFICATION_GATES.map((gate) => [gate, true]),
  );
}

function conservativeCatalog(model) {
  return {
    models: [
      {
        slug: model.id,
        tool_mode: null,
        shell_type: "disabled",
        supports_search_tool: false,
      },
    ],
  };
}

async function fixture(t) {
  const directory = await mkdtemp(
    path.join(tmpdir(), "certification-transaction-"),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  return {
    config: config(),
    paths: {
      certificationPath: path.join(directory, "certifications.json"),
      catalogPath: path.join(directory, "models.json"),
    },
    codexPath: "/private/test/codex",
    runtime: {
      version: 1,
      instanceId: "test-certification-instance",
      capability: "a".repeat(32),
      configPath: path.join(directory, "config.json"),
    },
    credentialResolver: async () => undefined,
  };
}

function subject(inputConfig, model) {
  return certificationSubjectForModel({
    config: inputConfig,
    model,
    codexClientVersion: CODEX_VERSION,
  });
}

async function ollamaFixture(t) {
  const setup = await fixture(t);
  const model = {
    id: "ollama/tool-example:latest", upstreamId: "tool-example:latest", providerId: "ollama",
    providerKind: "ollama-chat", providerBaseUrl: "http://127.0.0.1:11434",
    contextWindow: 8_192, reasoningEffort: "none", reasoningEfforts: ["none"],
    ollamaThinkByEffort: { none: false },
    capabilities: {
      ollamaToolProtocol: "pickermux-ollama-chat-tools-v1",
      ollamaModelDigest: `sha256:${"a".repeat(64)}`,
      ollamaVersion: "0.40.18",
    },
  };
  setup.config = {
    ...setup.config,
    providers: [{
      id: model.providerId, kind: model.providerKind, baseUrl: model.providerBaseUrl,
      models: [{ id: model.upstreamId, slug: model.id, contextWindow: model.contextWindow }],
    }],
  };
  return { setup, model };
}

test("explicit Ollama certification publishes only the model-bound Direct receipt", async (t) => {
  const { setup, model } = await ollamaFixture(t);
  const modelSubject = subject(setup.config, model);
  const result = await runCertificationTransaction({ ...setup, targetModelIds: [model.id] }, {
    refreshImpl: async () => ({ externalModels: [model], certificationPendingGateVersion: 1 }),
    readCatalogImpl: async () => conservativeCatalog(model),
    discoverImpl: async () => ({ models: [model] }),
    clientVersionImpl: async () => CODEX_VERSION,
    runModelCertificationImpl: async ({ model: candidate }) => {
      assert.equal(candidate.providerKind, "ollama-chat");
      assert.equal((await getModelCertificationStatus(setup.paths.certificationPath, modelSubject)).status, "pending");
      return allDirectGates();
    },
    runEfficientFidelityCertificationImpl: () => assert.fail("Ollama has no Efficient Fidelity probe"),
  });
  assert.equal(result.certified.length, 1);
  assert.equal(result.certified[0].efficientFidelity, "not-applicable");
  const receipt = await getModelCertificationStatus(setup.paths.certificationPath, modelSubject);
  assert.equal(receipt.status, "valid");
  assert.deepEqual(receipt.receipt.gates, allDirectGates());
});

test("explicit certification publishes independent Ollama vision and Direct outcomes", async (t) => {
  for (const [name, runDirect, failDirect, failVision] of [
    ["vision-only model", false, false, false],
    ["dual-capability model", true, false, false],
    ["vision passes when tools fail", true, true, false],
    ["tools pass when vision fails", true, false, true],
    ["both probes fail closed", true, true, true],
  ]) {
    await t.test(name, async (t) => {
      const { setup, model } = await ollamaFixture(t);
      model.ollamaVision = {
        ollamaModelDigest: model.capabilities.ollamaModelDigest,
        ollamaVersion: model.capabilities.ollamaVersion,
      };
      if (!runDirect) model.capabilities = {};
      const modelSubject = subject(setup.config, model);
      const getStore = () => readCertificationStore(setup.paths.certificationPath);
      const transaction = runCertificationTransaction({ ...setup, targetModelIds: [model.id] }, {
        refreshImpl: async () => ({ externalModels: [model], certificationPendingGateVersion: 1 }),
        readCatalogImpl: async () => conservativeCatalog(model),
        discoverImpl: async () => ({ models: [model] }),
        clientVersionImpl: async () => CODEX_VERSION,
        runModelCertificationImpl: async () => {
          assert.ok(runDirect);
          if (failDirect) throw new Error("untrusted-tool-details");
          return allDirectGates();
        },
        runOllamaVisionCertificationImpl: async ({ model: candidate }) => {
          assert.equal(candidate.ollamaVision.ollamaModelDigest, model.ollamaVision.ollamaModelDigest);
          assert.equal(evaluateOllamaVisionCertification(await getStore(), modelSubject).status, "pending");
          if (failVision) throw new Error("Vision probe failed");
          return { vision: true };
        },
        runEfficientFidelityCertificationImpl: () => assert.fail("Ollama has no Efficient Fidelity probe"),
      });
      if (failDirect && failVision) {
        await assert.rejects(transaction, /Vision probe failed/u);
      } else {
        const { certified: [entry] } = await transaction;
        assert.equal(entry.vision, failVision ? "probe-failed" : "enabled");
        assert.equal(entry.direct, failDirect ? "probe-failed" : runDirect ? "enabled" : "not-applicable");
        assert.doesNotMatch(JSON.stringify(entry), /untrusted-tool-details/u);
      }
      const capabilities = await resolveModelCapabilitySlugs({
        config: setup.config,
        codexClientVersion: CODEX_VERSION,
        models: [model],
        storePath: setup.paths.certificationPath,
      });
      assert.deepEqual(capabilities.visionModelSlugs, failVision ? [] : [model.id]);
      assert.deepEqual(capabilities.certifiedModelSlugs, runDirect && !failDirect ? [model.id] : []);
    });
  }
});

test("certification keeps a stale vision catalog or changed vision identity from reaching probes", async (t) => {
  for (const staleCatalog of [false, true]) {
    await t.test(staleCatalog ? "stale catalog" : "changed identity", async (t) => {
      const { setup, model } = await ollamaFixture(t);
      model.ollamaVision = {
        ollamaModelDigest: model.capabilities.ollamaModelDigest,
        ollamaVersion: model.capabilities.ollamaVersion,
      };
      const catalog = conservativeCatalog(model);
      if (staleCatalog) catalog.models[0].input_modalities = ["text", "image"];
      const changed = { ...model, ollamaVision: { ...model.ollamaVision, ollamaVersion: "0.40.19" } };
      await assert.rejects(runCertificationTransaction({ ...setup, targetModelIds: [model.id] }, {
        refreshImpl: async () => ({ externalModels: [model], certificationPendingGateVersion: 1 }),
        readCatalogImpl: async () => catalog,
        discoverImpl: async () => ({ models: [changed] }),
        clientVersionImpl: async () => CODEX_VERSION,
        runModelCertificationImpl: () => assert.fail("unvalidated model must never send a tool probe"),
        runOllamaVisionCertificationImpl: () => assert.fail("unvalidated model must never send an image probe"),
      }), staleCatalog ? /was not published conservatively/u : /changed during certification/u);
    });
  }
});

test("failure to store both Ollama outcomes retains a conservative route", async (t) => {
  const { setup, model } = await ollamaFixture(t);
  model.ollamaVision = {
    ollamaModelDigest: model.capabilities.ollamaModelDigest,
    ollamaVersion: model.capabilities.ollamaVersion,
  };
  const modelSubject = subject(setup.config, model);
  const refreshStatuses = [];
  await assert.rejects(runCertificationTransaction({ ...setup, targetModelIds: [model.id] }, {
    async refreshImpl() {
      const store = await readCertificationStore(setup.paths.certificationPath);
      refreshStatuses.push(evaluateOllamaVisionCertification(store, modelSubject).status);
      return { externalModels: [model], certificationPendingGateVersion: 1 };
    },
    readCatalogImpl: async () => conservativeCatalog(model),
    discoverImpl: async () => ({ models: [model] }),
    clientVersionImpl: async () => CODEX_VERSION,
    runModelCertificationImpl: async () => allDirectGates(),
    runOllamaVisionCertificationImpl: async () => ({ vision: false }),
  }), /exactly vision=true/u);
  assert.deepEqual(refreshStatuses, ["missing", "pending", "pending"]);
  const store = await readCertificationStore(setup.paths.certificationPath);
  assert.equal(evaluateOllamaVisionCertification(store, modelSubject).status, "missing");
  assert.equal((await getModelCertificationStatus(setup.paths.certificationPath, modelSubject)).status, "missing");
});

test("pending Ollama recovery clears the old grant after the exact route is published as text only", async (t) => {
  const { setup, model } = await ollamaFixture(t);
  const original = subject(setup.config, model);
  const textOnly = { ...model, capabilities: {} };
  await recordPassedCertification(setup.paths.certificationPath, original, allDirectGates());
  await stageModelCertificationDeactivation(setup.paths.certificationPath, [model.id]);
  const result = await runCertificationTransaction({
    ...setup, targetModelIds: [], ollamaTextOnlyRecoveryModelIds: [model.id],
  }, {
    refreshImpl: async () => ({ externalModels: [textOnly], certificationPendingGateVersion: 1 }),
    readCatalogImpl: async () => {
      assert.equal((await getModelCertificationStatus(setup.paths.certificationPath, original)).status, "pending");
      return conservativeCatalog(textOnly);
    },
    runModelCertificationImpl: () => assert.fail("recovering an ineligible route must not probe"),
  });
  assert.deepEqual(result.certified, []);
  assert.deepEqual(result.recoveredPending, [model.id]);
  assert.equal((await getModelCertificationStatus(setup.paths.certificationPath, original)).status, "missing");
});

test("pending Ollama recovery requires a matching ineligible route and a conservative publication", async (t) => {
  for (const [name, override, expected] of [
    ["reviewed identity", (model) => model, /no longer matches a text-only configuration/u],
    ["different tag", (model) => ({ ...model, upstreamId: "different:latest", capabilities: {} }), /no longer matches/u],
    ["stale tool flags", (model) => ({ ...model, capabilities: {} }), /was not published conservatively/u],
  ]) {
    await t.test(name, async (t) => {
      const { setup, model } = await ollamaFixture(t);
      const original = subject(setup.config, model);
      await recordPassedCertification(setup.paths.certificationPath, original, allDirectGates());
      await stageModelCertificationDeactivation(setup.paths.certificationPath, [model.id]);
      const catalog = conservativeCatalog(model);
      if (name === "stale tool flags") catalog.models[0].tool_mode = "direct";
      await assert.rejects(runCertificationTransaction({
        ...setup, targetModelIds: [], ollamaTextOnlyRecoveryModelIds: [model.id],
      }, {
        refreshImpl: async () => ({ externalModels: [override(model)], certificationPendingGateVersion: 1 }),
        readCatalogImpl: async () => catalog,
        clearDeactivationImpl: () => assert.fail("unproven recovery must retain the pending barrier"),
      }), expected);
      assert.equal((await getModelCertificationStatus(setup.paths.certificationPath, original)).status, "pending");
    });
  }
});

test("deactivation refresh failure sends no probe and keeps the pending barrier", async (t) => {
  const setup = await fixture(t);
  const original = discoveredModel();
  await recordPassedCertification(
    setup.paths.certificationPath,
    subject(setup.config, original),
    allDirectGates(),
  );
  const events = [];
  let refreshCalls = 0;

  await assert.rejects(
    runCertificationTransaction(
      {
        ...setup,
        targetModelIds: [original.id],
      },
      {
        stageDeactivationImpl: async (...args) => {
          events.push("stage");
          return stageModelCertificationDeactivation(...args);
        },
        refreshImpl: async () => {
          refreshCalls += 1;
          if (refreshCalls === 1) {
            events.push("refresh-authority");
            return {
              externalModels: [original],
              certificationPendingGateVersion: 1,
            };
          }
          events.push("refresh-failed");
          assert.equal(
            (
              await getModelCertificationStatus(
                setup.paths.certificationPath,
                subject(setup.config, original),
              )
            ).status,
            "pending",
          );
          throw new Error("simulated restart failure");
        },
        clearDeactivationImpl: async (...args) => {
          events.push("clear");
          return clearModelCertificationDeactivation(...args);
        },
        commitDeactivationImpl: async () => {
          events.push("commit");
        },
        runModelCertificationImpl: async () => {
          events.push("probe");
        },
        recordPassedCertificationImpl: async () => {
          events.push("receipt");
        },
      },
    ),
    /certification remains blocked pending recovery; retry the same certify command/u,
  );

  assert.deepEqual(events, ["refresh-authority", "stage", "refresh-failed"]);
  const status = await getModelCertificationStatus(
    setup.paths.certificationPath,
    subject(setup.config, original),
  );
  assert.equal(status.status, "pending");
  assert.ok(status.receipt, "the last valid receipt remains available for retry");
});

test("an old service without the request gate is refreshed before pending is staged", async (t) => {
  const setup = await fixture(t);
  const original = discoveredModel();
  await recordPassedCertification(
    setup.paths.certificationPath,
    subject(setup.config, original),
    allDirectGates(),
  );
  const events = [];

  await assert.rejects(
    runCertificationTransaction(
      {
        ...setup,
        targetModelIds: [original.id],
      },
      {
        refreshImpl: async () => {
          events.push("authority-refresh-without-gate");
          return { externalModels: [original] };
        },
        stageDeactivationImpl: async () => {
          events.push("stage");
        },
        runModelCertificationImpl: async () => {
          events.push("probe");
        },
      },
    ),
    /authority refresh did not confirm the certification request gate/u,
  );

  assert.deepEqual(events, ["authority-refresh-without-gate"]);
  assert.equal(
    (
      await getModelCertificationStatus(
        setup.paths.certificationPath,
        subject(setup.config, original),
      )
    ).status,
    "valid",
  );
});

test("disappeared pending models recover only after conservative absence is confirmed", async (t) => {
  for (const committed of [false, true]) {
    await t.test(committed ? "receipt already removed" : "rollback receipt retained", async (t) => {
      const setup = await fixture(t);
      const disappeared = discoveredModel();
      await recordPassedCertification(
        setup.paths.certificationPath,
        subject(setup.config, disappeared),
        allDirectGates(),
      );
      await stageModelCertificationDeactivation(
        setup.paths.certificationPath,
        [disappeared.id],
      );
      if (committed) {
        await commitModelCertificationDeactivation(
          setup.paths.certificationPath,
          [disappeared.id],
        );
      }
      let probeCalls = 0;

      const result = await runCertificationTransaction(
        {
          ...setup,
          targetModelIds: [],
          recoveryModelIds: [disappeared.id],
        },
        {
          refreshImpl: async () => ({
            externalModels: [],
            certificationPendingGateVersion: 1,
          }),
          readCatalogImpl: async () => ({ models: [] }),
          runModelCertificationImpl: async () => {
            probeCalls += 1;
          },
        },
      );

      assert.deepEqual(result.recoveredPending, [disappeared.id]);
      assert.deepEqual(result.certified, []);
      assert.equal(probeCalls, 0);
      assert.equal(
        (
          await getModelCertificationStatus(
            setup.paths.certificationPath,
            subject(setup.config, disappeared),
          )
        ).status,
        committed ? "missing" : "valid",
      );
    });
  }
});

test("pending recovery refuses to clear a route still present in the catalog", async (t) => {
  const setup = await fixture(t);
  const pendingModel = discoveredModel();
  await stageModelCertificationDeactivation(
    setup.paths.certificationPath,
    [pendingModel.id],
  );
  let clearCalls = 0;

  await assert.rejects(
    runCertificationTransaction(
      {
        ...setup,
        targetModelIds: [],
        recoveryModelIds: [pendingModel.id],
      },
      {
        refreshImpl: async () => ({
          externalModels: [],
          certificationPendingGateVersion: 1,
        }),
        readCatalogImpl: async () => conservativeCatalog(pendingModel),
        clearDeactivationImpl: async () => {
          clearCalls += 1;
        },
      },
    ),
    /is available again; retry certification/u,
  );

  assert.equal(clearCalls, 0);
  assert.equal(
    (
      await getModelCertificationStatus(
        setup.paths.certificationPath,
        subject(setup.config, pendingModel),
      )
    ).status,
    "pending",
  );
});

test("a pending retry probes the rebound route with its configured provider kind", async (t) => {
  const setup = await fixture(t);
  const original = discoveredModel();
  const rebound = discoveredModel({
    upstreamId: "publisher/model-b",
    contextWindow: 65_536,
  });
  assert.equal(Object.hasOwn(rebound, "providerKind"), false);
  await recordPassedCertification(
    setup.paths.certificationPath,
    subject(setup.config, original),
    allDirectGates(),
  );
  await stageModelCertificationDeactivation(
    setup.paths.certificationPath,
    [original.id],
  );
  const events = [];
  let refreshCalls = 0;
  let pending = false;

  const result = await runCertificationTransaction(
    {
      ...setup,
      targetModelIds: [original.id],
    },
    {
      stageDeactivationImpl: async (...args) => {
        events.push("stage");
        const staged = await stageModelCertificationDeactivation(...args);
        pending = true;
        return staged;
      },
      refreshImpl: async () => {
        refreshCalls += 1;
        events.push(
          refreshCalls === 1
            ? "refresh-authority"
            : refreshCalls === 2
              ? "refresh-text-only"
              : "refresh-certified",
        );
        const certification = await getModelCertificationStatus(
          setup.paths.certificationPath,
          subject(setup.config, rebound),
        );
        assert.equal(
          certification.status,
          refreshCalls === 1
            ? "pending"
            : refreshCalls === 2
              ? "pending"
              : "valid",
        );
        return {
          externalModels: [rebound],
          certificationPendingGateVersion: 1,
        };
      },
      clientVersionImpl: async () => CODEX_VERSION,
      readCatalogImpl: async () => {
        events.push("catalog-text-only-confirmed");
        assert.equal(refreshCalls, 2);
        return conservativeCatalog(rebound);
      },
      discoverImpl: async () => ({ models: [rebound], providers: [] }),
      commitDeactivationImpl: async (...args) => {
        events.push("commit");
        return commitModelCertificationDeactivation(...args);
      },
      clearDeactivationImpl: async (...args) => {
        events.push("clear");
        const remaining = await clearModelCertificationDeactivation(...args);
        pending = false;
        return remaining;
      },
      runModelCertificationImpl: async ({ model }) => {
        events.push("direct-probe");
        assert.equal(pending, true);
        assert.equal(model.providerKind, "lmstudio-responses");
        assert.deepEqual(model, {
          ...rebound,
          providerKind: subject(setup.config, rebound).providerKind,
        });
        assert.equal(model.upstreamId, rebound.upstreamId);
        assert.equal(model.contextWindow, rebound.contextWindow);
        assert.equal(
          (
            await getModelCertificationStatus(
              setup.paths.certificationPath,
              subject(setup.config, rebound),
            )
          ).status,
          "pending",
        );
        return allDirectGates();
      },
      recordPassedCertificationImpl: async (storePath, receiptSubject, gates) => {
        events.push("direct-receipt");
        assert.equal(pending, true);
        assert.equal(receiptSubject.upstreamModelId, rebound.upstreamId);
        assert.equal(receiptSubject.contextWindow, rebound.contextWindow);
        const receipt = await recordPassedCertification(
          storePath,
          receiptSubject,
          gates,
        );
        assert.equal(
          (await getModelCertificationStatus(storePath, receiptSubject)).status,
          "pending",
        );
        return receipt;
      },
      runEfficientFidelityCertificationImpl: async ({ model }) => {
        events.push("efficient-probe");
        assert.equal(pending, true);
        assert.equal(model.upstreamId, rebound.upstreamId);
        return { [EFFICIENT_FIDELITY_CERTIFICATION_GATE]: true };
      },
      recordPassedEfficientFidelityCertificationImpl: async (
        storePath,
        receiptSubject,
        gates,
      ) => {
        events.push("efficient-receipt");
        assert.equal(pending, true);
        assert.equal(receiptSubject.upstreamModelId, rebound.upstreamId);
        return recordPassedEfficientFidelityCertification(
          storePath,
          receiptSubject,
          gates,
        );
      },
    },
  );

  assert.equal(refreshCalls, 3);
  assert.equal(Object.hasOwn(rebound, "providerKind"), false);
  assert.equal(result.certified[0].efficientFidelity, "enabled");
  assert.equal(
    events.indexOf("catalog-text-only-confirmed") < events.indexOf("direct-probe"),
    true,
  );
  assert.equal(events.indexOf("commit") < events.indexOf("direct-probe"), true);
  assert.equal(events.indexOf("efficient-receipt") < events.indexOf("clear"), true);
  assert.equal(events.indexOf("clear") < events.indexOf("refresh-certified"), true);
  assert.equal(
    (
      await getModelCertificationStatus(
        setup.paths.certificationPath,
        subject(setup.config, rebound),
      )
    ).status,
    "valid",
  );
  assert.equal(
    (
      await getModelCertificationStatus(
        setup.paths.certificationPath,
        subject(setup.config, original),
      )
    ).status,
    "stale",
  );
});

test("an additive probe failure reports a safe Direct fallback", async (t) => {
  const setup = await fixture(t);
  const model = discoveredModel();
  let refreshCalls = 0;
  let efficientReceiptCalls = 0;
  const progress = [];
  const onProgress = (event) => progress.push(event);

  const result = await runCertificationTransaction(
    {
      ...setup,
      targetModelIds: [model.id],
      sourceRoot: "/managed/version",
      onProgress,
    },
    {
      listPendingImpl: async () => [],
      refreshImpl: async ({ sourceRoot }) => {
        assert.equal(sourceRoot, "/managed/version");
        refreshCalls += 1;
        return {
          externalModels: [model],
          certificationPendingGateVersion: 1,
        };
      },
      stageDeactivationImpl: async () => {},
      commitDeactivationImpl: async () => {},
      clearDeactivationImpl: async () => {},
      clientVersionImpl: async () => CODEX_VERSION,
      readCatalogImpl: async () => conservativeCatalog(model),
      discoverImpl: async () => ({ models: [model], providers: [] }),
      runModelCertificationImpl: async (input) => {
        assert.equal(input.onProgress, onProgress);
        return allDirectGates();
      },
      recordPassedCertificationImpl: async () => ({
        passedAt: "2026-09-03T00:00:00.000Z",
      }),
      runEfficientFidelityCertificationImpl: async (input) => {
        assert.equal(input.onProgress, onProgress);
        throw new Error("private-provider-payload-must-not-surface");
      },
      recordPassedEfficientFidelityCertificationImpl: async () => {
        efficientReceiptCalls += 1;
      },
    },
  );

  assert.equal(refreshCalls, 3);
  assert.deepEqual(progress, [
    { phase: "prepare" },
    { phase: "model", index: 1, total: 1, probeCount: 9 },
    { phase: "model-passed", mode: "direct" },
    { phase: "publishing" },
  ]);
  assert.equal(efficientReceiptCalls, 0);
  assert.deepEqual(result.certified, [{
    model: model.id,
    status: "valid",
    passedAt: "2026-09-03T00:00:00.000Z",
    efficientFidelity: "direct-fallback",
    efficientFidelityFailure: "additive-probe-failed",
  }]);
  assert.doesNotMatch(
    JSON.stringify(result),
    /private-provider-payload-must-not-surface/u,
  );
});

test("Direct-only recertification preserves every base gate and removes prior Efficient authority", async (t) => {
  for (const basePasses of [true, false]) {
    await t.test(basePasses ? "complete base pass" : "base failure", async (subtest) => {
      const setup = await fixture(subtest);
      const model = discoveredModel();
      const receiptSubject = subject(setup.config, model);
      await recordPassedCertification(setup.paths.certificationPath, receiptSubject, allDirectGates());
      await recordPassedEfficientFidelityCertification(setup.paths.certificationPath,
        receiptSubject, { [EFFICIENT_FIDELITY_CERTIFICATION_GATE]: true });
      let baseCalls = 0;
      let efficientCalls = 0;
      let directReceipts = 0;
      const progress = [];
      const transaction = runCertificationTransaction({
        ...setup,
        targetModelIds: [model.id],
        directOnly: true,
        onProgress: (event) => progress.push(event),
      }, {
        refreshImpl: async () => ({
          externalModels: [model], certificationPendingGateVersion: 1,
        }),
        clientVersionImpl: async () => CODEX_VERSION,
        readCatalogImpl: async () => conservativeCatalog(model),
        discoverImpl: async () => ({ models: [model], providers: [] }),
        runModelCertificationImpl: async () => {
          baseCalls += 1;
          const pending = await getModelCertificationStatus(setup.paths.certificationPath, receiptSubject);
          assert.equal(pending.status, "pending");
          assert.equal(pending.receipt, undefined);
          if (!basePasses) throw new Error("base protocol probe failed");
          return allDirectGates();
        },
        recordPassedCertificationImpl: async (...args) => {
          directReceipts += 1;
          return recordPassedCertification(...args);
        },
        runEfficientFidelityCertificationImpl: async () => { efficientCalls += 1; },
        recordPassedEfficientFidelityCertificationImpl: async () => { efficientCalls += 1; },
      });
      if (basePasses) {
        const result = await transaction;
        assert.equal(result.certified[0].efficientFidelity, "not-applicable");
        assert.equal(Object.hasOwn(result.certified[0], "efficientFidelityFailure"), false);
      } else {
        await assert.rejects(transaction, /base protocol probe failed/u);
      }
      const status = await getModelCertificationStatus(setup.paths.certificationPath, receiptSubject);
      assert.equal(status.status, basePasses ? "valid" : "missing");
      if (basePasses) assert.deepEqual(status.receipt.gates, allDirectGates());
      else assert.equal(status.receipt, undefined);
      assert.equal(baseCalls, 1);
      assert.equal(directReceipts, basePasses ? 1 : 0);
      assert.equal(efficientCalls, 0);
      assert.deepEqual(progress.find((event) => event.phase === "model"),
        { phase: "model", index: 1, total: 1, probeCount: 7 });
    });
  }
});

test("Direct-only transaction rejects ambiguous modes before refresh", async () => {
  let refreshCalls = 0;
  for (const directOnly of ["true", 1, null]) {
    await assert.rejects(runCertificationTransaction({ directOnly }, {
      refreshImpl: async () => { refreshCalls += 1; },
    }), /directOnly must be a boolean/u);
  }
  assert.equal(refreshCalls, 0);
});

test("route drift after a probe publishes no receipt and recovers text-only", async (t) => {
  const setup = await fixture(t);
  const original = discoveredModel();
  const rebound = discoveredModel({
    upstreamId: "publisher/model-b",
    contextWindow: 65_536,
  });
  const drifted = discoveredModel({
    upstreamId: "publisher/model-c",
    contextWindow: 131_072,
  });
  await recordPassedCertification(
    setup.paths.certificationPath,
    subject(setup.config, original),
    allDirectGates(),
  );
  let discoveredRoute = rebound;
  let refreshCalls = 0;
  let receiptCalls = 0;
  const recoveryEvents = [];

  await assert.rejects(
    runCertificationTransaction(
      {
        ...setup,
        targetModelIds: [original.id],
      },
      {
        refreshImpl: async () => {
          refreshCalls += 1;
          if (refreshCalls === 3) {
            recoveryEvents.push("recovery-refresh");
            assert.equal(
              (
                await getModelCertificationStatus(
                  setup.paths.certificationPath,
                  subject(setup.config, drifted),
                )
              ).status,
              "pending",
            );
          }
          return {
            externalModels: [refreshCalls < 3 ? rebound : drifted],
            certificationPendingGateVersion: 1,
          };
        },
        clientVersionImpl: async () => CODEX_VERSION,
        readCatalogImpl: async () => conservativeCatalog(rebound),
        discoverImpl: async () => ({
          models: [discoveredRoute],
          providers: [],
        }),
        runModelCertificationImpl: async ({ model }) => {
          assert.equal(model.upstreamId, rebound.upstreamId);
          assert.equal(
            (
              await getModelCertificationStatus(
                setup.paths.certificationPath,
                subject(setup.config, rebound),
              )
            ).status,
            "pending",
          );
          discoveredRoute = drifted;
          return allDirectGates();
        },
        recordPassedCertificationImpl: async () => {
          receiptCalls += 1;
        },
        clearDeactivationImpl: async (...args) => {
          recoveryEvents.push("clear");
          return clearModelCertificationDeactivation(...args);
        },
      },
    ),
    /changed during certification; no receipt was published/u,
  );

  assert.equal(refreshCalls, 3, "failure performs a conservative recovery refresh");
  assert.deepEqual(recoveryEvents, ["recovery-refresh", "clear"]);
  assert.equal(receiptCalls, 0);
  assert.equal(
    (
      await getModelCertificationStatus(
        setup.paths.certificationPath,
        subject(setup.config, drifted),
      )
    ).status,
    "missing",
  );
});
