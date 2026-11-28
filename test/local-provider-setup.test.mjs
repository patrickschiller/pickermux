import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { loadBridgeConfig, validateBridgeConfig } from "../src/bridge-config.mjs";
import { runPickerMuxCompanion, setupPickerMux } from "../src/cli.mjs";
import { deactivateManagedConfiguration, getConfigStatus, installConfig } from "../src/config-manager.mjs";
import {
  distributionDigest,
  setupManagedDistribution,
  validateDistributionInstallation,
  verifyPinnedBundledProviderSource,
} from "../src/distribution-installer.mjs";
import { resolveDistributionPaths } from "../src/paths.mjs";
import {
  assertLocalProviderIntegration,
  localProviderConfigurationKind,
  previewLocalProviderSetup,
  readLocalProviderSettings,
} from "../src/local-provider-setup.mjs";

const sourceRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const setupFile = path.join(sourceRoot, "lmstudio-picker.config.json");
const ollama = { kind: "ollama", port: 21434, models: [{ id: "publisher/gemma3:4b", contextWindow: 8192 }] };
const lmStudio = { kind: "lmstudio", port: 2234 };
const consent = { configureLocalProvider: true };

async function fixture(t, { installed = false } = {}) {
  const codexHome = await mkdtemp(path.join(tmpdir(), "pickermux-companion-local-provider-"));
  t.after(() => rm(codexHome, { recursive: true, force: true }));
  const installDirectory = path.join(codexHome, "model-bridge");
  const paths = {
    codexHome, installDirectory,
    configPath: path.join(codexHome, "config.toml"),
    serviceConfigPath: path.join(installDirectory, "service-config.json"),
    statePath: path.join(installDirectory, "state.json"),
    backupDirectory: path.join(installDirectory, "backups"),
  };
  const bundled = await loadBridgeConfig(setupFile);
  const change = { token: "a".repeat(64), integrationStatus: installed ? "pickermux" : "none" };
  const integrationPreviewImpl = async () => ({
    status: change.integrationStatus, canApply: true, previewToken: change.token,
  });
  const save = async (config) => {
    await mkdir(installDirectory, { recursive: true, mode: 0o700 });
    await writeFile(paths.serviceConfigPath, JSON.stringify(config) + "\n", { mode: 0o600 });
  };
  if (installed) await save({ ...bundled, providers: [] });
  const preview = ({ selection, fresh = !installed, ...overrides }) => previewLocalProviderSetup({
    paths, sourceRoot, fresh, selection, integrationPreviewImpl, ...overrides,
  });
  return { paths, bundled, save, change, preview, integrationPreviewImpl };
}

test("first-time local setup preserves bundled bridge values and binds verified service absence", async (t) => {
  const { bundled, preview, paths, save, change } = await fixture(t);
  assert.deepEqual(await readLocalProviderSettings({ paths, fresh: true }), {
    status: "ready", localProviderKind: "native-only", localProviderProfiles: {},
  });
  const planned = await preview({ selection: ollama });
  assert.equal(planned.status, "ready");
  assert.equal(planned.installedBytes, null);
  assert.deepEqual(planned.targetConfig.bridge, bundled.bridge);
  assert.equal(planned.targetConfig.providers[0].baseUrl, "http://127.0.0.1:21434");
  assert.deepEqual(planned.targetConfig.localProviderProfiles.ollama, planned.targetConfig.providers[0]);
  assert.equal(planned.targetConfig.providers[0].models[0].slug, "ollama/publisher/gemma3:4b");
  assert.equal(configKind(planned.targetConfig), "ollama");
  assert.notEqual((await preview({ selection: lmStudio })).previewToken, planned.previewToken);
  await assert.rejects(preview({ selection: { ...ollama, port: bundled.bridge.port } }), {
    code: "CONFIGURATION_CONFLICT",
  });
  change.token = "b".repeat(64);
  assert.notEqual((await preview({ selection: ollama })).previewToken, planned.previewToken);

  await save(planned.targetConfig);
  await assert.rejects(preview({ selection: ollama }), { code: "CONFIGURATION_CONFLICT" });
  await assert.rejects(readLocalProviderSettings({ paths, fresh: true }), { code: "CONFIGURATION_CONFLICT" });
});

function configKind(config) {
  return localProviderConfigurationKind(validateBridgeConfig(config));
}

