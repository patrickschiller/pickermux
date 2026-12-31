import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { prepareDmgRelease, verifyDmgPublication } from "../scripts/prepare-dmg-release.mjs";
import { PICKERMUX_DMG_ASSET, dmgReleaseMarker, parseDmgReleaseRecord } from "../src/companion-release.mjs";
import { checkForCompanionUpdate } from "../src/companion-update.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const version = "1.2.3";
const tag = `v${version}`;

async function fixture(t, releaseVersion = version) {
  const root = await mkdtemp(path.join(tmpdir(), "pickermux-dmg-publication-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceDirectory = path.join(root, "source");
  const outputDirectory = path.join(root, "publication");
  await mkdir(sourceDirectory);
  const diskImage = Buffer.from("fixture immutable signed and notarized disk image");
  const manifest = {
    schemaVersion: 1, product: "pickermux-companion", version: releaseVersion, minimumMacOS: "13.0",
    architectures: ["arm64", "x86_64"], signing: "developer-id-notarized",
    backendManifestSha256: "c".repeat(64),
    archive: `PickerMux-v${releaseVersion}-macos-universal.tar.gz`, archiveSha256: "b".repeat(64),
    diskImage: { file: `PickerMux-v${releaseVersion}-macos-universal.dmg`, sha256: hash(diskImage), format: "UDZO", filesystem: "HFS+", installation: "drag-to-applications" },
  };
  const saveManifest = async () => {
    const bytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(path.join(sourceDirectory, "companion-manifest.json"), bytes);
    await writeFile(path.join(sourceDirectory, "SHA256SUMS"), `${manifest.archiveSha256}  ${manifest.archive}\n${manifest.diskImage.sha256}  ${manifest.diskImage.file}\n${hash(bytes)}  companion-manifest.json\n`);
  };
  await saveManifest();
  await writeFile(path.join(sourceDirectory, manifest.diskImage.file), diskImage);
  return { root, sourceDirectory, outputDirectory, diskImage, manifest, saveManifest };
}

test("publication stages exactly one unchanged DMG with a bound body checksum", async (t) => {
  const value = await fixture(t);
  const result = await prepareDmgRelease({ ...value, tag });
  assert.deepEqual(result, { version, diskImage: PICKERMUX_DMG_ASSET, sha256: hash(value.diskImage), signing: "developer-id-notarized" });
  assert.deepEqual((await readdir(value.outputDirectory)).sort(), [PICKERMUX_DMG_ASSET, "SHA256SUMS", "release-notes.md"].sort());
  assert.deepEqual(await readFile(path.join(value.outputDirectory, PICKERMUX_DMG_ASSET)), value.diskImage);
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.deepEqual(parseDmgReleaseRecord(body, { version, file: PICKERMUX_DMG_ASSET }), { version, file: PICKERMUX_DMG_ASSET, sha256: result.sha256, signing: result.signing });
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
  assert.deepEqual(await readFile(path.join(value.sourceDirectory, value.manifest.diskImage.file)), value.diskImage);
  assert.doesNotMatch(body, /introduces the macOS menu-bar app|previous public release|v0\.8\.3/u);
});

test("0.20.0 publication describes provider tokens and retains one canonical updater record", async (t) => {
  const value = await fixture(t, "0.20.0");
  const result = await prepareDmgRelease({ ...value, tag: "v0.20.0" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.20\.0/u);
  assert.match(body, /each external provider's input, output and total tokens/u);
  assert.match(body, /last finalized request/u);
  assert.match(body, /since bridge start/u);
  assert.match(body, /Missing counts are never treated as zero/u);
  assert.match(body, /no prompts, response text, credentials or request identifiers are persisted/u);
  assert.match(body, /For a first installation.*Use PickerMux in Codex.*to install the bundled backend/u);
  assert.match(body, /Existing users quit PickerMux, replace the app in Applications, eject the disk image and reopen PickerMux from Applications/u);
  assert.match(body, /Keep Codex fully quit and your provider models available, then choose \*\*Settings → Update installed backend…\*\*/u);
  assert.doesNotMatch(body, /Use PickerMux in Codex.*install or upgrade/u);
  assert.doesNotMatch(body, /introduces the macOS menu-bar app|previous public release|v0\.8\.3/u);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.20.0", file: PICKERMUX_DMG_ASSET }), {
    version: "0.20.0", file: PICKERMUX_DMG_ASSET, sha256: hash(value.diskImage), signing: "developer-id-notarized",
  });
  assert.equal(await readFile(path.join(value.outputDirectory, "SHA256SUMS"), "utf8"), `${result.sha256}  ${PICKERMUX_DMG_ASSET}\n`);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.20.0" }), result);
  const update = await checkForCompanionUpdate({
    currentVersion: "0.10.0",
    fetchImpl: async () => Response.json({
      tag_name: "v0.20.0", draft: false, prerelease: false, body,
      assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: `https://github.com/patrickschiller/pickermux/releases/download/v0.20.0/${PICKERMUX_DMG_ASSET}` }],
    }),
  });
  assert.equal(update.status, "available");
  assert.equal(update.distribution, "dmg");
  assert.equal(update.targetVersion, "0.20.0");
  assert.equal(update.diskImageSha256, result.sha256);
});

test("0.20.1 viewport patch retains the DMG record accepted by the 0.20.0 updater", async (t) => {
  const value = await fixture(t, "0.20.1");
  const result = await prepareDmgRelease({ ...value, tag: "v0.20.1" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.20\.1/u);
  assert.match(body, /collapsed menu-bar viewport.*controls and token values/u);
  assert.match(body, /fixed 400-by-600-point panel with vertical scrolling/u);
  assert.match(body, /this patch changes the menu layout/u);
  assert.doesNotMatch(body, /Changes in v0\.20\.0|introduces the macOS menu-bar app|previous public release/u);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.20.1", file: PICKERMUX_DMG_ASSET }), {
    version: "0.20.1", file: PICKERMUX_DMG_ASSET, sha256: hash(value.diskImage), signing: "developer-id-notarized",
  });
  assert.deepEqual(await readFile(path.join(value.outputDirectory, PICKERMUX_DMG_ASSET)), value.diskImage);
  assert.equal(await readFile(path.join(value.outputDirectory, "SHA256SUMS"), "utf8"), `${result.sha256}  ${PICKERMUX_DMG_ASSET}\n`);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.20.1" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.20.1/${PICKERMUX_DMG_ASSET}`;
  const update = await checkForCompanionUpdate({
    currentVersion: "0.20.0",
    fetchImpl: async () => Response.json({
      tag_name: "v0.20.1", draft: false, prerelease: false, body,
      assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
    }),
  });
  assert.deepEqual(update, {
    status: "available", distribution: "dmg", currentVersion: "0.20.0", targetVersion: "0.20.1",
    assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
  });
});

