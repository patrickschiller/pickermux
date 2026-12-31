#!/usr/bin/env node

import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { PICKERMUX_DMG_ASSET, PICKERMUX_RELEASE_REPOSITORY, dmgReleaseMarker, parseDmgReleaseRecord } from "../src/companion-release.mjs";

const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/u;
const HASH = /^[a-f0-9]{64}$/u;
const ASSETS = [PICKERMUX_DMG_ASSET, "release-notes.md", "SHA256SUMS"];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const RELEASE_HIGHLIGHTS = Object.freeze({
  "0.56.0": [
    "- Short text questions can skip large optional Ollama tool lists. When the model asks for tools, PickerMux checks its certification again and resends the complete list within the same timeout.",
    "- Known Ollama parser failures now show `OLLAMA_PARSER_UNKNOWN_TOOL` or `OLLAMA_PARSER_INCOMPLETE_CALL`. An unknown tool can trigger one retry before visible output on optional tool requests.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
    "- The native automatic reviewer can still fail with `502 REVIEW_CONTENT_TYPE` after compaction. Affected actions remain blocked.",
  ],
  "0.55.0": [
    "- Fix checkpoint validation for Codex automatic approval review after an Ollama chat compacts. The native reviewer receives the verified summary as untrusted context.",
    "- The native reviewer can still fail with `502 REVIEW_CONTENT_TYPE` before issuing a decision. Affected actions remain blocked.",
    "- Continue an optional Ollama tool request when the first attempt chooses an unadvertised tool after thinking or short answer text. PickerMux retries once on the same certified model and keeps the local Thinking window live.",
    "- Includes the earlier fixes for context compaction at the output limit and for task handoffs between Codex chats after compaction.",
    "- The cumulative installer includes the separate **Show thinking** window, stable menu layout and PNG, JPEG or WebP attachments on certified local Ollama vision models.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
  ],
  "0.54.4": [
    "- Continue an optional Ollama tool request when the model produces short answer text before selecting an unadvertised tool. PickerMux retries once on the same certified model and keeps the local Thinking window live.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
  ],
  "0.54.3": [
    "- Keep the optional Ollama tool retry available after a stream starts with thinking-only or empty frames. The PickerMux Thinking window stays live during generation.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
  ],
  "0.54.2": [
    "- Continue an Ollama chat when Codex delivers a task from another chat, including after automatic context compaction.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
  ],
  "0.54.1": [
    "- Continue long Ollama chats when context compaction reaches its output limit. PickerMux gives the summary more room and can retry once on the same certified model within the original time limit.",
    "- Open **Show thinking** in its own resizable window. Dismissing the menu leaves it open and keeps the token usage cards in place.",
    "- Attach PNG, JPEG, or WebP screenshots directly in Codex with a certified local Ollama vision model. Quit Codex and use **Certify models…** to run the image check, then reopen Codex and select that model.",
    "- Recover from an unadvertised optional Ollama tool call with one retry on the same pinned model before Codex receives any response.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
  ],
  "0.54.0": [
    "- Open **Show thinking** in its own resizable window. Dismissing the menu leaves it open and keeps the token usage cards in place.",
    "- Attach PNG, JPEG, or WebP screenshots directly in Codex with a certified local Ollama vision model. Quit Codex and use **Certify models…** to run the image check, then reopen Codex and select that model.",
    "- Recover from an unadvertised optional Ollama tool call with one retry on the same pinned model before Codex receives any response.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
  ],
  "0.53.1": [
    "- Keep long Codex tasks moving after automatic context compaction on Direct-certified Ollama models. PickerMux summarizes the conversation on the same local model and restores its encrypted checkpoint for the next turn.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
  ],
  "0.53.0": [
    "- Continue multi-step Ollama tasks when the model emits several optional tool calls. PickerMux validates the complete response, gives Codex the first call, and waits for its result before the next action.",
    "- Explain invalid Ollama calls with fixed diagnostic markers. If another model already compacted a chat, start a new chat with Ollama or continue with the original model.",
    "- Update PickerMux.app and its installed backend. Existing Direct certifications remain valid when the model, provider, and Codex version still match.",
  ],
  "0.52.2": [
    "- See available actions such as **Certify models…** and **Repair after a Codex update…** directly in the menu bar panel.",
    "- Fix Ollama compatibility for functions with a closed empty argument schema. Codex still receives empty arguments. Certification replays the validated assistant text, tool call, and result at each additional reasoning level.",
    "- Update PickerMux.app and its installed backend. Fully quit Codex and certify Ollama models again to verify the new tool format.",
  ],
  "0.52.1": [
    "- Switch between LM Studio through `/v1` and local Ollama through native `/api/chat` in **Config → Local provider**. The Ollama CLI with `ollama serve` works by itself.",
    "- Select the reasoning controls reported by each Ollama model. Eligible models on Ollama 0.40.18 or newer can earn Direct tool access through **Certify models…**. Codex executes tools and owns approvals.",
    "- Follow the current request in **Ollama activity** with its phase, elapsed time, approximate live output tokens and tokens per second. Choose **Show thinking** while the menu is open to view the thinking the model streams.",
    "- Compare input and output tokens for the last request and since reset. When available, completed Ollama requests show provider-reported counts and measured generation speed.",
    "- Guide certified Ollama models to emit one tool call at a time and wait for Codex to supply each result. Report specific Ollama stream errors for multiple, unadvertised, invalid or truncated calls and incomplete streams.",
    "- Update the app and installed backend. Existing matching Direct receipts can be reused.",
  ],
  "0.52.0": [
    "- Follow the current Ollama request’s phase and elapsed time, with approximate live output tokens and tokens per second.",
    "- Choose **Show thinking** in **Ollama activity** to display the thinking Ollama supplies while this menu is open.",
    "- Use **Token usage** for Ollama’s reported counts and measured generation speed after the request. Update the app and installed backend for live activity.",
  ],
  "0.51.1": [
    "- Accept larger function inventories on certified Ollama routes within the existing request-size bounds.",
    "- Accept valid Codex `request_country` metadata and leave it out of Ollama requests.",
    "- Clarify `OLLAMA_REQUEST_UNSUPPORTED` for requests rejected before generation. Existing matching Direct receipts can be reused.",
  ],
  "0.51.0": [
    "- Certify eligible local models from Ollama 0.40.18 or newer for Direct tools in Codex.",
    "- With Codex fully quit, choose **Certify models…** or run `pickermux certify --model 'ollama/MODEL:TAG'`. Ollama certification starts only after this explicit action.",
    "- Send certified tool traffic to the exact local model digest over `/api/chat`. Codex executes tools and controls approvals.",
  ],
  "0.50.3": [
    "- Continue Ollama text chats when Codex Desktop adds open or selected Page context on a later turn.",
    "- Keep the recognized Page records outside the Ollama request. Actual tool history and forced tool choices remain blocked on text routes.",
    "- Upgrade the app and installed backend, fully quit Codex, refresh the picker, then reopen Codex.",
  ],
  "0.50.2": [
    "- Select each Ollama model’s reported reasoning settings in Codex. PickerMux sends the matching native thinking setting over `/api/chat`.",
    "- For a model with an on/off thinking control, choose **High** for **Thinking on (Ollama)**. The Ollama route supports text chat.",
    "- Distinguish `OLLAMA_GENERATION_FAILED` from `OLLAMA_TOOL_OUTPUT_UNSUPPORTED` when an Ollama response starts with HTTP 200.",
    "- Upgrade the app and its installed backend, fully quit Codex, refresh the picker, then reopen Codex.",
  ],
  "0.50.1": [
    "- Restore a verified paused PickerMux setup from Config → Local provider when its historical alias and CLI receipt are missing.",
    "- Confirm the Ollama preset to restore the local picker and activate Ollama in the same operation.",
  ],
  "0.50.0": [
    "- Review and switch between the LM Studio and Ollama local presets from PickerMux’s Config window with Codex fully closed.",
    "- Route allowlisted local Ollama text models through native `/api/chat`. Start Ollama Desktop or use the standalone `ollama serve` command.",
    "- Compare input and output token proportions and exact counts for the latest request and since reset. Ollama shows generation speed, and LM Studio shows the whole-request rate.",
    "- Upgrade both PickerMux.app and the installed backend to use the new provider and status controls.",
  ],
  "0.41.2": [
    "- Fix the immediate LM Studio `invalid_union` error for `input` when Codex 0.171 attempts to send a native `configuration_update` history item.",
    "- Publish LM Studio picker entries with request-level reasoning effort. Codex filters those control items from the outgoing copy of saved history. Matching model certifications and compaction identity remain valid.",
    "- Upgrade both PickerMux.app and the installed backend, choose **Refresh picker** with Codex fully closed, then reopen Codex and retry the same chat.",
  ],
  "0.41.1": [
    "- Raise the decoded request limit for Codex Responses and compaction to at least 32 MiB by default. Existing configurations get the new default after the installed backend is upgraded.",
    "- Configure bridge.limits.decodedResponsesBodyBytes up to 64 MiB. Incoming wire bytes and rebuilt provider requests keep their existing limits. Requests above the applicable limit still return HTTP 413.",
    "- Upgrade both PickerMux.app and the installed backend, then restart Codex and retry the affected chat.",
  ],
  "0.41.0": [
    "- Fix the menu-bar upgrade path when an older backend reports an integration conflict after Codex settings changed while PickerMux was off. Fully quit Codex, then use **Config → Update installed backend…** to open a review with the verified bundled backend.",
    "- Reactivate after explicitly reviewing a fresh preview. It lists the native model, provider or reasoning settings that PickerMux will manage again and preserves unrelated Codex settings, retained provider configuration and runtime identity, and the original uninstall baseline.",
    "- Edited historical aliases, foreign or ambiguous routing, changed ownership evidence, stale previews and pending full refresh still block activation.",
  ],
  "0.40.3": [
    "- Add fixed REVIEW_* diagnostic markers to projected native Guardian failures, distinguishing HTTP, response-format, stream and completion-validation errors without exposing upstream content or credentials.",
    "- Preserve existing validation, buffering, source authentication and approval rules. Successful native review bytes and ordinary native forwarding remain unchanged.",
    "- This is a diagnostic update: the recurring live Flint HTTP 502 is not yet diagnosed or confirmed fixed. Upgrade both app and installed backend, fully quit and reopen Codex, then retry and report only the fixed marker. Matching certifications and sealed history remain valid.",
  ],
  "0.40.2": [
    "- Fix HTTP 502 caused by rejecting known native metadata in otherwise completed Guardian review streams. Accept exactly codex.response.metadata, codex.rate_limits and responsesapi.websocket_timing before or after completion.",
    "- Preserve successful review bytes, native policy and the approval verdict. Require successful completion and retain rejection of unknown event families, errors, incomplete streams, duplicate completion and data after DONE.",
    "- Keep matching tool certifications and sealed history valid. Upgrade both app and installed backend, fully quit and reopen Codex, then retry the original approval. Regression tests establish the stream fix; the original live Flint review remains to be confirmed after the upgrade.",
  ],
  "0.40.1": [
    "- Fix the immediate LM Studio Invalid enum value failure when newer Codex clients request output.encrypted_content for native output-token replay.",
    "- Omit exactly the native encrypted-output and encrypted-reasoning include selectors on the local adapter path. Preserve logprobs, other include values, native requests, Guardian reviews and generic Responses providers.",
    "- Keep matching tool certifications and sealed compaction history valid. Upgrade the app and installed backend, then fully quit and reopen Codex; no replay-setting change or recertification is required for an unchanged certified model.",
  ],
  "0.40.0": [
    "- Fix automatic native Codex Guardian reviews after LM Studio context compaction. Recognize matching structured review markers and authenticate the parent checkpoint against its exact current external route.",
    "- Supply the authenticated summary as explicitly untrusted assistant context while preserving the native reviewer model, policy, action and allow/deny response. Codex retains approval and execution.",
    "- Buffer projected review replies within 32 MiB, validate native JSON/SSE completion, and preserve successful bytes. Redact native HTTP, JSON and SSE errors before they can enter an external parent's tool-result path.",
    "- Require current tool certification and unchanged route identity. Bound source authentication and reject stale, tampered, mixed or ambiguous checkpoints before upstream I/O; resolve no external credentials and contact no external provider for the review.",
    "- Keep ordinary model-switch rejection, other provider boundaries and native bytes without bridge checkpoints unchanged. Existing compacted history and matching tool certifications remain valid.",
    "- Automatic review sends context to OpenAI even for local task models, according to Codex's enabled review policy. This release changes no permission settings, bypasses no sandbox and guarantees no approval. After the backend upgrade, refresh the picker and fully quit and reopen Codex.",
  ],
  "0.31.2": [
    "- Give certified external models targeted sandbox-recovery guidance, including macOS CoreSimulatorService and simdiskimaged failures. Check the execution context before treating installed tools or services as unavailable.",
    "- When the supplied exec_command schema and current policy permit escalation, ask Codex to approve the same narrowly scoped command with sandbox_permissions=\"require_escalated\" and a brief justification. Respect denied or unavailable approval and check that commands with possible side effects are safe to retry.",
    "- Preserve existing model instructions, native models, text-only profiles, tool certification, and compacted-history identity. This guidance grants no permissions, disables no sandbox, changes no approval policy, and guarantees no model decision.",
    "- After upgrading the bundled backend, refresh the picker and fully quit and reopen Codex to load the guidance. Matching tool certifications remain valid; users may still need to approve individual commands in Codex.",
  ],
  "0.20.0": [
    "- View each external provider's input, output and total tokens in the menu-bar panel.",
    "- Compare the last finalized request with cumulative reported usage **since bridge start**. Totals reset when the bridge restarts.",
    "- Count ordinary model requests and context compaction observed through PickerMux. Native Codex inference, native web search and marked certification requests are excluded.",
    "- Show unavailable or incomplete usage when a provider omits counts, a stream is interrupted or usage cannot be safely observed. Missing counts are never treated as zero.",
    "- Keep token counters in bridge memory; no prompts, response text, credentials or request identifiers are persisted for this feature.",
  ],
  "0.20.1": [
    "- Fix the collapsed menu-bar viewport that could hide controls and token values after upgrading to 0.20.0.",
    "- Keep menu content in a fixed 400-by-600-point panel with vertical scrolling so provider totals, installation details and available actions remain reachable.",
    "- Preserve the existing per-provider last-request and since-bridge-start token counts; this patch changes the menu layout.",
  ],
  "0.22.0": [
    "- Use a compact 320-point macOS menu with vertically stacked token summaries, direct Refresh picker, Open Codex, Check status and Check installation actions, specific feedback, and a persistent Settings, Help and Quit footer.",
    "- Keep per-provider input, output and total usage across bridge restarts, refreshes and backend upgrades. Show cumulative reported usage **since reset** and retain the last model request.",
    "- Add **Settings → Token usage → Reset accumulated counts…** to clear cumulative counts explicitly while retaining the last model request.",
    "- Save validated provider usage in private local storage; prompts, response text, credentials, endpoints and request identifiers remain excluded.",
    "- Fix a false Integration needs review conflict caused by one valid Codex service_tier setting inside PickerMux's marked root block, while retaining receipt verification and preserving the setting.",
    "- Explain Reconnecting in historical chats after deactivation or uninstall: fully restart Codex and review the saved chat provider. Changing the selected model can leave an existing chat on model_bridge; saved chat providers are unchanged.",
    "- Add experimental GPT-Live WebRTC bootstrap support for the reviewed POST /v1/live request. OpenAI receives voice audio and conversation context; delegated tasks retain the selected Responses model, including certified local models. A compatible Codex client, native account and voice access, and target-Mac voice acceptance are required; bridge WebSocket upgrades remain unsupported.",
  ],
  "0.22.1": [
    "- Clarify the reviewed internet tool description for local models: identify Codex web.run, call the advertised function alias, and open a source URL directly with open.ref_id.",
    "- Explain that open and find are parameters of the internet tool, and guide tool discovery to find and load a needed tool before declaring it unavailable.",
    "- Preserve original discovery instructions, function identities, tool schemas, certification requirements, search settings, and native routing.",
    "- Verify alias translation and direct-URL calls with offline regression tests. Improved model decisions and factual accuracy still require live validation.",
  ],
  "0.22.2": [
    "- Automatically offer the reviewed backend upgrade after replacing the app, once PickerMux is enabled, the installed backend is verified and older, Codex is fully closed, and the installation is ready. One confirmation starts the existing upgrade transaction.",
    "- Show app and backend versions near the top of the menu, with a direct Settings action. Waiting for Codex to close does not consume the offer; cancellation or failure suppresses repeated automatic offers for the same version pair during that app session. Settings remains available for manual retry.",
    "- Revalidate active integration before the preview, before the review, and after confirmation. The automatic path never enables an inactive integration or quits Codex; provider settings, exact certification, ownership checks and rollback remain in the existing backend transaction.",
    "- Add a [36-second English explainer](https://github.com/patrickschiller/pickermux/blob/v0.22.2/README.md) with an inline GIF and downloadable MP4, using synthetic examples to explain model routing and certified web tools.",
    "- Offline regression tests cover the new review flow, cancellation, changing state and failed apply. The maintainer reported target-Mac acceptance for app startup, cancellation, manual retry and a confirmed backend upgrade to 0.22.2 with provider settings preserved.",
  ],
  "0.24.5": [
    "- Rename the companion's Settings window to **Config** and move Check status, Check installation and Installation details there, while keeping general token usage, Refresh picker and Open Codex in the compact menu.",
    "- Add **Full refresh…** to Config. It uses the existing receipt-bound recovery with fresh consent, graceful Codex quits, resumable checkpoints and transactional reactivation; it cannot select a provider, model, executable or path or bypass ownership checks.",
    "- Keep general provider token usage and validated performance visible, including **LM Studio**, while omitting provider ID `kolibri` from companion usage and performance rows. The backend's bounded private Kolibri telemetry remains intact and cannot affect routing or lifecycle authority.",
  ],
  "0.24.6": [
    "- Fix the upgrade case where an intentionally valid `providers: []` service configuration was preserved: PickerMux remained native-only, so external models could not appear in the Codex model picker and the menu had no provider usage to show.",
    "- For that exact native-only state, add Config → **Enable LM Studio models…** with a redacted preview, the explicit **Enable LM Studio** confirmation and the receipt-active bundled default. Setup requires Codex fully closed and a loaded LM Studio model, preserves bridge settings, user settings and historical chats, never overwrites an external-provider configuration, and uses transactional activation and rollback.",
    "- Keep **Full refresh…** and **Reset accumulated counts…** visible in Config with a reason when disabled, use one divider above the Config/Help/Quit footer, and show **Output speed** only for a validated provider-specific measurement.",
  ],
  "0.30.0": [
    "- Rename Settings to **Config** and consolidate status checks, installation details, updates and token reset there. Keep one footer divider and general LM Studio usage in the compact menu; provider ID `kolibri` remains hidden from usage rows.",
    "- Add **Config → Full refresh…** through the confirmed recovery transaction, and **Enable LM Studio models…** for an explicitly native-only installation. Existing provider configurations are preserved and failure retains recoverable prior state.",
    "- Include the experimental Apple-silicon MLX model manager and certified Kolibri function adapter from the local 0.23.x/0.24.x milestones. Profiles bind model files, runtime, tools and context; reasoning, media and compaction remain unsupported on MLX routes.",
    "- Remove the redundant **Complete PickerMux setup** action and **Complete Codex setup…** guidance from the compact menu once PickerMux is running. Setup, backend update and recovery controls remain available in **Config** when verified state requires them.",
    "- Fix **Config → Token usage → Reset accumulated counts…** so it becomes actionable again when the verified installed backend authorizes `usage-reset`. Reset remains explicitly confirmed and retains the last model request.",
    "- Keep token-reset authority bound to the receipt-validated installed backend. A bundled fallback may present validated usage but cannot mutate another installed distribution or weaken lifecycle ownership checks.",
    "- Shorten all READMEs and update the menu image from the current native view with synthetic usage. The maintainer tested the 0.30.0 candidate and approved publication.",
  ],
  "0.31.0": [
    "- Add `certify --direct-only` to run all seven base requests and eight required gates while skipping only optional Efficient Fidelity. A fresh Direct pass replaces prior tool-search authority; failed base probes still grant no tools.",
    "- Test LM Studio tool-result consumption with complete Codex-style replay, one continuation rule established before the function call, and a fresh marker supplied only in the tool result. Exact answers and valid invocation identities remain mandatory; unsupported replay content is rejected.",
    "- Give LM Studio models with measured mandatory reasoning, including Flint, a bounded 2,048-token output budget in every base probe. Keep existing deadlines, strict response checks and other provider budgets.",
    "- Replace repeated-token LM Studio long-context padding with varied numbered records. The same provider-reported minimum input-token count and exact final answer remain required.",
    "- Require recertification of older LM Studio receipts under the revised probe fingerprint. Store schema 1 and pending recovery state remain readable; other provider fingerprints are unchanged.",
  ],
  "0.31.1": [
    "- Fix remote context-compaction failures on LM Studio models with mandatory reasoning, including Flint. Reserve up to 32,768 output tokens for reasoning and the visible summary only when the exact route declares known positive reasoning efforts; optional or unknown profiles retain the 2,048-token ceiling and all budgets remain bounded by loaded context.",
    "- Repeat the trusted fixed summary instruction after the complete quoted JSON transcript. Explicitly retain the active user request and exact answer-format constraints for continuation, without fulfilling the transcript's last request or turning transcript text into instructions.",
    "- Keep one summary request with no tool authority, unchanged response and visible-summary size limits, and strict completion checks. Invalid or incomplete summaries preserve the prior history; no automatic retries or partial-history replacement are added.",
    "- Preserve matching tool certifications: this patch changes no certification fingerprint or model configuration and requires no recertification of an unchanged model. Tool certification does not itself test compaction.",
    "- Validate a large synthetic full-replay summary, authenticated compaction SSE output, and same-model continuation with the exact expected marker. This isolated fixture does not upgrade the active installation or replay the original private chat; summary quality and latency still depend on the model.",
  ],
});