test("switching local providers preserves both configured profiles and unrelated bridge settings", async (t) => {
  const { bundled, preview, paths, save } = await fixture(t, { installed: true });
  const configured = {
    ...bundled,
    bridge: { ...bundled.bridge, port: 53410, webSearchModel: "gpt-5.4-mini" },
    providers: [{
      id: "ollama", kind: "ollama-chat", baseUrl: "http://127.0.0.1:21434", allowPrivateNetwork: true,
      models: [{
        id: ollama.models[0].id, slug: "ollama/custom-alias", displayName: "Preferred label",
        type: "llm", contextWindow: 8192,
      }],
    }],
  };
  await save(configured);
  const original = await readFile(paths.serviceConfigPath);
  const toLmStudio = await preview({ selection: lmStudio });
  assert.deepEqual(toLmStudio.installedBytes, original);
  assert.deepEqual(toLmStudio.targetConfig.bridge, configured.bridge);
  assert.equal(toLmStudio.targetConfig.providers.length, 1);
  assert.equal(toLmStudio.targetConfig.providers[0].baseUrl, "http://127.0.0.1:2234/v1");
  assert.equal(toLmStudio.targetConfig.localProviderProfiles.ollama.models[0].displayName, "Preferred label");
  await save(toLmStudio.targetConfig);
  assert.deepEqual(await readLocalProviderSettings({ paths, fresh: false }), {
    status: "ready", localProviderKind: "lmstudio", localProviderProfiles: { ollama, lmstudio: lmStudio },
  });

  const toOllama = await preview({ selection: ollama });
  assert.equal(toOllama.targetConfig.providers.length, 1);
  assert.deepEqual(toOllama.targetConfig.providers[0], validateBridgeConfig(configured).providers[0]);
  assert.equal(toOllama.targetConfig.localProviderProfiles.lmstudio.baseUrl, "http://127.0.0.1:2234/v1");

  await writeFile(paths.serviceConfigPath, JSON.stringify(toLmStudio.targetConfig, null, 2) + "\n", { mode: 0o600 });
  const sameValuesChangedBytes = await preview({ selection: ollama });
  assert.notEqual(sameValuesChangedBytes.previewToken, toOllama.previewToken);
});

test("custom, credentialed, remote, and foreign integration settings fail closed", async (t) => {
  const { bundled, preview, paths, save, change } = await fixture(t, { installed: true });
  const custom = { id: "vendor", kind: "openai-responses", baseUrl: "https://models.example/v1",
    allowPrivateNetwork: false, credentialEnv: "VENDOR_TOKEN",
    models: [{ id: "example", slug: "vendor/example", displayName: "Example" }] };
  const bundledLmStudio = bundled.providers[0];
  for (const providers of [
    [custom],
    [bundledLmStudio, custom],
    [{ ...bundledLmStudio, baseUrl: "http://192.168.1.5:1234/v1" }],
    [{ ...bundledLmStudio, credentialKeychain: true }],
    [{ ...bundledLmStudio, id: "custom-lmstudio", models: [] }],
  ]) {
    await save({ ...bundled, providers });
    const before = await readFile(paths.serviceConfigPath);
    await assert.rejects(preview({ selection: ollama }), { code: "CONFIGURATION_CONFLICT" });
    assert.deepEqual(await readFile(paths.serviceConfigPath), before);
  }
  await save({ ...bundled, providers: [] });
  change.integrationStatus = "ollama";
  await assert.rejects(preview({ selection: ollama }), { code: "CONFIGURATION_CONFLICT" });
  for (const localProviderProfiles of [
    { secret: {} }, { lmstudio: { ...bundledLmStudio, credentialEnv: "VENDOR_TOKEN" } },
    { ollama: bundledLmStudio }, { lmstudio: { ...bundledLmStudio, baseUrl: "https://remote.example/v1" } },
  ]) assert.throws(() => validateBridgeConfig({ ...bundled, localProviderProfiles }));
});