test("0.22.0 publication combines menu, usage, recovery and experimental voice changes", async (t) => {
  const value = await fixture(t, "0.22.0");
  const result = await prepareDmgRelease({ ...value, tag: "v0.22.0" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.22\.0/u);
  assert.match(body, /compact 320-point macOS menu with vertically stacked token summaries/u);
  assert.match(body, /direct Refresh picker, Open Codex, Check status and Check installation/u);
  assert.match(body, /usage across bridge restarts, refreshes and backend upgrades/u);
  assert.match(body, /since reset/u);
  assert.match(body, /Reset accumulated counts….*retaining the last model request/u);
  assert.match(body, /private local storage.*prompts, response text, credentials, endpoints and request identifiers remain excluded/u);
  assert.match(body, /service_tier.*retaining receipt verification and preserving the setting/u);
  assert.match(body, /Reconnecting in historical chats after deactivation or uninstall: fully restart Codex/u);
  assert.match(body, /Changing the selected model can leave an existing chat on model_bridge; saved chat providers are unchanged/u);
  assert.match(body, /experimental GPT-Live WebRTC bootstrap.*reviewed POST \/v1\/live request/u);
  assert.match(body, /OpenAI receives voice audio and conversation context; delegated tasks retain the selected Responses model, including certified local models/u);
  assert.match(body, /A compatible Codex client, native account and voice access, and target-Mac voice acceptance are required; bridge WebSocket upgrades remain unsupported/u);
  assert.doesNotMatch(body, /Changes in v0\.2[01]\.[01]|Counts reset when the bridge restarts|live acceptance passed|acceptance remains pending|fully local voice/iu);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.22.0", file: PICKERMUX_DMG_ASSET }), {
    version: "0.22.0", file: PICKERMUX_DMG_ASSET, sha256: hash(value.diskImage), signing: "developer-id-notarized",
  });
  assert.deepEqual((await readdir(value.outputDirectory)).sort(), [PICKERMUX_DMG_ASSET, "SHA256SUMS", "release-notes.md"].sort());
  assert.deepEqual(await readFile(path.join(value.outputDirectory, PICKERMUX_DMG_ASSET)), value.diskImage);
  assert.equal(await readFile(path.join(value.outputDirectory, "SHA256SUMS"), "utf8"), `${result.sha256}  ${PICKERMUX_DMG_ASSET}\n`);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.22.0" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.22.0/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.22.0", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  for (const currentVersion of ["0.20.1", "0.21.0"]) {
    const update = await checkForCompanionUpdate({
      currentVersion,
      fetchImpl: async () => Response.json(release),
    });
    assert.deepEqual(update, {
      status: "available", distribution: "dmg", currentVersion, targetVersion: "0.22.0",
      assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
    });
  }
  const mutations = [
    (candidate) => { candidate.body = dmgReleaseMarker({ version: "0.21.0", sha256: result.sha256 }); },
    (candidate) => { candidate.assets[0].browser_download_url = expectedUrl.replace("v0.22.0", "v0.21.0"); },
    (candidate) => { candidate.assets[0].browser_download_url = expectedUrl.replace("download/v0.22.0", "latest/download"); },
    (candidate) => { candidate.assets.push({ name: "install.sh", browser_download_url: `${expectedUrl}/install.sh` }); },
  ];
  for (const mutate of mutations) {
    const candidate = structuredClone(release);
    mutate(candidate);
    await assert.rejects(checkForCompanionUpdate({
      currentVersion: "0.20.1",
      fetchImpl: async () => Response.json(candidate),
    }), { code: "UPDATE_INVALID" });
  }
});

test("0.22.1 web guidance patch preserves the signed DMG update contract", async (t) => {
  const value = await fixture(t, "0.22.1");
  const result = await prepareDmgRelease({ ...value, tag: "v0.22.1" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.22\.1/u);
  assert.match(body, /Codex web\.run.*advertised function alias/u);
  assert.match(body, /source URL directly with open\.ref_id/u);
  assert.match(body, /open and find are parameters/u);
  assert.match(body, /find and load a needed tool before declaring it unavailable/u);
  assert.match(body, /Preserve original discovery instructions.*certification requirements/u);
  assert.match(body, /offline regression tests.*still require live validation/u);
  assert.doesNotMatch(body, /live acceptance passed|guarantee(?:d|s)? factual accuracy/iu);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.22.1" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.22.1/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.22.1", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.22.0",
    fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.22.0", targetVersion: "0.22.1",
    assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
  });
  const mismatched = structuredClone(release);
  mismatched.body = dmgReleaseMarker({ version: "0.22.0", sha256: result.sha256 });
  await assert.rejects(checkForCompanionUpdate({
    currentVersion: "0.22.0",
    fetchImpl: async () => Response.json(mismatched),
  }), { code: "UPDATE_INVALID" });
});