function fail() {
  throw new Error("DMG publication requires an intact, Developer ID signed and notarized build of the exact release version.");
}

function tagVersion(tag) {
  const version = typeof tag === "string" ? tag.slice(1) : "";
  if (tag !== `v${version}` || !VERSION.test(version)) fail();
  return version;
}

function versionAtLeast(version, minimum) {
  const currentParts = version.split(".").map(Number);
  const minimumParts = minimum.split(".").map(Number);
  for (let index = 0; index < currentParts.length; index += 1) {
    if (currentParts[index] !== minimumParts[index]) return currentParts[index] > minimumParts[index];
  }
  return true;
}

async function regularDirectory(directory) {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) fail();
}

async function readRegular(file, maximum) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.nlink !== 1 || before.size > maximum || before.size < 0) fail();
    const contents = await handle.readFile();
    const after = await handle.stat();
    if (contents.length !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) fail();
    return contents;
  } finally {
    await handle.close();
  }
}

function checksums(bytes) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const result = new Map();
  for (const line of text.trimEnd().split("\n")) {
    const match = /^([a-f0-9]{64})  ([A-Za-z0-9._-]{1,120})$/u.exec(line);
    if (!match || result.has(match[2])) fail();
    result.set(match[2], match[1]);
  }
  return result;
}