test("companion routes fresh choices through setup and aborts stale consent before mutation", async (t) => {
  const fixtureData = await fixture(t);
  const { paths, preview, change, integrationPreviewImpl } = fixtureData;
  const first = await preview({ selection: ollama });
  let setupCalls = 0;
  const baseOptions = {
    paths, sourceRoot,
    statusImpl: async () => ({
      actions: ["local-provider-preview", "local-provider-apply"],
      installation: { status: "not-installed" }, desktop: { status: "stopped" },
    }),
    validateDistributionImpl: async () => assert.fail("bootstrap has no installed distribution"),
    withLockImpl: async () => assert.fail("setup owns the lifecycle lock"),
    localProviderPreviewImpl: preview,
    localProviderIntegrationImpl: (options) => assertLocalProviderIntegration({ ...options, integrationPreviewImpl }),
    assertNoPendingFullRefreshImpl: async () => {},
    setupImpl: async (options) => {
      setupCalls += 1;
      assert.equal(options.expectedServiceConfig, null);
      assert.equal(options.setupConfig.providers[0].kind, "ollama-chat");
      await options.configurationPreflightImpl();
      await options.configurationActivationPreflightImpl();
      return { version: "0.42.0", certification: { status: "complete" } };
    },
    output: { write: () => {} },
    progressOutput: { write: () => {} },
  };
  const run = (action, payload) => runPickerMuxCompanion(["run"], {
    ...baseOptions,
    input: Readable.from([JSON.stringify({ schemaVersion: 1, action, ...payload })]),
  });
  const reviewed = await run("local-provider-preview", { localProvider: ollama });
  assert.equal(reviewed.data.previewToken, first.previewToken);
  assert.doesNotMatch(JSON.stringify(reviewed), /gemma3|21434|targetConfig|integrationToken/u);
  const wrongProvider = await run("local-provider-apply", {
    localProvider: lmStudio, confirmation: consent, previewToken: first.previewToken,
  });
  assert.equal(wrongProvider.code, "CONFIGURATION_CONFLICT");
  const applied = await run("local-provider-apply", {
    localProvider: ollama, confirmation: consent, previewToken: first.previewToken,
  });
  assert.equal(applied.data.localProviderKind, "ollama");
  assert.equal(applied.data.updated, true);
  assert.equal(applied.data.restartRequired, true);
  change.token = "b".repeat(64);
  const stale = await run("local-provider-apply", {
    localProvider: ollama, confirmation: consent, previewToken: first.previewToken,
  });
  assert.equal(stale.code, "CONFIGURATION_CONFLICT");
  assert.equal(setupCalls, 1);
});