test("0.22.2 automatic review and video retain one immutable DMG update contract", async (t) => {
  const value = await fixture(t, "0.22.2");
  const result = await prepareDmgRelease({ ...value, tag: "v0.22.2" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /One confirmation starts the existing upgrade transaction/u);
  assert.match(body, /never enables an inactive integration or quits Codex/u);
  assert.match(body, /cancellation or failure suppresses repeated automatic offers/u);
  assert.match(body, /confirm \*\*Update backend\*\*/u);
  assert.match(body, /Settings → Update installed backend…/u);
  assert.match(body, /36-second English explainer.*\/blob\/v0\.22\.2\/README\.md/u);
  assert.match(body, /maintainer reported target-Mac acceptance/u);
  assert.match(body, /confirmed backend upgrade to 0\.22\.2 with provider settings preserved/u);
  assert.doesNotMatch(body, /live acceptance passed|automatically installs without confirmation/iu);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.22.2" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.22.2/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.22.2", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  for (const currentVersion of ["0.22.0", "0.22.1"]) {
    assert.deepEqual(await checkForCompanionUpdate({ currentVersion, fetchImpl: async () => Response.json(release) }), {
      status: "available", distribution: "dmg", currentVersion, targetVersion: "0.22.2",
      assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
    });
  }
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.30.0",
    fetchImpl: async () => Response.json(release),
  }), { status: "current", currentVersion: "0.30.0", targetVersion: "0.30.0" });
  for (const mutate of [
    (candidate) => { candidate.body = dmgReleaseMarker({ version: "0.22.1", sha256: result.sha256 }); },
    (candidate) => { candidate.assets.push({ name: "explainer.mp4", browser_download_url: `${expectedUrl}/explainer.mp4` }); },
  ]) {
    const candidate = structuredClone(release);
    mutate(candidate);
    await assert.rejects(checkForCompanionUpdate({ currentVersion: "0.22.1", fetchImpl: async () => Response.json(candidate) }), { code: "UPDATE_INVALID" });
  }
});

test("0.24.5 publication describes Config, guarded full refresh and visible token analysis", async (t) => {
  const value = await fixture(t, "0.24.5");
  const result = await prepareDmgRelease({ ...value, tag: "v0.24.5" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.24\.5/u);
  assert.match(body, /Settings window to \*\*Config\*\*/u);
  assert.match(body, /Check status, Check installation and Installation details there/u);
  assert.match(body, /general token usage, Refresh picker and Open Codex in the compact menu/u);
  assert.match(body, /\*\*Full refresh…\*\* to Config/u);
  assert.match(body, /receipt-bound recovery.*graceful Codex quits.*resumable checkpoints.*transactional reactivation/u);
  assert.match(body, /cannot select a provider, model, executable or path or bypass ownership checks/u);
  assert.match(body, /general provider token usage and validated performance visible, including \*\*LM Studio\*\*/u);
  assert.match(body, /omitting provider ID `kolibri` from companion usage and performance rows/u);
  assert.match(body, /backend's bounded private Kolibri telemetry remains intact/u);
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.doesNotMatch(body, /Changes in v0\.24\.4|\*\*Settings → Update installed backend…\*\*/u);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.24.5" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.24.5/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.24.5", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.24.4",
    fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.24.4", targetVersion: "0.24.5",
    assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
  });
});

test("0.24.6 release notes explain native-only recovery and precise menu presentation", async (t) => {
  const value = await fixture(t, "0.24.6");
  const result = await prepareDmgRelease({ ...value, tag: "v0.24.6" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.24\.6/u);
  assert.match(body, /valid `providers: \[\]` service configuration was preserved.*remained native-only/u);
  assert.match(body, /external models could not appear in the Codex model picker.*menu had no provider usage/u);
  assert.match(body, /Config → \*\*Enable LM Studio models…\*\*/u);
  assert.match(body, /redacted preview.*explicit \*\*Enable LM Studio\*\* confirmation.*receipt-active bundled default/u);
  assert.match(body, /Codex fully closed and a loaded LM Studio model/u);
  assert.match(body, /preserves bridge settings, user settings and historical chats/u);
  assert.match(body, /never overwrites an external-provider configuration.*transactional activation and rollback/u);
  assert.match(body, /\*\*Full refresh…\*\* and \*\*Reset accumulated counts…\*\* visible in Config with a reason when disabled/u);
  assert.match(body, /one divider above the Config\/Help\/Quit footer/u);
  assert.match(body, /\*\*Output speed\*\* only for a validated provider-specific measurement/u);
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.doesNotMatch(body, /Changes in v0\.24\.5|\*\*Settings → Update installed backend…\*\*/u);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.24.6" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.24.6/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.24.6", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.24.5",
    fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.24.5", targetVersion: "0.24.6",
    assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
  });
});