export async function prepareDmgRelease({ sourceDirectory, outputDirectory, tag }) {
  const version = tagVersion(tag);
  const source = path.resolve(sourceDirectory);
  const output = path.resolve(outputDirectory);
  await regularDirectory(source);
  const manifestBytes = await readRegular(path.join(source, "companion-manifest.json"), 256 * 1024);
  let manifest;
  try { manifest = JSON.parse(manifestBytes); } catch { fail(); }
  const versionedName = `PickerMux-v${version}-macos-universal.dmg`;
  const archiveName = `PickerMux-v${version}-macos-universal.tar.gz`;
  if (manifest?.schemaVersion !== 1 || manifest.product !== "pickermux-companion" || manifest.version !== version ||
    manifest.minimumMacOS !== "13.0" || !Array.isArray(manifest.architectures) || manifest.architectures.join(",") !== "arm64,x86_64" ||
    manifest.signing !== "developer-id-notarized" || !HASH.test(manifest.backendManifestSha256 ?? "") ||
    manifest.archive !== archiveName || !HASH.test(manifest.archiveSha256 ?? "") ||
    manifest.diskImage?.file !== versionedName || !HASH.test(manifest.diskImage.sha256 ?? "") ||
    manifest.diskImage.format !== "UDZO" || manifest.diskImage.filesystem !== "HFS+" || manifest.diskImage.installation !== "drag-to-applications") fail();
  const sums = checksums(await readRegular(path.join(source, "SHA256SUMS"), 4096));
  if (sums.size !== 3 || sums.get(versionedName) !== manifest.diskImage.sha256 ||
    sums.get(archiveName) !== manifest.archiveSha256 || sums.get("companion-manifest.json") !== hash(manifestBytes)) fail();
  const diskImage = await readRegular(path.join(source, versionedName), 256 * 1024 * 1024);
  const sha256 = hash(diskImage);
  if (sha256 !== manifest.diskImage.sha256) fail();
  const highlights = RELEASE_HIGHLIGHTS[version];
  const upgradeInstructions = version === "0.22.2" ?
    "Keep Codex fully quit and your provider models available. For an active, verified installation with an older backend, the app automatically offers a review; confirm **Update backend** to apply it. You can also choose **Settings → Update installed backend…** to review or retry the upgrade. " :
    versionAtLeast(version, "0.24.5") ?
      "Keep Codex fully quit and your provider models available, then choose **Config → Update installed backend…** when offered to review and apply the bundled backend upgrade. " :
    "Keep Codex fully quit and your provider models available, then choose **Settings → Update installed backend…** when offered to review and apply the bundled backend upgrade. ";
  const notes = `PickerMux ${tag} is distributed as one universal macOS DMG.\n\n` +
    (highlights ? `Changes in ${tag}:\n\n${highlights.join("\n")}\n\n` : "") +
    `Download **${PICKERMUX_DMG_ASSET}**, open it, and drag PickerMux into Applications. ` +
    `For a first installation, eject the disk image, open PickerMux from Applications and enable **Use PickerMux in Codex** to install the bundled backend. ` +
    `Keep Codex fully quit and your provider models available during setup.\n\n` +
    `Requires macOS 13 or newer and Node.js 22.15 or newer. Supports Apple silicon and Intel. ` +
    `The app and disk image are Developer ID signed, notarized and stapled.\n\n` +
    `Existing users quit PickerMux, replace the app in Applications, eject the disk image and reopen PickerMux from Applications. ` +
    upgradeInstructions +
    `Custom provider settings are preserved.\n\n` +
    `[App guide](${PICKERMUX_RELEASE_REPOSITORY}/blob/${tag}/README.md) · ` +
    `[Technical guide](${PICKERMUX_RELEASE_REPOSITORY}/blob/${tag}/docs/TECHNICAL_GUIDE.md)\n\n` +
    `SHA-256:\n\n\`\`\`text\n${sha256}  ${PICKERMUX_DMG_ASSET}\n\`\`\`\n\n` +
    `${dmgReleaseMarker({ version, sha256 })}\n\n` +
    `PickerMux is an unofficial community project, unaffiliated with OpenAI, Codex or LM Studio.\n`;
  // A fresh directory is the commit boundary. Never replace a candidate that
  // another release run or a contributor has already created.
  await mkdir(output, { mode: 0o700 });
  // Failed candidates remain unpublished. Do not recursively remove a path
  // that another local process could have replaced after directory creation.
  await writeFile(path.join(output, PICKERMUX_DMG_ASSET), diskImage, { flag: "wx", mode: 0o644 });
  await writeFile(path.join(output, "release-notes.md"), notes, { flag: "wx", mode: 0o644 });
  await writeFile(path.join(output, "SHA256SUMS"), `${sha256}  ${PICKERMUX_DMG_ASSET}\n`, { flag: "wx", mode: 0o644 });
  await verifyDmgPublication({ directory: output, tag });
  return { version, diskImage: PICKERMUX_DMG_ASSET, sha256, signing: manifest.signing };
}