test("reviewed retained setup goes directly from a paused LM Studio config to Ollama", async (t) => {
  const { paths, bundled, save } = await fixture(t);
  const options = {
    ...paths,
    model: bundled.bridge.defaultModel,
    modelProvider: "model_bridge",
    modelReasoningEffort: bundled.bridge.reasoningEffort,
    modelCatalogJson: path.join(paths.installDirectory, "models.json"),
    provider: { id: "model_bridge", name: "PickerMux", baseUrl: "http://127.0.0.1:4210/v1" },
  };
  await writeFile(paths.configPath, 'sandbox_mode = "workspace-write"\n');
  await installConfig(options);
  await deactivateManagedConfiguration(paths);
  const originalState = JSON.parse(await readFile(paths.statePath));
  const editedNative = 'sandbox_mode = "workspace-write"\napproval_policy = "on-request"\n';
  await writeFile(paths.configPath, editedNative);
  await save(bundled);
  const retainedService = await readFile(paths.serviceConfigPath);
  assert.equal((await getConfigStatus(paths)).status, "suspension-conflict");
  assert.equal((await getConfigStatus({ ...paths, allowMissingHistoricalAlias: true })).status, "deactivated-changed");
  let transactions = 0;
  let activated = 0;
  const run = (action, payload = {}) => runPickerMuxCompanion(["run"], {
    paths, sourceRoot, codexPath: "/fixture/Codex",
    statusImpl: async () => ({
      actions: ["local-provider-settings", "local-provider-preview", "local-provider-apply"],
      installation: { status: "not-installed" }, managedConfig: { status: "deactivated-alias-missing" },
      desktop: { status: "stopped" },
    }),
    validateDistributionImpl: async () => assert.fail("there is no active distribution receipt"),
    assertNoPendingFullRefreshImpl: async () => {},
    setupImpl: async (setup) => {
      assert.equal(setup.recoverRetainedProvider, true);
      assert.deepEqual(setup.expectedServiceConfig, retainedService);
      return setupPickerMux({
        ...setup,
        desktopRunningImpl: async () => false,
        accountCacheImpl: async () => {},
        discoverImpl: async ({ config }) => {
          assert.equal(config.providers[0].kind, "ollama-chat");
          return { models: [{ id: "ollama/publisher/gemma3:4b" }], providers: [] };
        },
        setupImpl: async ({ allowRetainedLauncher, beforeControlCommit, activate }) => {
          assert.equal(allowRetainedLauncher, true);
          transactions += 1;
          await beforeControlCommit();
          return { ...await activate({ distributionRoot: sourceRoot, version: "0.50.1" }), version: "0.50.1" };
        },
        installImpl: async (install) => {
          assert.equal(install.recoverRetainedProvider, true);
          assert.deepEqual(install.expectedServiceConfig, retainedService);
          assert.equal(install.config.localProviderProfiles.lmstudio.kind, "lmstudio-responses");
          await install.beforeServiceConfigCommit();
          await save(install.config);
          await installConfig({ ...options, reactivationReceipt: install.reactivationReceipt,
            beforeConfigCommit: install.beforeConfigCommit });
          activated += 1;
          return { restartRequired: true };
        },
      });
    },
    input: Readable.from([JSON.stringify({ schemaVersion: 1, action, ...payload })]),
    output: { write() {} }, progressOutput: { write() {} },
  });
  assert.equal((await run("local-provider-settings")).data.localProviderKind, "lmstudio");
  const review = await run("local-provider-preview", { localProvider: ollama });
  assert.equal(review.ok, true);
  await writeFile(paths.configPath, editedNative + "# a concurrent native edit\n");
  const apply = (result) => run("local-provider-apply", {
    localProvider: ollama, confirmation: consent, previewToken: result.data.previewToken,
  });
  assert.equal((await apply(review)).code, "CONFIGURATION_CONFLICT");
  assert.equal(transactions, 0);
  const currentReview = await run("local-provider-preview", { localProvider: ollama });
  assert.equal((await apply(currentReview)).ok, true);
  assert.equal(activated, 1);
  assert.match(await readFile(paths.configPath, "utf8"), /# a concurrent native edit/u);
  assert.equal((await getConfigStatus(paths)).status, "installed");
  const activeState = JSON.parse(await readFile(paths.statePath));
  assert.equal(activeState.backupPath, originalState.backupPath);
  assert.deepEqual(activeState.priorAssignments, originalState.priorAssignments);
});

test("installed local provider operations require the receipt-active source", async (t) => {
  const { paths, preview } = await fixture(t, { installed: true });
  const input = {
    schemaVersion: 1, action: "local-provider-preview", localProvider: ollama,
  };
  const run = (activeDirectory) => runPickerMuxCompanion(["run"], {
    paths, sourceRoot,
    statusImpl: async () => ({
      actions: ["local-provider-preview"], installation: { status: "installed" }, desktop: { status: "stopped" },
    }),
    validateDistributionImpl: async () => ({ installed: true, activeDirectory }),
    localProviderPreviewImpl: preview,
    input: Readable.from([JSON.stringify(input)]),
    output: { write: () => {} },
    progressOutput: { write: () => {} },
  });
  assert.equal((await run("/different/distribution")).code, "DISTRIBUTION_INVALID");
  assert.equal((await run(sourceRoot)).ok, true);
});

test("first-time fixed setup gives install separate pre- and post-service snapshot guards", async (t) => {
  const { paths, preview, save } = await fixture(t);
  const candidate = await preview({ selection: ollama });
  let state = "absent";
  const result = await setupPickerMux({
    paths, sourceRoot, codexPath: "/fixture/Codex", distributionPaths: {},
    setupConfig: candidate.targetConfig, expectedServiceConfig: null,
    configStatusImpl: async () => ({ installed: false, status: "not-installed", healthy: true }),
    desktopRunningImpl: async () => false,
    accountCacheImpl: async () => {},
    configurationPreflightImpl: async () => assert.equal(state, "absent"),
    configurationActivationPreflightImpl: async () => assert.equal(state, "committed"),
    discoverImpl: async ({ config }) => {
      assert.equal(config.providers[0].kind, "ollama-chat");
      return { models: [{ id: "ollama/gemma3:4b" }], providers: [] };
    },
    setupImpl: async ({ beforeControlCommit, activate }) => {
      await beforeControlCommit();
      const activated = await activate({ distributionRoot: sourceRoot, version: "0.42.0" });
      return { ...activated, version: "0.42.0" };
    },
    installImpl: async ({ config, expectedServiceConfig, beforeServiceConfigCommit, beforeConfigCommit }) => {
      assert.equal(expectedServiceConfig, null);
      await beforeServiceConfigCommit();
      await save(config);
      state = "committed";
      await beforeConfigCommit();
      return { restartRequired: true };
    },
  });
  assert.equal(result.action, "install");
  assert.equal(result.integration.restartRequired, true);
});

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

async function writeBundledRelease(root, version) {
  const files = {
    "bin/pickermux.mjs": "export {};\n",
    "src/marker.mjs": "export const marker = true;\n",
    "package.json": JSON.stringify({ name: "pickermux", version }),
    "lmstudio-picker.config.json": JSON.stringify(await loadBridgeConfig(setupFile)),
    LICENSE: "PickerMux test release\n",
  };
  for (const [relative, contents] of Object.entries(files)) {
    const absolute = path.join(root, relative);
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o755 });
    await writeFile(absolute, contents, { mode: 0o644 });
  }
  const manifest = JSON.stringify({
    schemaVersion: 1, name: "pickermux", version,
    files: Object.entries(files).map(([relative, contents]) => ({
      path: relative, size: Buffer.byteLength(contents), sha256: sha256(contents),
    })),
  });
  await writeFile(path.join(root, "release-manifest.json"), manifest, { mode: 0o644 });
  return { root, version, manifestSha256: sha256(manifest), files };
}