test("0.30.0 publication describes the compact-menu cleanup and authorized token reset", async (t) => {
  const value = await fixture(t, "0.30.0");
  const result = await prepareDmgRelease({ ...value, tag: "v0.30.0" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.30\.0/u);
  assert.match(body, /Remove the redundant \*\*Complete PickerMux setup\*\* action/u);
  assert.match(body, /\*\*Complete Codex setup…\*\* guidance from the compact menu/u);
  assert.match(body, /Setup, backend update and recovery controls remain available in \*\*Config\*\*/u);
  assert.match(body, /\*\*Config → Token usage → Reset accumulated counts…\*\*.*actionable again/u);
  assert.match(body, /verified installed backend authorizes `usage-reset`/u);
  assert.match(body, /explicitly confirmed and retains the last model request/u);
  assert.match(body, /token-reset authority bound to the receipt-validated installed backend/u);
  assert.match(body, /bundled fallback may present validated usage but cannot mutate another installed distribution/u);
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.doesNotMatch(body, /Changes in v0\.24\.6|\*\*Settings → Update installed backend…\*\*/u);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.30.0" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.30.0/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.30.0", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  for (const currentVersion of ["0.22.2", "0.24.5", "0.24.6"]) {
    assert.deepEqual(await checkForCompanionUpdate({
      currentVersion,
      fetchImpl: async () => Response.json(release),
    }), {
      status: "available", distribution: "dmg", currentVersion, targetVersion: "0.30.0",
      assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
    });
  }

  const mismatched = structuredClone(release);
  mismatched.body = dmgReleaseMarker({ version: "0.24.6", sha256: result.sha256 });
  await assert.rejects(checkForCompanionUpdate({
    currentVersion: "0.24.6",
    fetchImpl: async () => Response.json(mismatched),
  }), { code: "UPDATE_INVALID" });
});

test("0.31.0 publishes strict Flint certification changes as the Config update from 0.30.0", async (t) => {
  const value = await fixture(t, "0.31.0");
  const result = await prepareDmgRelease({ ...value, tag: "v0.31.0" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.31\.0/u);
  assert.match(body, /`certify --direct-only`.*all seven base requests and eight required gates.*skipping only optional Efficient Fidelity/u);
  assert.match(body, /fresh Direct pass replaces prior tool-search authority.*failed base probes still grant no tools/u);
  assert.match(body, /complete Codex-style replay.*continuation rule established before the function call.*fresh marker supplied only in the tool result/u);
  assert.match(body, /Exact answers and valid invocation identities remain mandatory.*unsupported replay content is rejected/u);
  assert.match(body, /measured mandatory reasoning, including Flint.*bounded 2,048-token output budget in every base probe/u);
  assert.match(body, /same provider-reported minimum input-token count and exact final answer remain required/u);
  assert.match(body, /recertification of older LM Studio receipts.*revised probe fingerprint/u);
  assert.match(body, /Store schema 1 and pending recovery state remain readable.*other provider fingerprints are unchanged/u);
  assert.match(body, /Existing users quit PickerMux, replace the app in Applications, eject the disk image and reopen PickerMux from Applications/u);
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.match(body, /Custom provider settings are preserved/u);
  assert.doesNotMatch(body, /Changes in v0\.30\.0|\*\*Settings → Update installed backend…\*\*/u);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.31.0", file: PICKERMUX_DMG_ASSET }), {
    version: "0.31.0", file: PICKERMUX_DMG_ASSET, sha256: result.sha256, signing: "developer-id-notarized",
  });
  assert.deepEqual(await readFile(path.join(value.outputDirectory, PICKERMUX_DMG_ASSET)), value.diskImage);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.31.0" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.31.0/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.31.0", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.30.0",
    fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.30.0", targetVersion: "0.31.0",
    assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
  });
  for (const mutate of [
    (candidate) => { candidate.body = dmgReleaseMarker({ version: "0.30.0", sha256: result.sha256 }); },
    (candidate) => { candidate.body += dmgReleaseMarker({ version: "0.31.0", sha256: result.sha256 }); },
    (candidate) => { candidate.assets[0].browser_download_url = expectedUrl.replace("v0.31.0", "v0.30.0"); },
    (candidate) => { candidate.assets.push({ name: "SHA256SUMS", browser_download_url: `${expectedUrl}/SHA256SUMS` }); },
  ]) {
    const candidate = structuredClone(release);
    mutate(candidate);
    await assert.rejects(checkForCompanionUpdate({
      currentVersion: "0.30.0", fetchImpl: async () => Response.json(candidate),
    }), { code: "UPDATE_INVALID" });
  }
});

test("0.31.1 compaction patch retains exact DMG metadata and the Config update from 0.31.0", async (t) => {
  const value = await fixture(t, "0.31.1");
  const result = await prepareDmgRelease({ ...value, tag: "v0.31.1" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.31\.1/u);
  assert.match(body, /remote context-compaction failures.*mandatory reasoning, including Flint/u);
  assert.match(body, /32,768 output tokens.*reasoning and the visible summary.*exact route declares known positive reasoning efforts/u);
  assert.match(body, /optional or unknown profiles retain the 2,048-token ceiling.*bounded by loaded context/u);
  assert.match(body, /trusted fixed summary instruction after the complete quoted JSON transcript/u);
  assert.match(body, /active user request and exact answer-format constraints.*without fulfilling the transcript's last request/u);
  assert.match(body, /one summary request with no tool authority.*unchanged response and visible-summary size limits/u);
  assert.match(body, /Invalid or incomplete summaries preserve the prior history.*no automatic retries or partial-history replacement/u);
  assert.match(body, /Preserve matching tool certifications.*no certification fingerprint or model configuration.*no recertification/u);
  assert.match(body, /Tool certification does not itself test compaction/u);
  assert.match(body, /large synthetic full-replay summary.*authenticated compaction SSE output.*same-model continuation with the exact expected marker/u);
  assert.match(body, /does not upgrade the active installation or replay the original private chat/u);
  assert.match(body, /summary quality and latency still depend on the model/u);
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.match(body, /Custom provider settings are preserved/u);
  assert.doesNotMatch(body, /Changes in v0\.31\.0|\*\*Settings → Update installed backend…\*\*/u);
  assert.equal(body.split("pickermux-dmg-release-v1").length, 2);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.31.1", file: PICKERMUX_DMG_ASSET }), {
    version: "0.31.1", file: PICKERMUX_DMG_ASSET,
    sha256: result.sha256, signing: "developer-id-notarized",
  });
  assert.deepEqual(await readFile(path.join(value.outputDirectory, PICKERMUX_DMG_ASSET)), value.diskImage);
  assert.deepEqual((await readdir(value.outputDirectory)).sort(),
    [PICKERMUX_DMG_ASSET, "SHA256SUMS", "release-notes.md"].sort());
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.31.1" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.31.1/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.31.1", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  for (const currentVersion of ["0.30.0", "0.31.0"]) {
    assert.deepEqual(await checkForCompanionUpdate({
      currentVersion, fetchImpl: async () => Response.json(release),
    }), {
      status: "available", distribution: "dmg", currentVersion, targetVersion: "0.31.1",
      assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
    });
  }
  for (const mutate of [
    (candidate) => { candidate.body = dmgReleaseMarker({ version: "0.31.0", sha256: result.sha256 }); },
    (candidate) => { candidate.body += dmgReleaseMarker({ version: "0.31.1", sha256: result.sha256 }); },
    (candidate) => { candidate.assets[0].browser_download_url = expectedUrl.replace("v0.31.1", "v0.31.0"); },
    (candidate) => { candidate.assets.push({ name: "SHA256SUMS", browser_download_url: `${expectedUrl}/SHA256SUMS` }); },
  ]) {
    const candidate = structuredClone(release);
    mutate(candidate);
    await assert.rejects(checkForCompanionUpdate({
      currentVersion: "0.31.0", fetchImpl: async () => Response.json(candidate),
    }), { code: "UPDATE_INVALID" });
  }
});