export async function verifyDmgPublication({ directory, tag }) {
  const version = tagVersion(tag);
  const root = path.resolve(directory);
  await regularDirectory(root);
  const entries = (await readdir(root)).sort();
  if (entries.join("\n") !== [...ASSETS].sort().join("\n")) fail();
  const sums = checksums(await readRegular(path.join(root, "SHA256SUMS"), 4096));
  const diskImage = await readRegular(path.join(root, PICKERMUX_DMG_ASSET), 256 * 1024 * 1024);
  const sha256 = hash(diskImage);
  if (sums.size !== 1 || sums.get(PICKERMUX_DMG_ASSET) !== sha256) fail();
  const notes = new TextDecoder("utf-8", { fatal: true }).decode(await readRegular(path.join(root, "release-notes.md"), 64 * 1024));
  const record = parseDmgReleaseRecord(notes, { version, file: PICKERMUX_DMG_ASSET });
  if (record.sha256 !== sha256) fail();
  return { version, diskImage: PICKERMUX_DMG_ASSET, sha256, signing: record.signing };
}

async function main(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    if (!["--source", "--output", "--tag", "--verify"].includes(key) || options[key] !== undefined || !argv[index + 1]) fail();
    options[key] = argv[index + 1];
  }
  const verify = options["--verify"];
  if (verify ? options["--source"] || options["--output"] : !options["--source"] || !options["--output"]) fail();
  const result = verify
    ? await verifyDmgPublication({ directory: verify, tag: options["--tag"] })
    : await prepareDmgRelease({ sourceDirectory: options["--source"], outputDirectory: options["--output"], tag: options["--tag"] });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(() => {
    process.stderr.write("prepare-dmg-release: DMG release validation failed; nothing can be published.\n");
    process.exitCode = 1;
  });
}