test("bundled provider upgrade verifies the pinned release inventory and rejects directory changes", async (t) => {
  const { paths } = await fixture(t);
  const parent = await realpath(paths.codexHome);
  const root = path.join(parent, "PickerMux.app", "Contents", "Resources", "Backend");
  const { manifestSha256, files } = await writeBundledRelease(root, "0.50.0");
  const verify = (options = {}) => verifyPinnedBundledProviderSource({ sourceRoot: root, manifestSha256, ...options });
  assert.deepEqual(await verify(), {
    version: "0.50.0",
    sha256: await distributionDigest(root, { allowExtraRootEntries: true }),
  });
  await assert.rejects(verify({ manifestSha256: "c".repeat(64) }), { code: "DISTRIBUTION_INVALID" });
  await assert.rejects(verify({ sourceRoot: parent }), { code: "DISTRIBUTION_INVALID" });
  const extra = path.join(root, "extra");
  await writeFile(extra, "unexpected");
  await assert.rejects(verify(), { code: "DISTRIBUTION_INVALID" });
  await rm(extra);
  const model = path.join(root, "src", "marker.mjs");
  await writeFile(model, files["src/marker.mjs"].replace("true", "null"));
  await assert.rejects(verify(), { code: "DISTRIBUTION_INVALID" });
  await rm(model);
  await symlink(path.join(root, "bin", "pickermux.mjs"), model);
  await assert.rejects(verify(), { code: "DISTRIBUTION_INVALID" });
});