test("0.31.2 sandbox guidance release preserves the DMG update from 0.31.1", async (t) => {
  const value = await fixture(t, "0.31.2");
  const result = await prepareDmgRelease({ ...value, tag: "v0.31.2" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.31\.2/u);
  assert.match(body, /certified external models.*sandbox-recovery guidance.*CoreSimulatorService.*simdiskimaged/u);
  assert.match(body, /schema and current policy permit escalation.*narrowly scoped command.*require_escalated/u);
  assert.match(body, /Respect denied or unavailable approval.*side effects.*safe to retry/u);
  assert.match(body, /grants no permissions, disables no sandbox, changes no approval policy/u);
  assert.match(body, /refresh the picker.*fully quit and reopen Codex/u);
  assert.match(body, /Matching tool certifications remain valid.*approve individual commands/u);
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.doesNotMatch(body, /Changes in v0\.31\.1/u);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.31.2", file: PICKERMUX_DMG_ASSET }), {
    version: "0.31.2", file: PICKERMUX_DMG_ASSET,
    sha256: result.sha256, signing: "developer-id-notarized",
  });
  assert.deepEqual(await readFile(path.join(value.outputDirectory, PICKERMUX_DMG_ASSET)), value.diskImage);
  assert.deepEqual((await readdir(value.outputDirectory)).sort(),
    [PICKERMUX_DMG_ASSET, "SHA256SUMS", "release-notes.md"].sort());
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.31.2" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.31.2/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.31.2", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.31.1", fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.31.1", targetVersion: "0.31.2",
    assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
  });
  for (const mutate of [
    (candidate) => { candidate.body += dmgReleaseMarker({ version: "0.31.2", sha256: result.sha256 }); },
    (candidate) => { candidate.assets[0].browser_download_url = expectedUrl.replace("v0.31.2", "v0.31.1"); },
  ]) {
    const candidate = structuredClone(release);
    mutate(candidate);
    await assert.rejects(checkForCompanionUpdate({
      currentVersion: "0.31.1", fetchImpl: async () => Response.json(candidate),
    }), { code: "UPDATE_INVALID" });
  }
});

test("0.40.0 Guardian release preserves exact metadata and updates older compaction releases", async (t) => {
  const value = await fixture(t, "0.40.0");
  const result = await prepareDmgRelease({ ...value, tag: "v0.40.0" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.40\.0/u);
  assert.match(body, /Guardian reviews after LM Studio context compaction/u);
  assert.match(body, /explicitly untrusted assistant context.*native reviewer model, policy, action and allow\/deny response/u);
  assert.match(body, /reject stale, tampered, mixed or ambiguous.*resolve no external credentials/u);
  assert.match(body, /ordinary model-switch rejection.*Existing compacted history and matching tool certifications remain valid/u);
  assert.match(body, /Automatic review sends context to OpenAI even for local task models/u);
  assert.match(body, /changes no permission settings, bypasses no sandbox and guarantees no approval/u);
  assert.match(body, /Buffer projected review replies within 32 MiB.*Redact native HTTP, JSON and SSE errors/u);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.40.0", file: PICKERMUX_DMG_ASSET }), {
    version: "0.40.0", file: PICKERMUX_DMG_ASSET,
    sha256: result.sha256, signing: "developer-id-notarized",
  });
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.40.0" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.40.0/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.40.0", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  for (const currentVersion of ["0.31.1", "0.31.2"]) {
    assert.deepEqual(await checkForCompanionUpdate({
      currentVersion, fetchImpl: async () => Response.json(release),
    }), {
      status: "available", distribution: "dmg", currentVersion, targetVersion: "0.40.0",
      assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
    });
  }
  for (const mutate of [
    (candidate) => { candidate.body += dmgReleaseMarker({ version: "0.40.0", sha256: result.sha256 }); },
    (candidate) => { candidate.assets[0].browser_download_url = expectedUrl.replace("v0.40.0", "v0.31.2"); },
  ]) {
    const candidate = structuredClone(release); mutate(candidate);
    await assert.rejects(checkForCompanionUpdate({
      currentVersion: "0.31.2", fetchImpl: async () => Response.json(candidate),
    }), { code: "UPDATE_INVALID" });
  }
});

test("0.40.1 replay compatibility release updates 0.40.0 with the exact signed DMG record", async (t) => {
  const value = await fixture(t, "0.40.1");
  const result = await prepareDmgRelease({ ...value, tag: "v0.40.1" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.40\.1/u);
  assert.match(body, /Invalid enum value.*output\.encrypted_content/u);
  assert.match(body, /Preserve logprobs.*native requests, Guardian reviews and generic Responses providers/u);
  assert.match(body, /matching tool certifications and sealed compaction history valid/u);
  assert.match(body, /Upgrade the app and installed backend/u);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.40.1", file: PICKERMUX_DMG_ASSET }), {
    version: "0.40.1", file: PICKERMUX_DMG_ASSET,
    sha256: result.sha256, signing: "developer-id-notarized",
  });
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.40.1" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.40.1/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.40.1", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  for (const currentVersion of ["0.31.1", "0.31.2", "0.40.0"]) {
    assert.deepEqual(await checkForCompanionUpdate({
      currentVersion, fetchImpl: async () => Response.json(release),
    }), {
      status: "available", distribution: "dmg", currentVersion, targetVersion: "0.40.1",
      assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
    });
  }
});

test("0.40.2 native metadata release updates 0.40.0 and 0.40.1 with the exact signed DMG record", async (t) => {
  const value = await fixture(t, "0.40.2");
  const result = await prepareDmgRelease({ ...value, tag: "v0.40.2" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.40\.2/u);
  assert.match(body, /HTTP 502.*native metadata/u);
  assert.match(body, /codex\.response\.metadata, codex\.rate_limits and responsesapi\.websocket_timing/u);
  assert.match(body, /Require successful completion.*unknown event families/u);
  assert.match(body, /original live Flint review remains to be confirmed/u);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.40.2", file: PICKERMUX_DMG_ASSET }), {
    version: "0.40.2", file: PICKERMUX_DMG_ASSET,
    sha256: result.sha256, signing: "developer-id-notarized",
  });
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.40.2" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.40.2/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.40.2", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  for (const currentVersion of ["0.40.0", "0.40.1"]) {
    assert.deepEqual(await checkForCompanionUpdate({
      currentVersion, fetchImpl: async () => Response.json(release),
    }), {
      status: "available", distribution: "dmg", currentVersion, targetVersion: "0.40.2",
      assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
    });
  }
});