test("a newer pinned bundle can confirm an Ollama switch from an older active receipt", async (t) => {
  const { paths, bundled, preview } = await fixture(t, { installed: true });
  const bundledRoot = "/fixture/PickerMux.app/Contents/Resources/Backend";
  const manifestSha256 = "a".repeat(64);
  const sourceSha256 = "b".repeat(64);
  let oldVersion = "0.42.0";
  let installedReceipt = Buffer.from("old validated distribution");
  let setupCalls = 0;
  const baseOptions = {
    paths,
    sourceRoot: bundledRoot,
    statusImpl: async () => ({
      actions: ["local-provider-settings", "local-provider-preview", "local-provider-apply", "uninstall-preview"],
      installation: { status: "installed" }, desktop: { status: "stopped" },
      integration: { status: "pickermux" }, localProviderKind: "lmstudio",
    }),
    validateDistributionImpl: async () => ({
      installed: true, activeDirectory: "/older/backend", raw: installedReceipt,
      receipt: { activeVersion: oldVersion },
    }),
    bundledManifestSha256: manifestSha256,
    verifyBundledSourceImpl: async (request) => {
      assert.deepEqual(request, { sourceRoot: bundledRoot, manifestSha256 });
      return { version: "0.50.0", sha256: sourceSha256 };
    },
    localProviderPreviewImpl: (options) => preview({ ...options, loadBundledImpl: async () => bundled }),
    assertNoPendingFullRefreshImpl: async () => {},
    setupImpl: async (options) => {
      setupCalls += 1;
      assert.deepEqual(options.providerUpgrade, { sourceVersion: "0.50.0", sourceSha256, installedReceipt });
      assert.equal(options.setupConfig.providers[0].kind, "ollama-chat");
      await options.configurationPreflightImpl();
      return { version: "0.50.0", certification: { status: "complete" } };
    },
    output: { write: () => {} },
    progressOutput: { write: () => {} },
  };
  const run = (action, payload, override = {}) => runPickerMuxCompanion(["run"], {
    ...baseOptions, ...override,
    input: Readable.from([JSON.stringify({ schemaVersion: 1, action, ...payload })]),
  });

  assert.equal((await run("uninstall-preview", {})).code, "DISTRIBUTION_INVALID");
  assert.equal((await run("local-provider-settings", {})).ok, true);
  assert.equal((await run("local-provider-preview", { localProvider: ollama }, {
    bundledManifestSha256: null,
  })).code, "DISTRIBUTION_INVALID");

  const reviewed = await run("local-provider-preview", { localProvider: ollama });
  assert.equal(reviewed.ok, true);
  assert.doesNotMatch(JSON.stringify(reviewed), /old validated distribution|sourceSha256|Ollama\.app/u);
  installedReceipt = Buffer.from("another validated receipt");
  const changed = await run("local-provider-apply", {
    localProvider: ollama, confirmation: consent, previewToken: reviewed.data.previewToken,
  });
  assert.equal(changed.code, "CONFIGURATION_CONFLICT");
  assert.equal(setupCalls, 0);

  const rereviewed = await run("local-provider-preview", { localProvider: ollama });
  const applied = await run("local-provider-apply", {
    localProvider: ollama, confirmation: consent, previewToken: rereviewed.data.previewToken,
  });
  assert.deepEqual(applied.data, {
    action: "local-provider-apply", status: "applied", localProviderKind: "ollama",
    updated: true, restartRequired: true, certificationIncomplete: false, version: "0.50.0",
  });
  assert.equal(setupCalls, 1);
  for (const blockedVersion of ["0.50.0", "0.50.1"]) {
    oldVersion = blockedVersion;
    assert.equal((await run("local-provider-preview", { localProvider: ollama })).code, "DISTRIBUTION_INVALID");
  }
});

test("bundled upgrade setup rejects edited source bytes and stale receipts under the install lock", async (t) => {
  const { paths } = await fixture(t);
  const home = await realpath(paths.codexHome);
  const distributionPaths = resolveDistributionPaths({ HOME: home, CODEX_HOME: paths.codexHome });
  const oldRoot = path.join(home, "earlier");
  const newRoot = path.join(home, "PickerMux.app", "Contents", "Resources", "Backend");
  await writeBundledRelease(oldRoot, "0.42.0");
  const next = await writeBundledRelease(newRoot, "0.50.0");
  await setupManagedDistribution({ sourceRoot: oldRoot, paths: distributionPaths, activate: async () => ({ installed: true }) });
  const installed = await validateDistributionInstallation({ paths: distributionPaths });
  const verified = await verifyPinnedBundledProviderSource({ sourceRoot: newRoot, manifestSha256: next.manifestSha256 });
  const authority = {
    sourceVersion: verified.version, sourceSha256: verified.sha256, installedReceipt: installed.raw,
  };
  const setup = (providerUpgrade, activate) => setupManagedDistribution({
    sourceRoot: newRoot, paths: distributionPaths, providerUpgrade, activate,
  });
  await assert.rejects(setup({ ...authority, installedReceipt: Buffer.from("stale") },
    () => assert.fail("an unreviewed receipt cannot activate")), { code: "DISTRIBUTION_INVALID" });
  await assert.rejects(setup({ ...authority, sourceSha256: "c".repeat(64) },
    () => assert.fail("unreviewed bundle bytes cannot activate")), { code: "DISTRIBUTION_INVALID" });
  assert.equal((await validateDistributionInstallation({ paths: distributionPaths })).receipt.activeVersion, "0.42.0");
  const completed = await setup(authority, async ({ previousVersion }) => {
    assert.equal(previousVersion, "0.42.0");
    return { installed: true };
  });
  assert.equal(completed.version, "0.50.0");
  assert.equal(completed.upgraded, true);
});