test("0.40.3 diagnostic release updates 0.40.2 with the exact signed DMG record and honest scope", async (t) => {
  const value = await fixture(t, "0.40.3");
  const result = await prepareDmgRelease({ ...value, tag: "v0.40.3" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.40\.3/u);
  assert.match(body, /fixed REVIEW_\* diagnostic markers/u);
  assert.match(body, /Preserve existing validation, buffering, source authentication and approval rules/u);
  assert.match(body, /recurring live Flint HTTP 502 is not yet diagnosed or confirmed fixed/u);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.40.3", file: PICKERMUX_DMG_ASSET }), {
    version: "0.40.3", file: PICKERMUX_DMG_ASSET,
    sha256: result.sha256, signing: "developer-id-notarized",
  });
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.40.3" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.40.3/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.40.3", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.40.2", fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.40.2", targetVersion: "0.40.3",
    assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
  });
});

test("0.41.0 publishes reviewed paused integration recovery for 0.40.3 installations", async (t) => {
  const value = await fixture(t, "0.41.0");
  const result = await prepareDmgRelease({ ...value, tag: "v0.41.0" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.41\.0/u);
  assert.match(body, /Codex settings changed while PickerMux was off/u);
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.match(body, /explicitly reviewing a fresh preview/u);
  assert.match(body, /preserves unrelated Codex settings/u);
  assert.match(body, /stale previews and pending full refresh still block activation/u);
  assert.deepEqual(parseDmgReleaseRecord(body, { version: "0.41.0", file: PICKERMUX_DMG_ASSET }), {
    version: "0.41.0", file: PICKERMUX_DMG_ASSET,
    sha256: result.sha256, signing: "developer-id-notarized",
  });
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag: "v0.41.0" }), result);
  const expectedUrl = `https://github.com/patrickschiller/pickermux/releases/download/v0.41.0/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: "v0.41.0", draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: expectedUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.40.3", fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.40.3", targetVersion: "0.41.0",
    assets: { [PICKERMUX_DMG_ASSET]: expectedUrl }, diskImageSha256: result.sha256,
  });
});

test("0.41.1 offers a checksum-bound DMG update with the decoded request limits", async (t) => {
  const version = "0.41.1";
  const tag = `v${version}`;
  const value = await fixture(t, version);
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Changes in v0\.41\.1/u);
  assert.match(body, /Responses and compaction to at least 32 MiB by default/u);
  assert.match(body, /bridge\.limits\.decodedResponsesBodyBytes up to 64 MiB/u);
  assert.match(body, /Incoming wire bytes and rebuilt provider requests keep their existing limits/u);
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);

  const downloadUrl = `https://github.com/patrickschiller/pickermux/releases/download/${tag}/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: tag, draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: downloadUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.41.0", fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.41.0", targetVersion: version,
    assets: { [PICKERMUX_DMG_ASSET]: downloadUrl }, diskImageSha256: result.sha256,
  });
});

test("0.41.2 offers the LM Studio compatibility fix as a verified DMG update from 0.41.1", async (t) => {
  const version = "0.41.2";
  const tag = `v${version}`;
  const value = await fixture(t, version);
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /invalid_union.*configuration_update/u);
  assert.match(body, /request-level reasoning effort/u);
  assert.match(body, /Refresh picker.*retry the same chat/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);

  const downloadUrl = `https://github.com/patrickschiller/pickermux/releases/download/${tag}/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: tag, draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: downloadUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.41.1", fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.41.1", targetVersion: version,
    assets: { [PICKERMUX_DMG_ASSET]: downloadUrl }, diskImageSha256: result.sha256,
  });
});

test("0.50.0 offers local provider presets and usage telemetry as a verified DMG update", async (t) => {
  const version = "0.50.0";
  const tag = `v${version}`;
  const value = await fixture(t, version);
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /LM Studio and Ollama local presets/u);
  assert.match(body, /\/api\/chat.*ollama serve/u);
  assert.match(body, /generation speed.*whole-request rate/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);

  const downloadUrl = `https://github.com/patrickschiller/pickermux/releases/download/${tag}/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: tag, draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: downloadUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.41.2", fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.41.2", targetVersion: version,
    assets: { [PICKERMUX_DMG_ASSET]: downloadUrl }, diskImageSha256: result.sha256,
  });
});

test("0.50.2 release notes describe the reported Ollama reasoning choices", async (t) => {
  const value = await fixture(t, "0.50.2");
  const tag = "v0.50.2";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /reported reasoning settings in Codex/u);
  assert.match(body, /native thinking setting over `\/api\/chat`/u);
  assert.match(body, /\*\*High\*\* for \*\*Thinking on \(Ollama\)\*\*/u);
  assert.match(body, /OLLAMA_GENERATION_FAILED.*OLLAMA_TOOL_OUTPUT_UNSUPPORTED.*HTTP 200/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.50.3 release notes describe Ollama follow-ups without forwarding Page data", async (t) => {
  const value = await fixture(t, "0.50.3");
  const tag = "v0.50.3";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Ollama text chats when Codex Desktop adds open or selected Page context/u);
  assert.match(body, /Page records outside the Ollama request/u);
  assert.match(body, /Actual tool history and forced tool choices remain blocked/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.51.0 offers digest-bound Ollama Direct tools as a verified DMG update", async (t) => {
  const version = "0.51.0";
  const tag = `v${version}`;
  const value = await fixture(t, version);
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Ollama 0\.40\.18 or newer for Direct tools/u);
  assert.match(body, /Certify models.*pickermux certify --model/u);
  assert.match(body, /exact local model digest over `\/api\/chat`/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);

  const downloadUrl = `https://github.com/patrickschiller/pickermux/releases/download/${tag}/${PICKERMUX_DMG_ASSET}`;
  const release = {
    tag_name: tag, draft: false, prerelease: false, body,
    assets: [{ name: PICKERMUX_DMG_ASSET, browser_download_url: downloadUrl }],
  };
  assert.deepEqual(await checkForCompanionUpdate({
    currentVersion: "0.50.3", fetchImpl: async () => Response.json(release),
  }), {
    status: "available", distribution: "dmg", currentVersion: "0.50.3", targetVersion: version,
    assets: { [PICKERMUX_DMG_ASSET]: downloadUrl }, diskImageSha256: result.sha256,
  });
});

test("0.51.1 release notes describe Ollama request compatibility and retained receipts", async (t) => {
  const value = await fixture(t, "0.51.1");
  const tag = "v0.51.1";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /larger function inventories.*existing request-size bounds/u);
  assert.match(body, /request_country.*out of Ollama requests/u);
  assert.match(body, /OLLAMA_REQUEST_UNSUPPORTED.*Direct receipts can be reused/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.52.0 release notes distinguish live Ollama estimates and reported usage", async (t) => {
  const value = await fixture(t, "0.52.0");
  const tag = "v0.52.0";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /approximate live output tokens and tokens per second/u);
  assert.match(body, /Show thinking.*while this menu is open/u);
  assert.match(body, /reported counts and measured generation speed after the request/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.52.1 release notes describe the first public Ollama release and stream fixes", async (t) => {
  const value = await fixture(t, "0.52.1");
  const tag = "v0.52.1";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /LM Studio through `\/v1`.*Ollama through native `\/api\/chat`.*`ollama serve`/u);
  assert.match(body, /reasoning controls.*Direct tool access.*Codex executes tools/u);
  assert.match(body, /Ollama activity.*approximate live output tokens and tokens per second.*Show thinking/u);
  assert.match(body, /provider-reported counts and measured generation speed/u);
  assert.match(body, /one tool call at a time.*wait for Codex to supply each result/u);
  assert.match(body, /specific Ollama stream errors.*incomplete streams/u);
  assert.match(body, /matching Direct receipts can be reused/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.52.2 release notes cover direct menu actions and Ollama certification improvements", async (t) => {
  const value = await fixture(t, "0.52.2");
  const tag = "v0.52.2";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Certify models….*Repair after a Codex update….*directly in the menu/u);
  assert.match(body, /closed empty argument schema.*Codex still receives empty arguments.*validated assistant text, tool call, and result/u);
  assert.match(body, /Update PickerMux.app and its installed backend.*certify Ollama models again/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.53.0 release notes explain sequential Ollama tools and compacted-history recovery", async (t) => {
  const value = await fixture(t, "0.53.0");
  const tag = "v0.53.0";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /optional tool calls.*validates the complete response.*gives Codex the first call/u);
  assert.match(body, /fixed diagnostic markers.*already compacted a chat.*start a new chat with Ollama/u);
  assert.match(body, /Direct certifications remain valid when the model, provider, and Codex version still match/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.53.1 release notes cover local Ollama context compaction and backend updates", async (t) => {
  const value = await fixture(t, "0.53.1");
  const tag = "v0.53.1";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /automatic context compaction on Direct-certified Ollama models.*same local model.*encrypted checkpoint/u);
  assert.match(body, /Update PickerMux\.app and its installed backend.*Existing Direct certifications remain valid/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.54.0 release notes cover the Thinking window, image certification, and tool retry", async (t) => {
  const value = await fixture(t, "0.54.0");
  const tag = "v0.54.0";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /Show thinking.*resizable window.*Dismissing the menu leaves it open/u);
  assert.match(body, /Attach PNG, JPEG, or WebP.*Ollama vision.*Certify models…/u);
  assert.match(body, /unadvertised optional Ollama tool call.*same pinned model.*before Codex receives any response/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.54.1 release notes include compaction recovery and the first public 0.54 features", async (t) => {
  const value = await fixture(t, "0.54.1");
  const tag = "v0.54.1";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /context compaction reaches its output limit.*retry once on the same certified model within the original time limit/u);
  assert.match(body, /Show thinking.*resizable window/u);
  assert.match(body, /Attach PNG, JPEG, or WebP.*Ollama vision.*Certify models/u);
  assert.match(body, /unadvertised optional Ollama tool call.*same pinned model/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.55.0 release notes include staged tool recovery and the cumulative Ollama fixes", async (t) => {
  const value = await fixture(t, "0.55.0");
  const tag = "v0.55.0";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /automatic approval review after an Ollama chat compacts.*verified summary as untrusted context/u);
  assert.match(body, /502 REVIEW_CONTENT_TYPE.*Affected actions remain blocked/u);
  assert.match(body, /unadvertised tool after thinking or short answer text.*retries once on the same certified model/u);
  assert.match(body, /context compaction at the output limit.*task handoffs between Codex chats/u);
  assert.match(body, /Show thinking.*PNG, JPEG or WebP attachments on certified local Ollama vision models/u);
  assert.match(body, /Update PickerMux\.app and its installed backend/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("0.56.0 release notes explain short Ollama turns and parser diagnostics", async (t) => {
  const value = await fixture(t, "0.56.0");
  const tag = "v0.56.0";
  const result = await prepareDmgRelease({ ...value, tag });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /skip large optional Ollama tool lists.*certification again/u);
  assert.match(body, /OLLAMA_PARSER_UNKNOWN_TOOL.*OLLAMA_PARSER_INCOMPLETE_CALL/u);
  assert.match(body, /Update PickerMux\.app and its installed backend/u);
  assert.deepEqual(await verifyDmgPublication({ directory: value.outputDirectory, tag }), result);
});

test("later publication guidance keeps the Config navigation name", async (t) => {
  const value = await fixture(t, "0.24.7");
  await prepareDmgRelease({ ...value, tag: "v0.24.7" });
  const body = await readFile(path.join(value.outputDirectory, "release-notes.md"), "utf8");
  assert.match(body, /\*\*Config → Update installed backend…\*\*/u);
  assert.doesNotMatch(body, /\*\*Settings → Update installed backend…\*\*/u);
});

test("unsigned and Apple Development builds cannot become public releases", async (t) => {
  for (const signing of ["unsigned-development", "apple-development"]) {
    const value = await fixture(t);
    value.manifest.signing = signing;
    await value.saveManifest();
    await assert.rejects(prepareDmgRelease({ ...value, tag }), /Developer ID/u);
    await assert.rejects(readdir(value.outputDirectory), { code: "ENOENT" });
  }
});

test("wrong versions, unsafe names and incomplete platform metadata fail before staging", async (t) => {
  const mutations = [
    (manifest) => { manifest.version = "1.2.2"; },
    (manifest) => { manifest.diskImage.file = "../foreign.dmg"; },
    (manifest) => { manifest.diskImage.installation = "run-installer"; },
    (manifest) => { manifest.diskImage.format = "UDRW"; },
    (manifest) => { manifest.architectures = ["arm64"]; },
    (manifest) => { manifest.backendManifestSha256 = "invalid"; },
  ];
  for (const mutate of mutations) {
    const value = await fixture(t);
    mutate(value.manifest);
    await value.saveManifest();
    await assert.rejects(prepareDmgRelease({ ...value, tag }), /DMG publication/u);
    await assert.rejects(readdir(value.outputDirectory), { code: "ENOENT" });
  }
  const value = await fixture(t);
  for (const invalidTag of ["1.2.3", "v1.2.3-beta", "v../escape"]) {
    await assert.rejects(prepareDmgRelease({ ...value, tag: invalidTag }), /DMG publication/u);
  }
});

test("tampered disk image, manifest or checksums never produce a public candidate", async (t) => {
  const mutations = [
    async (value) => writeFile(path.join(value.sourceDirectory, value.manifest.diskImage.file), "changed disk image"),
    async (value) => writeFile(path.join(value.sourceDirectory, "companion-manifest.json"), JSON.stringify({ ...value.manifest, backendManifestSha256: "d".repeat(64) })),
    async (value) => writeFile(path.join(value.sourceDirectory, "SHA256SUMS"), `${"a".repeat(64)}  ${value.manifest.diskImage.file}\n`),
  ];
  for (const mutate of mutations) {
    const value = await fixture(t);
    await mutate(value);
    await assert.rejects(prepareDmgRelease({ ...value, tag }), /DMG publication/u);
    await assert.rejects(readdir(value.outputDirectory), { code: "ENOENT" });
  }
});

test("publication refuses linked assets and preserves existing output", async (t) => {
  for (const makeLink of [symlink, link]) {
    const value = await fixture(t);
    const diskImagePath = path.join(value.sourceDirectory, value.manifest.diskImage.file);
    const foreign = path.join(value.root, "foreign.dmg");
    await writeFile(foreign, value.diskImage);
    await rm(diskImagePath);
    await makeLink(foreign, diskImagePath);
    await assert.rejects(prepareDmgRelease({ ...value, tag }));
    assert.deepEqual(await readFile(foreign), value.diskImage);
    await assert.rejects(readdir(value.outputDirectory), { code: "ENOENT" });
  }
  const value = await fixture(t);
  await mkdir(value.outputDirectory);
  await writeFile(path.join(value.outputDirectory, "contributor.txt"), "preserve me");
  await assert.rejects(prepareDmgRelease({ ...value, tag }), { code: "EEXIST" });
  assert.equal(await readFile(path.join(value.outputDirectory, "contributor.txt"), "utf8"), "preserve me");
});

test("final publication verification rejects extra assets, altered bytes and stale body records", async (t) => {
  const mutations = [
    async (value) => writeFile(path.join(value.outputDirectory, "install.sh"), "unreviewed asset"),
    async (value) => writeFile(path.join(value.outputDirectory, PICKERMUX_DMG_ASSET), "changed disk image"),
    async (value) => writeFile(path.join(value.outputDirectory, "release-notes.md"), dmgReleaseMarker({ version: "1.2.2", sha256: hash(value.diskImage) })),
    async (value) => writeFile(path.join(value.outputDirectory, "release-notes.md"), `${dmgReleaseMarker({ version, sha256: hash(value.diskImage) })}\n${dmgReleaseMarker({ version, sha256: hash(value.diskImage) })}`),
  ];
  for (const mutate of mutations) {
    const value = await fixture(t);
    await prepareDmgRelease({ ...value, tag });
    await mutate(value);
    await assert.rejects(verifyDmgPublication({ directory: value.outputDirectory, tag }));
  }
});

test("tag release workflow gates one explicit DMG on exact main, tests and protected signing", async () => {
  const workflow = await readFile(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(workflow, /run: npm run verify/u);
  assert.match(workflow, /run: swift test --package-path macos/u);
  assert.match(workflow, /runs-on: \[self-hosted, macOS, pickermux-signing\]/u);
  assert.match(workflow, /signed-dmg:\n    name: [^\n]+\n    needs: verify\n    if: vars\.PICKERMUX_SIGNING_RUNNER_ENABLED == 'true'/u);
  assert.match(workflow, /environment: companion-signing/u);
  assert.match(workflow, /scripts\/build-companion\.mjs --release/u);
  assert.match(workflow, /needs: signed-dmg/u);
  assert.match(workflow, /gh release create "\$GITHUB_REF_NAME" release-assets\/PickerMux-macos-universal\.dmg \\/u);
  assert.equal(workflow.includes("release-assets/*"), false);
  assert.equal(workflow.includes("--generate-notes"), false);
  assert.match(workflow, /git rev-parse refs\/remotes\/origin\/main/u);
  // Parse each literal run block with the shell without executing any command.
  for (const block of workflow.matchAll(/^        run: \|\n((?:          .*\n)+)/gmu)) {
    const shell = block[1].split("\n").map((line) => line.slice(10)).join("\n");
    const result = spawnSync("/bin/bash", ["-n"], { input: shell, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
});
