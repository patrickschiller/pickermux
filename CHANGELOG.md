# Changelog

All notable changes to PickerMux will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The 0.9.x entries describe local companion development builds. Their features
are included in the first public companion release, 0.10.0; they were not
published as GitHub Releases.

The 0.23.x and 0.24.x entries are local milestones included in the public
0.30.0 release; they were not published separately.

The entries from 0.42.0 through 0.52.0 are local milestones included in the
public 0.52.1 release.

## [Unreleased]

## [0.56.0] - 2026-12-31

### Changed

- Let Direct-certified Ollama models answer short text questions without
  first processing a large optional tool inventory. When the model requests
  tools, recheck its receipt and runtime before restoring the complete list.
  The extra generation shares the original deadline.

### Fixed

- Distinguish an unknown tool name and an unfinished call reported by
  Ollama's parser from generic generation failures. Retry an unknown
  optional tool once before any visible output. Keep provider text private.

## [0.55.0] - 2026-12-07

### Fixed

- Let Codex's native automatic reviewer read an authenticated Ollama
  checkpoint from its original, currently certified route. The reviewer
  receives the summary as untrusted context and decides whether to approve
  the requested action.
- Retry an optional Ollama tool request once on the same certified model when
  the first attempt selects an unadvertised tool after thinking or short
  answer text. PickerMux holds up to 64 KiB of provisional text before
  publishing and keeps the local Thinking window live.
- Include the earlier Ollama context compaction recovery and Codex
  chat-to-chat task handoff fixes in the same installer.

### Documentation

- Document how to resume on the same certified model at a lower Thinking
  level after an ordinary request reaches the configured total timeout.

### Known issues

- After a sealed Ollama checkpoint passes validation, a live Codex native
  approval review can still fail with `502 REVIEW_CONTENT_TYPE` before issuing
  a decision. Affected actions remain blocked.

## [0.54.4] - 2026-12-07

This version was deployed for local validation. Its changes ship publicly in 0.55.0.

### Fixed

- Keep the optional Ollama tool retry available when a model starts with
  short answer text and selects an unadvertised tool later in the same
  stream. PickerMux validates the reply before releasing that text.

## [0.54.3] - 2026-12-07

This version was deployed for local validation. Its changes ship publicly in 0.55.0.

### Fixed

- Keep the optional Ollama tool retry available after thinking-only or empty
  stream frames. The Thinking window continues to show live progress.

## [0.54.2] - 2026-12-06

### Fixed

- Resume Ollama chats when Codex delivers a task from another chat, including
  after context compaction. PickerMux forwards the task text as attributed
  context and keeps the routing IDs inside the bridge.

## [0.54.1] - 2026-12-06

### Fixed

- Give long Ollama summaries more room and use the lowest available
  thinking setting. Retry a validated output-limit failure once with the
  same certified model and a larger bounded budget when available.

## [0.54.0] - 2026-12-06

The 0.54.0 candidate was tested locally. Its changes ship publicly in 0.54.1.

### Added

- Accept Codex image attachments on locally certified Ollama vision models.
  The image check runs independently of Direct tool certification.

### Fixed

- Open Ollama’s **Show thinking** display in a separate window that stays
  enabled after the menu closes. Keep the menu’s activity area compact as
  Ollama starts streaming so the token usage cards stay in place.
- Retry an ordinary Direct-certified Ollama request once when the model
  selects a function outside its current tool list before Codex receives
  any response. The retry uses the same pinned model and tool inventory.

## [0.53.1] - 2026-12-05

### Fixed

- Let long Codex tasks on Direct-certified Ollama models continue after V2
  context compaction. PickerMux requests a bounded local summary without
  tools and accepts the authenticated checkpoint on its original route.
  Existing matching Direct certifications remain valid.

## [0.53.0] - 2026-12-05

### Fixed

- Keep multi-step Ollama tasks moving when the model emits several optional
  calls at once. PickerMux validates the complete response, gives Codex the
  first call, and lets the model decide the next action after its result.
- Report fixed diagnostic markers for invalid Ollama tool calls. Required
  tool calls and certification probes still reject additional calls.
- Explain how to resume when a chat carries an encrypted checkpoint from
  another model and the user switches to Ollama.

## [0.52.2] - 2026-12-05

### Changed

- Show available actions such as **Certify models…** and **Repair after a
  Codex update…** directly in the menu bar panel.

### Fixed

- Encode closed, argumentless functions with a checked Ollama-only field.
  Codex still receives an empty argument object. Preserve the streamed
  assistant text when checking how each reasoning level uses its tool result.
  Run Ollama Direct certification again after updating the backend.

## [0.52.1] - 2026-11-30

The first public release with local Ollama support includes the native
`/api/chat` adapter, separate LM Studio and Ollama presets, model-specific
reasoning settings, Direct tool certification, and the Ollama live activity
panel with token counts, generation speed, and optional thinking text.

### Fixed

- Guide certified Ollama models to return one tool call at a time and wait for
  Codex to supply its result before requesting another.
- Report specific errors for multiple, unadvertised, invalid, or truncated
  tool calls and for an incomplete Ollama stream. Existing matching Direct
  receipts remain usable.

## 0.52.0 - 2026-11-30

### Added

- See the current Ollama request’s phase, elapsed time, and approximate output
  count and rate in **Ollama activity**. **Token usage** shows Ollama’s reported
  counts and generation speed after the request finishes.
- Turn on **Show thinking** in the open menu to see the thinking text Ollama
  supplies. PickerMux clears the bounded view when the request ends or the
  menu closes and keeps thinking text out of saved usage and diagnostics.

## 0.51.1 - 2026-11-30

### Fixed

- Accept larger Codex function inventories on certified Ollama routes
  within the existing request-size bounds. Function validation still
  applies.
- Accept valid Codex `request_country` metadata and omit it from Ollama
  requests. Clarify that `OLLAMA_REQUEST_UNSUPPORTED` describes a rejected
  request. Matching tool certifications remain valid.

## 0.51.0 - 2026-11-30

### Added

- Certify eligible local models from Ollama 0.40.18 or newer for Direct
  tools in Codex. Use **Certify models…** or certify an exact model slug
  from the CLI. Ollama setup and provider switching leave certification to
  this explicit step.
- Bind Ollama tool requests to the tested model digest, server version,
  endpoint, context, reasoning profile, and Codex version. Codex runs and
  approves the requested tools. Ollama handles tool calls through native
  `/api/chat`.

## 0.50.3 - 2026-11-30

### Fixed

- Let an Ollama text chat continue when Codex Desktop adds its open or
  selected Page context on a later turn. PickerMux drops the recognized
  Page records before routing to Ollama and continues to reject actual
  tool history and forced tool choices.

## 0.50.2 - 2026-11-28

### Added

- Let Codex select the reasoning options reported by each allowlisted Ollama
  model. Named levels go to `/api/chat` as their Ollama values. For a model
  with an on/off control, **High** means **Thinking on (Ollama)**. The route
  continues to support text chat.

### Changed

- Report fixed diagnostic codes for Ollama generation failures and tool
  output on a text-only route, including responses that begin with HTTP 200.

## 0.50.1 - 2026-11-28

### Fixed

- Let **Config → Local provider** recover an eligible paused setup and switch
  directly to the selected preset when the inert historical provider table and
  installed CLI distribution are missing. The review verifies retained
  ownership, preserves unrelated Codex settings and the original restoration
  backup, and can adopt a verified canonical launcher left by PickerMux.

## 0.50.0 - 2026-11-28

### Added

- Choose the LM Studio or Ollama local provider preset from PickerMux’s
  Config window. Review and confirm the change with Codex fully closed.
- Use allowlisted Ollama models from Ollama Desktop or the command-line
  server through the native `/api/chat` endpoint. The Ollama route supports
  text chat.

### Changed

- Show input and output token proportions alongside exact counts for the
  latest request and accumulated usage. Display measured Ollama generation
  speed and LM Studio’s whole-request rate in output tokens per second.

## 0.42.0 - 2026-11-28

Development build for local setup.

### Added

- Route allowlisted local Ollama Desktop models through Ollama’s native
  `/api/chat` endpoint for text chat. Retain provider-reported input and
  output token totals and show output tokens per second from Ollama’s
  reported generation duration.

## [0.41.2] - 2026-11-25

### Fixed

- Publish LM Studio picker entries without native reasoning-effort history
  updates. Codex sends the selected effort at request level, avoiding the
  immediate `invalid_union` input error.

## [0.41.1] - 2026-11-19

### Fixed

- Accept larger decoded Codex requests on both Responses endpoints before
  model routing. The separate decoded limit defaults to at least 32 MiB
  after backend upgrades, while incoming wire and rebuilt upstream requests
  retain their existing size limits.

## [0.41.0] - 2026-11-18

### Fixed

- Let the menu-bar app review a backend upgrade when an older installed
  backend reports an integration conflict after Codex settings changed
  while PickerMux was off. The new bundled backend must verify the retained
  installation and provide a fresh preview before the user can confirm.
- Reactivate a verified switched-off installation after reviewing native
  picker settings that PickerMux will manage again. Preserve unrelated
  Codex settings, the configured providers, retained runtime identity and
  the original uninstall baseline. Ambiguous routing, changed ownership
  evidence and stale previews still block activation.

## [0.40.3] - 2026-10-27

### Changed

- Add fixed diagnostic markers to public errors for projected native Guardian
  replies. Distinguish HTTP, response-format, stream and completion-validation
  failures without exposing or persisting upstream values, headers, identifiers,
  prompts or credentials. Preserve existing acceptance and approval rules.
  The earlier generic HTTP 502 text does not identify the cause of a recurrence
  on 0.40.2; these diagnostics do not establish that the live failure is fixed.

## [0.40.2] - 2026-10-27

### Fixed

- Accept the exact native review stream metadata types `codex.response.metadata`,
  `codex.rate_limits` and `responsesapi.websocket_timing`, including metadata
  after completion. Prevent a valid Guardian response from becoming HTTP 502
  solely because it contains those events. Preserve successful bytes and require
  one completed response; metadata alone, unknown event families, reported
  errors, incomplete streams and duplicate completion still fail closed.

## [0.40.1] - 2026-10-27

### Fixed

- Remove Codex's native `output.encrypted_content` include selector before
  LM Studio validation, alongside the existing encrypted-reasoning selector.
  Prevent the immediate `Invalid enum value` failure when newer Codex clients
  enable output-token replay. Preserve other selectors, native and generic
  Responses behavior, matching certifications and sealed compaction history.

## [0.40.0] - 2026-10-27

### Added

- Support native Codex Guardian approval reviews after LM Studio context
  compaction. Recognize matching structured transport/client markers, authenticate
  one checkpoint against its exact current source route and supply the summary
  as explicitly untrusted assistant context. Codex retains its native review
  policy, action, verdict and command execution.
- Require a current tool-enabled LM Studio route, successful persistent
  certification admission and an unchanged immutable route. Bound authentication
  to 256 source candidates; reject malformed, mixed, stale, tampered or ambiguous
  state before upstream I/O. No provider credentials or external calls are used.
- Buffer projected native review replies within the existing 32 MiB response
  bound and validate completion before forwarding successful bytes unchanged.
  Redact HTTP failures, JSON error envelopes and failed/incomplete SSE replies
  before native account details can reach an external parent's tool error.

### Compatibility

- Preserve ordinary model-switch rejection, all other provider boundaries and
  native bytes without bridge state, including Guardian traffic. Keep existing
  envelopes, model hashes and matching certifications valid. Upgrade the
  installed backend, refresh the picker and fully restart Codex.
- Automatic review sends context to OpenAI even for local task models. This
  follows Codex's enabled review policy and does not enable automatic review,
  bypass the sandbox, guarantee approval or change user permission settings.

## [0.31.2] - 2026-10-27

### Added

- Add sandbox-recovery guidance to both instruction formats for certified
  external models, including reviewed MLX profiles. Explain that CoreSimulator
  connection errors can reflect sandbox restrictions and that xcrun lookup
  errors can require checking the selected developer directory.
- Direct models to request the same narrowly scoped command through Codex's
  approval mechanism only when its tool schema and current policy permit
  escalation. Respect denial and unavailable escalation; check that retries
  with possible side effects are safe. The hint grants no permission and
  changes no sandbox or approval policy.

### Compatibility

- Preserve donor policies, native models, text-only profiles, certification
  fingerprints and compacted-history identity. Refresh the picker and fully
  quit and reopen Codex after the backend upgrade to load updated guidance.
  Matching certifications remain valid. The hint cannot guarantee a model's
  decisions or remove Codex's approval requirements.

## [0.31.1] - 2026-10-27

### Fixed

- Allow up to 32,768 output tokens for LM Studio compaction summaries when the
  exact route declares only known positive reasoning efforts. The budget
  includes reasoning and visible text; other profiles retain the 2,048-token
  ceiling and all routes keep their existing context and response bounds.
  The existing validation still preserves prior history when a summary is
  reasoning-only, incomplete, empty, or otherwise invalid. The fix adds no
  retries, changes no compaction envelope or certification fingerprint, and
  requires no recertification of an unchanged model with matching tool evidence.
  Document separate compaction
  acceptance because the tool-certification matrix does not cover it.
- Repeat the trusted fixed summary instruction after the complete quoted JSON
  transcript and explicitly request retention of the active user task and exact
  answer-format constraints without fulfilling the transcript's last request.
  Keep transcript text as data, one summary call, and the existing validation;
  summary quality and latency still depend on the model.

## [0.31.0] - 2026-10-26

### Added

- Add `certify --direct-only`, with `--model` or `--all`, to run every base
  capability gate and skip only optional Efficient Fidelity probes. A complete
  base pass publishes Direct tools with complete schemas through the existing
  transaction; ordinary certification and setup retain their current behavior.

### Changed

- Revise LM Studio tool-result certification to replay the complete
  conversation, establish its continuation rule before the function call, and
  require an exact fresh marker from the matching tool result. Keep every
  capability gate and add no retries or textual tool-call interpretation.
- Give LM Studio models with measured mandatory reasoning a fixed 2,048-token
  output budget for all base probes, including text, streaming, and long
  context, so reasoning has room before the required visible answer.
- Use numbered inert records for LM Studio's long-context probe instead of
  pathological single-token repetition, while retaining the exact answer and
  the same minimum provider-reported input-token count.
- Bind the LM Studio probe revision to certification fingerprints. Earlier LM
  Studio passes require recertification after the backend upgrade; the
  version-1 store and pending recovery remain readable. Generic Responses and
  MLX probe contracts and fingerprints are unchanged.

## [0.30.0] - 2026-10-06

This release includes the changes developed in the 0.23.x and 0.24.x
milestones below, following maintainer acceptance of the 0.30.0 candidate.

### Added

- Add experimental managed MLX model profiles and certified Kolibri tools on
  Apple silicon, with immutable model/runtime identity and bounded context.
- Offer confirmed LM Studio setup for exactly native-only installations and
  a guarded **Full refresh…** action in Config.

### Changed

- Rename Settings to **Config** and consolidate diagnostics, updates, recovery,
  and token reset there. Keep one footer divider and hide Kolibri usage rows.
- Shorten all READMEs and refresh the menu image from the current SwiftUI view
  with synthetic counters.
- Remove **Complete PickerMux setup** and the **Complete Codex setup…**
  guidance from the compact menu. Setup, installed-backend updates, and their
  bounded recovery guidance remain available in Config, while the menu stays
  focused on integration state, provider usage, ordinary picker actions, and
  its Config/Help/Quit footer.

### Fixed

- Preserve native-only setup, restore live model-bound MLX certification at
  service startup, and classify reviewed MLX failures without provider text.
- Restore **Config → Token usage → Reset accumulated counts…** for a valid
  receipt-owned installation that includes PickerMux's optional MLX runtime.
  The companion now recognizes the installed copy only as the complete
  reviewed four-file inventory, mirroring the app bundle's pinned-manifest
  allowlist; it includes private regular-file bytes in the receipt-bound
  distribution digest and rejects missing, added, changed, linked, or
  group/world-accessible runtime state. A valid installed backend therefore
  remains the reset authority; the bundled fallback still cannot reset another
  installation's durable usage store.

## [0.24.6] - 2026-10-06

Local development build; no public release has been published.

### Fixed

- Fix the upgrade case in which PickerMux correctly preserved an explicit
  native-only `providers: []` service configuration, so no external models
  could appear in the Codex model picker and the menu had no provider usage to
  show. For that exact state, Config now offers **Enable LM Studio models…**.
- Bind that LM Studio setup to the receipt-active release, a redacted preview,
  the exact **Enable LM Studio** confirmation, and the existing transactional
  setup/rollback path. It requires Codex to be fully closed and LM Studio to
  have a loaded model, preserves bridge and unrelated user/chat settings, and
  never overwrites a configuration that already has an external provider.
- Keep **Full refresh…** and **Reset accumulated counts…** visible in Config
  with a specific reason when disabled, use one divider above the
  Config/Help/Quit footer, and label only a validated provider-specific
  measurement as **Output speed**.

## [0.24.5] - 2026-10-06

Local development build; no public release has been published.

### Changed

- Rename the companion's Settings window to **Config** and move **Check status**,
  **Check installation**, and **Installation details** out of the compact menu.
  General token usage, **Refresh picker**, and **Open Codex** remain directly
  visible.
- Add an explicit **Full refresh…** action to Config. It schedules the existing
  receipt-bound recovery flow with fresh consent, graceful Codex quits,
  resumable checkpoints, and transactional reactivation; it cannot choose a
  provider, model, executable, or path or bypass ownership checks.
- Keep general provider token analysis and validated performance presentation
  visible, including **LM Studio**, while omitting provider ID `kolibri` from
  companion usage and performance rows. The backend continues to collect and
  retain its bounded private Kolibri telemetry; presentation does not affect
  routing, certification, or lifecycle authority.

## [0.24.4] - 2026-10-06

Local development build; no public release has been published.

### Fixed

- Allow an explicit native-only configuration with `providers: []` through
  normal setup and doctor validation while switching external model servers.
  Empty configured providers and inconsistent discovery still fail; the
  native-only transition performs no external inference or tool certification.

## [0.24.3] - 2026-10-06

Local development build; no public release has been published.

### Fixed

- Classify recognized HTTP 502 output failures from certified, reviewed MLX
  tool routes using a bounded, complete JSON body and fixed public error codes.
  Invalid function calls remain blocked. Unknown, malformed, oversized,
  compressed and interrupted failures remain opaque; provider text is never
  relayed and no inference retry or protocol repair is introduced.

## [0.24.2] - 2026-10-06

Local development build; no public release has been published.

### Fixed

- Discover and bind live MLX model capabilities when the installed bridge starts.
  Allowlist profiles previously lost their protocol metadata during startup, so
  certification requests failed with HTTP 400 before reaching the model and the
  picker remained text-only. Current Direct/EF receipts are reevaluated against
  the exact live identity; stale catalog flags cannot preserve tool authority.

## [0.24.1] - 2026-10-06

Local development build; no public release has been published.

### Fixed

- Allow explicit MLX context windows up to 262,144 tokens within the verified
  model and tokenizer limits. The default remains 8,192; changed settings require
  a new immutable profile and fresh model-bound certification.
- Raise the Python server's request-body limit to 8 MiB for large histories,
  matching the adapter's default request bound. Rendered prompt plus reserved
  output tokens remain enforced without truncation or dropped tool results.

## [0.24.0] - 2026-10-06

Local development build; no public release has been published.

### Added

- Add strict, model-bound Kolibri function tools with complete Direct and additive
  Efficient Fidelity certification, namespace restoration, full tool-result
  replay and required-choice validation. Codex retains web, file and shell
  execution/approval; legacy MLX servers remain conservatively text-only.
- Add shell commands `mlx-load`, `mlx-prepare`, `mlx-start`, `mlx-status` and
  `mlx-stop` for immutable public HF snapshots in an isolated pinned MLX runtime.
  Managed profiles bind weights, revision, runtime, alias, context and output;
  unknown repository code is rejected, failed staging resumes safely, and an
  existing reviewed Kolibri snapshot can be imported without another download.
- Package the exact optional Python runtime in managed distributions and source-
  bound lifecycle inventories without changing older distribution digests.
- Show final MLX output generation tokens/s alongside latest and accumulated
  tokens. Timing is validated, volatile, excludes prefill/network time, and does
  not change the private usage ledger format.

## [0.23.1] - 2026-10-05

Local development build; no public release has been published.

### Fixed

- Accept reviewed Codex reasoning-summary presentation preferences on Kolibri
  text turns and omit them from the MLX request. A native `auto` summary setting
  previously rejected even a fresh text chat. The MLX catalog now disables
  reasoning-summary and mid-turn reasoning-effort controls explicitly.
- Allow Kolibri's own completed text messages to be replayed in conversation
  history, validating and removing empty probability metadata. Tools, media,
  encrypted reasoning, stored continuation and unknown schemas remain rejected.

## [0.23.0] - 2026-10-05

Local development build; no public release has been published.

### Added

- Add an experimental `mlx-chat-completions` provider for the exact pinned
  Kolibri 1 MLX 4-bit model, with a safe example configuration and isolated
  Python launcher. The provider translates reviewed text Responses requests
  and JSON/SSE replies, verifies its context limit against the launcher's
  metadata, and keeps native routing and credential isolation intact.
- Pin the Kolibri model revision, architecture/tokenizer/template/configuration
  and all nine weight digests together with the optional MLX runtime versions.
  The dedicated server exposes one alias on IPv4 loopback, enforces rendered
  prompt plus reserved output tokens, and buffers text before validation.
  This first integration has reasoning disabled and cannot grant tools, shell
  access, certification, Efficient Fidelity or context compaction.

## [0.22.2] - 2026-10-03

### Added

- Automatically offer the existing backend
  upgrade review when a newer app has a verified older installed backend,
  the integration is active, Codex is fully closed, and status confirms that
  cache, compatibility, recovery, and operation state permit the upgrade.
  One confirmation authorizes the existing pinned configuration preview/apply
  transaction, preserving provider configuration, valid certification, and
  activation rollback. The offer does not quit Codex or apply an update by itself.
- Show differing app and installed backend versions in the menu,
  with a Settings action available while Codex is running. Offer the automatic
  review once per version pair and app process; cancellation or failure leaves
  **Settings → Update installed backend…** available for a deliberate retry.
  Inactive, foreign, or unsafe integrations are not automatically activated.
- Add a 36-second English explainer to the README as a looping GIF with an MP4
  download and a reproducible vector renderer. All model names and views are
  synthetic examples of the existing routing and certified-tool architecture;
  the clip contains no captured user state and does not establish live behavior.

## [0.22.1] - 2026-10-03

### Fixed

- Clarify the reviewed web tool description for LM Studio's translated function
  names: identify canonical `web.run`, call the advertised alias, and use
  `open.ref_id` with a source URL or result ID. Explain that `open` and `find`
  are operations of that tool.
- Explain finding and loading missing tools in Efficient Fidelity's discovery
  description while preserving Codex's original description. Tool schemas,
  certification grants, and native routing remain unchanged. This guidance does
  not guarantee correct facts or successful retrieval; live acceptance is pending.

## [0.22.0] - 2026-10-02

This release includes the menu, durable usage, and configuration recovery work
prepared for the unpublished 0.21.0 candidate.

### Added

- Keep each provider's reported token usage and last model request in private
  local storage across bridge restarts, refreshes, and backend upgrades. Show
  cumulative counts as **Since reset**.
- Add **Reset accumulated counts…** under Settings → Token usage. Reset only
  cumulative counts and retain the last model request.
- Add experimental GPT-Live WebRTC bootstrap support through the exact private
  `POST /v1/live` route, fixing the missing bridge endpoint behind the local
  voice-start 404. Adapt the reviewed multipart call to the fixed native
  ChatGPT JSON endpoint and validate SDP and call IDs before returning a
  synthesized relative Location. Voice and local delegation require manual
  target-Mac validation with native account access and a compatible client.
- Keep voice-delegated tasks on the selected Responses model, including
  certified local models. Voice audio and conversation context go to OpenAI;
  native sign-in and account voice access are required. Voice grants no new
  local tool authority and bridge WebSocket upgrades remain unsupported.

### Changed

- Use a compact 320-point menu with native macOS styling, stacked Last model
  request and Since reset usage blocks, and full-width action rows. Keep
  integration state, Refresh picker, Open Codex, Check status, and Check
  installation directly accessible with specific feedback; group certification
  and recovery under More actions and show installation details below the
  primary actions. Settings, Help, and Quit appear as separate menu rows.

### Fixed

- Avoid a false **Integration needs review** conflict when one valid, unowned
  root `service_tier` string is inserted inside PickerMux's marked root block.
  Verify the original receipt digest with only that line excluded and the
  existing model/reasoning normalization; retain the line's original bytes
  through selection, migration, deactivation, suspension, and ordinary or
  native-restoring uninstall. Ambiguous settings and managed routing changes
  continue to fail closed.
- Document native-provider recovery for historical chats that keep reconnecting
  after PickerMux deactivation or removal. Correct README, companion-guide,
  technical-guide, and CLI advice that implied selecting a native model always
  migrates the saved chat provider. Clarify that `repair-chats` restores parsing
  compatibility only, and describe an explicit Codex resume with private
  backups, preserved model/effort, and version-specific compatibility limits.
  PickerMux does not automatically migrate chat providers.

### Security and compatibility

- Persist validated usage with private file permissions, atomic writes and
  ownership checks. Retain unsafe or corrupt state for review and report usage
  as unavailable without changing routing. Ordinary uninstall retains usage;
  complete removal deletes only verified owned usage state.
- Add the finite `token-usage-v2` and `token-usage-reset-v1` capabilities while
  retaining support for older memory-only usage snapshots. Native credential
  isolation and the `codex-responses-bridge/p6-v1` routing contract remain intact.
- Keep GPT-Live bootstrap credentials and native voice headers confined to the
  fixed native service; no external provider credential is resolved. Reject
  unknown request/response shapes and return only fixed redacted errors.

## [0.20.1] - 2026-10-02

### Fixed

- Give the menu-bar panel a fixed 400-by-600-point viewport with vertical
  scrolling. This fixes the collapsed scroll surface that could hide the
  controls and token values in 0.20.0. Provider token counting, routing, and
  backend lifecycle behavior remain unchanged.

## [0.20.0] - 2026-10-02

### Added

- Show provider-reported input, output, and total tokens in the menu-bar panel,
  grouped by external provider for the last model request and since bridge
  start. Include tool rounds and context summaries, mark unavailable usage and
  partial totals, and reset the in-memory counters when the bridge restarts.
- Add the finite `token-usage-v1` companion status capability while retaining
  support for older backends. Observe bounded JSON and SSE replies without
  changing provider requests or response bytes; native routes, standalone
  search, and recognized certification requests are excluded.

## [0.10.0] - 2026-10-01

### Added

- Make the macOS menu-bar app the primary installation and distribution: a
  universal DMG with the pinned CLI/backend bundled inside the app.
- Add one-switch Codex activation, visible status, provider-model certification,
  reviewed recovery after Codex updates, optional login startup and notifications,
  full removal with native picker restoration, and app/menu-bar icons.
- Add DMG update discovery and an explicit app-bundled backend upgrade that
  preserves installed provider settings through the existing setup transaction.
- Replace the long README with a concise app guide, side-by-side app/picker
  images, a direct DMG download link and a separate technical guide.

### Changed

- Publish only the DMG as a release asset. Keep verification metadata internal
  and publish the DMG SHA-256 in release notes. Production signing and
  notarization remain mandatory.

### Fixed

- Explain disabled companion removal using its actual status. An absent
  integration and CLI now show that only the app remains to be deleted, rather
  than incorrectly requesting an older CLI update. Partial or unverified
  installations remain blocked and are not labelled removed.

## [0.9.6] - 2026-10-01

### Fixed

- Correct companion removal when login startup has never been registered or
  was already removed. Await macOS unregister completion, recognize only its
  documented already-absent response, and verify registration before purge.
- Keep removal blocked on real login-service errors or a still-registered
  service, and distinguish that failure from removal of the integration/CLI.
- Add an explicit local Apple Development signing mode with full bundle and
  mounted-DMG signature checks; production releases still require Developer ID
  signing and notarization.

## [0.9.5] - 2026-10-01

### Added

- Add **Remove PickerMux completely…** in companion Settings with a fresh
  removal preview and explicit consent to remove the integration, runtime,
  CLI, certifications, verified backups and registered provider credentials.
- Add `uninstall --purge --restore-native` to restore native Codex defaults
  without reactivating a former Ollama gateway. Default uninstall behavior
  still restores the previous configuration.
- Disable companion login startup before removal, clear only app-owned
  preferences and notifications after success, and stop queued/background
  actions. The final screen explains how to quit and remove the app in Finder.

### Security

- Validate the native configuration plan before irreversible provider
  credential deletion, revalidate ownership at commit, and retain existing
  inventory, lock, rollback and exact-cleanup guards. Native authentication,
  account model cache, chats and unrelated settings are preserved; an inert
  provider alias keeps historical chats readable.
- Keep complete removal restricted to the receipt-owned installed backend;
  older or unverified CLI versions cannot silently use the bundled setup
  backend for removal.

## [0.9.4] - 2026-10-01

### Changed

- Describe PickerMux as a bridge from Codex Desktop to local and remote
  compatible Responses providers in the README, package metadata, and companion.
- Document the existing provider kinds, allowlist requirements, and model-bound
  certification. Identify LM Studio as the first-install default with specific
  loaded-model discovery, Efficient Fidelity, and local compaction adapters.
- Generalize setup and certification copy to available configured-provider
  models. Provider support, routing, credentials, and certification gates are
  unchanged.

## [0.9.3] - 2026-10-01

### Fixed

- Use larger 14-point text for the companion's primary content and controls,
  widen its panel, and show setup errors with readable contrast.
- Distinguish refused connections, timeouts, denied network access, provider
  authentication and invalid discovery responses during setup. Unknown failures
  no longer misleadingly instruct users to start their model server.
- Identify a failed setup message as the last attempt rather than current
  provider status; status polling does not test provider connectivity.

## [0.9.2] - 2026-10-01

### Added

- Add an original monochrome menu-bar template symbol with standard/Retina
  representations and light/dark appearance tinting.

### Fixed

- Queue manual status checks behind active polling/actions and always show
  their progress and completion time, including unchanged results.
- Open Settings and Help in persistent native windows instead of dispatching
  them from the transient menu panel; use asynchronous confirmation windows
  for recovery, additional certification and updates.
- Put the small Codex switch first and install/reactivate automatically from
  explicit toggle intent, retaining fresh status, preview-token and backend
  ownership checks. Show busy/elapsed-time feedback and actionable failures.
- Move update checks, update results and version information into Settings.

## [0.9.1] - 2026-10-01

### Added

- Add a prominent Codex integration toggle with reviewed first installation,
  receipt-bound reactivation and confirmed deactivation that retains private
  settings, certifications and backups. Keep historical chats readable while
  inactive, and collapse advanced setup details in the companion panel.
- Add an original macOS app icon and native iconset/ICNS compilation in the
  universal app and DMG builder.

### Fixed

- Show first-install state instead of treating an absent compatibility
  manifest as a detected Codex update. Return actionable setup errors for
  unavailable providers, missing loaded models and stale native account cache.
- Require the explicit toggle capability before selecting an installed
  companion backend. Use reviewed bundled setup to upgrade older backends,
  and keep immutable 0.9.0 contents intact in their version directory.

## [0.9.0] - 2026-10-01

### Added

- Add a native macOS 13+ menu-bar companion for installation status, picker
  refresh, Codex opening, explicitly confirmed update recovery, live model
  certification, configuration previews, and PickerMux update checks.
- Add `pickermux companion status` and `pickermux companion run` with a
  versioned, bounded JSON protocol. Partial status and fixed error codes omit
  credentials, capability addresses, account/model identities, and raw logs.
- Include a manifest-verified backend in the app for read-only inspection and
  explicit setup when the installed CLI is absent or predates the protocol.
  Other mutations require the active receipt-owned CLI.
- Add an opt-in refresh after Codex closes, opt-in status notifications, and
  optional login startup through macOS Service Management. Recovery,
  certification, configuration switches, and updates remain user-started.
- Add a universal Apple-silicon/Intel app build with separate unsigned
  development and Developer ID/notarized release paths. A protected signing
  workflow retains reviewed release artifacts rather than publishing them
  automatically.
- Package the companion as a versioned DMG with an Applications shortcut for
  drag-to-install, alongside the existing archive. Both assets are bound by
  the release manifest and checksums; release mode signs, notarizes, staples,
  and verifies the app and disk image before retaining them for review.
- Verify fixed-origin release assets, checksums, the embedded manifest, and
  each archive file before executing an update through the existing setup
  transaction. CLI updates retain the existing rollback and incomplete
  certification boundaries.

### Changed

- Retain the explicit `model_bridge` provider and its HTTP/SSE and zero-retry
  controls. The root-only built-in-provider mode remains blocked because its
  transport defaults do not satisfy the required contract.
- Canonicalize only receipt-owned provider configuration while preserving
  user bytes and line endings. A confirmed preview token binds an Ollama or
  other gateway replacement to the inspected configuration; verified backups,
  concurrent-edit checks, rollback, and later uninstall preserve the previous
  integration and historical chat compatibility.
- Preserve configuration ownership receipts during full refresh and use
  temporary native configuration instead of reinstating a previous gateway.
  Edited suspension state blocks reactivation; a valid checkpoint resumes only
  after renewed confirmation.

### Fixed

- Keep retry, help, settings, and quit controls accessible when companion
  status fails. Node.js guidance also covers an installed runtime that cannot
  be validated, while bridge actions continue to require authoritative status.
- Accept the standard administrator-group-writable Homebrew `bin` and
  `Cellar` directories for a validated Node.js executable instead of reporting
  a missing runtime. Other ownership, ancestor, link, and world-write checks
  remain enforced.
- Show the regular installer first in the README's installation section and
  move the repair-only `--repair-chats` command into its own subsection.

The maintainer confirmed the 0.8.3 live baseline. The new companion's real
macOS Apple-event/TCC, recovery, login-start, and signed-release acceptance
remain separate checks; signing and notarization are not established by an
unsigned development build. See [the companion guide](docs/MACOS_COMPANION.md).

## [0.8.3] - 2026-09-30

### Fixed

- Validate the exact-version Codex account cache before external-provider
  discovery or credential resolution during catalog construction. A failed
  managed build preserves the existing catalog and reports `refresh --full`
  recovery, including the managed-configuration review requirement.
- Accept `refresh --FULL` as an alias for `refresh --full`, retaining the same
  interactive confirmation and option restrictions. Cover patch-update cache
  recovery and refusal to reactivate with an older cache in offline tests.
- Explain that a refused uninstall retains the integration and requires
  review before `--force`. Successful uninstall now explicitly asks for a full
  Codex restart and native-model selection in historical PickerMux chats;
  their retained compatibility provider cannot serve new turns.

See the [release notes](docs/RELEASE_NOTES_0.8.3.md) for update recovery and
validation limits.

## [0.8.2] - 2026-09-29

### Added

- Add `pickermux repair-chats [--json]` for historical chats that cannot load
  after an older uninstall removed `model_bridge`. The command restores only
  the inert compatibility table, requires Codex Desktop to be closed, is
  idempotent, and refuses installed or ambiguous configuration state.
- Add a verified release-installer recovery mode, `install.sh --repair-chats`,
  that runs the repair from the checked payload without setup. It works when
  the installed CLI lacks the new command or a stale account model cache blocks
  setup.

### Fixed

- Preserve the inert historical `model_bridge` provider table during normal
  uninstall and `uninstall --remove-cli` for the canonical `model_bridge`
  integration, as full purge already did. Old chats remain parseable after
  removal; select a native model before sending another turn.

See the [release notes](docs/RELEASE_NOTES_0.8.2.md) for recovery instructions
and validation limits.

## [0.8.1] - 2026-09-29

### Fixed

- Make post-Codex-upgrade recovery actionable when setup finds modified
  PickerMux-managed configuration. Doctor names only known affected managed
  areas, without printing their contents, and setup explains the explicit
  review, forced-uninstall, native-cache refresh, and reinstall sequence.
  Modified configuration still blocks automatic setup and full refresh.

See the [release notes](docs/RELEASE_NOTES_0.8.1.md) for the manual recovery
procedure and validation limits.

## [0.8.0] - 2026-09-27

### Added

- Automatically certify discovered external models without a valid tool receipt
  after release setup or direct installation. Preserve existing Direct and
  Efficient Fidelity receipts and retain the activated installation if model
  certification fails, with a nonzero exit status and explicit retry guidance.
- Explain live certification's duration during installation and show model/check
  progress with elapsed-time updates every ten seconds. Progress also covers
  manual certification, uses stderr for pipe-safe output, and keeps JSON stdout
  machine-readable without logging model identifiers, prompts, or credentials.

See the [release notes](docs/RELEASE_NOTES_0.8.0.md) for installation, recovery,
and validation limits.

## [0.7.6] - 2026-09-27

### Fixed

- Detect the nested Codex executable in current macOS app bundles, preserving
  explicit `CODEX_BINARY` overrides, the older bundle location, and the `PATH`
  fallback. This fixes `Failed to read the Codex client version` during setup
  when only the newer bundle layout is present. Catalog reads use the same
  resolver, and compatibility monitoring tracks the executable itself.

See the [release notes](docs/RELEASE_NOTES_0.7.6.md) for upgrade instructions
and validation limits.

## [0.7.5] - 2026-09-14

This release contains the shared web-search feature and all fixes developed
in the unpublished 0.7.0–0.7.4 milestones below. See the
[complete release notes](docs/RELEASE_NOTES_0.7.5.md).

### Added

- Shared Codex `web.run` search for exact, tool-certified external models,
  with the native search service kept separate from the selected answer model.
- LM Studio V2 context compaction with authenticated model-bound state and
  correct continuation after a restored summary.

### Fixed

- Bounded certification transport for long LM Link requests and structured
  stream failures instead of opaque disconnects. Native credential isolation,
  byte-preserving native routes, and certification gates remain intact.

### Changed

- During exact LM Studio V2 compaction only, validate then omit the original
  top-level `instructions` before merging system messages. Codex keeps those
  base instructions outside compacted history and sends them again for ordinary
  inference. Preserve every input message, including historical system and
  developer instructions, tool results, and source URLs. Ordinary requests,
  replay, legacy compact, native routes, and other providers are unchanged.
- Ask summaries to distinguish completed actions and evidence from remaining
  work. Resume from recorded tool results; repeat a lookup when evidence is
  missing, stale, or contradictory, or instructions require a fresh check.
  This guidance addresses repeated search/compaction cycles without blocking
  tool calls, adding retries, or claiming that model behavior is guaranteed.

### Validation and limits

- The successful 0.7.4 run took 16 minutes 56 seconds and included three
  compactions totaling about 10 minutes 50 seconds. Its ordinary continuations
  already reused over 26,000 cached input tokens; no cache setting is changed.
- An offline reconstruction of the first summary through both adapter versions
  reduced its JSON body from 73,012 to 51,426 bytes (29.6%), including the new
  checkpoint instructions. All conversation input remained identical after
  removing only the separately supplied base-instruction field. This measures
  bytes, not model tokens or live latency.
- The initial full Codex prompt remains large. Keep the current model
  certification and upgrade normally from immutable 0.7.4; the encrypted-state
  format and model/key binding remain compatible.
- The user confirmed a correct answer with 0.7.5 in about eight minutes and a
  faster subsequent request. This follows the roughly seventeen-minute 0.7.4
  run on the same setup; it is an individual observation, not a controlled
  benchmark or a guaranteed speedup for other models or hardware.

## [0.7.4] - 2026-09-14

Prepared locally; not published. Live continuation acceptance remains pending.
See the [candidate acceptance procedure](docs/WEB_SEARCH_ACCEPTANCE.md).

### Fixed

- After restoring an authenticated terminal compaction item for ordinary LM
  Studio inference, append one short fixed user-role continuation instruction.
  LM Studio otherwise treats the restored assistant summary as response prefill
  and continues its text instead of producing a new answer. Keep the dynamic
  summary at assistant authority; add no instruction if later conversation
  input already exists or when preparing another compaction.
- Retain the existing v1 encrypted-state format, model/key binding, tool
  authority, and native byte-preserving path. Existing 0.7.3 state continues
  after a normal upgrade without recertification.

### Validation and limits

- The 0.7.3 live test completed web search and compaction. Both the search result
  and encrypted summary contained the correct venue and official source; the
  final ordinary request ended in assistant context and produced only a sentence
  fragment. LM Studio's installed prompt builder confirms this prefill behavior.
- The three live inference phases used 26,195, 19,556, and 26,268 input tokens.
  Prompt processing accounted for approximately 13 minutes 43 seconds of the
  13 minutes 58 seconds observed. This correction closes the response boundary;
  it does not reduce the full coding harness or guarantee a faster next run.
  No additional inference or automatic retry is added.

## [0.7.3] - 2026-09-14

Prepared locally; not published. Live external-model search, compaction, and
continuation acceptance remain pending. See the
[candidate acceptance procedure](docs/WEB_SEARCH_ACCEPTANCE.md).

### Fixed

- Adapt Codex's `compaction_trigger` request for LM Studio instead of forwarding
  an unsupported input type. A requested compaction makes one bounded summary
  call to the selected model without tool schemas. Supported text history,
  public tool-call identities, results, and source URLs are supplied as data.
- Return a completed compaction item only after a complete, nonempty, bounded
  model summary. Its authenticated encrypted envelope is bound to the
  installation and exact provider/model/context catalog configuration. Later
  requests restore it as assistant context; ordinary requests add no inference.
  Native and foreign compacted state cannot enter LM Studio, and PickerMux state
  cannot cross to native or other providers on model switch.
- Preserve text-array tool results and reasoning replay. Reject malformed
  controls, unsupported media, invalid state, incomplete responses, and tool
  calls without fabricating success or replacing prior history.

### Validation and upgrade

- The installed 0.7.2 build completed external-model certification and issued
  a real web call. Its next request failed because Codex requested remote
  compaction; this was not another timeout or a missing tool grant. Completed
  sourced-answer acceptance remains pending.
- Upgrade immutable 0.7.2 packages through normal setup and retain still-valid
  certification. Ordinary refresh and upgrades preserve the derived key.
  `refresh --full` and uninstall/reinstall replace the installation capability;
  previous compacted tasks then require a new task or restored original state.
- Summaries are model-generated and lossy. Oversized context still fails without
  silent truncation. A measured `none` reasoning option is used for summaries
  when available; ordinary inference reasoning and timeouts remain unchanged.

## [0.7.2] - 2026-09-13

Prepared locally on this date; not published. Live timeout-reporting and
external-model web-search acceptance are pending; confirm the release date
before tagging. See the [candidate acceptance procedure](docs/WEB_SEARCH_ACCEPTANCE.md).

### Fixed

- Transformed external responses defer their headers until validated output
  is available, so an earlier timeout or validation failure can return a
  structured error instead of an opaque stream disconnect. Header, idle, and
  total timeouts have distinct fixed messages without provider error content.
  Native response bytes and timeout limits remain unchanged.
- After transformed external SSE output has started, an upstream transport or
  validation failure emits a minimal `response.failed` event with the fixed
  error code and message while the client remains connected, then ends the
  response normally so Codex can display the cause.
  The upstream request is stopped; no completion or tool result is fabricated.

### Validation and upgrade

- The installed 0.7.1 candidate passed all eight base certification gates and
  the additive tool-search gate on the tested LM Link model. A later Codex task
  hit its configured ten-minute idle limit during prompt processing; this
  identifies the disconnect boundary, not the cause of slow prefill.
- Upgrade immutable 0.7.1 packages normally to 0.7.2 and retain a still-valid
  certification. The fix adds no model requests or tokens and does not alter
  reasoning, GPU settings, or retained context. External-model search remains
  pending despite successful native search/open smoke checks.

## [0.7.1] - 2026-09-13

Prepared locally on this date; not published. Certification subsequently passed
all eight base gates and the additive tool-search gate on the tested LM Link
model. External-model web-search acceptance remains pending; the current
candidate and [acceptance procedure](docs/WEB_SEARCH_ACCEPTANCE.md) are 0.7.3.

### Fixed

- Certification uses bounded local HTTP transport instead of Node's default
  `fetch`, avoiding Undici's independent five-minute header/body timeout when
  a probe has a longer deadline. Failed probes retain a fixed probe label and
  redacted transport code. This addresses a possible cause of an otherwise
  generic `fetch failed`; the original LM Link failure has not been proven to
  have that cause, although a complete live retry with this fix passed.
- External inference now distinguishes pending or unavailable certification
  from unavailable provider credentials with separate fixed diagnostics,
  instead of reporting both as a generic service failure. Certification
  recovery and credential isolation remain enforced.

### Validation and upgrade

- A short local bridge-to-LM-Link inference and native `web.run` search/open
  smoke checks succeeded during investigation, followed by a full live
  certification pass. External-model web search remains pending. No reasoning
  defaults or unmeasured model capability grants are changed.
- The corrected candidate is 0.7.1 so it can upgrade an already installed,
  immutable 0.7.0 package normally. Same-version content and checksum checks
  remain enforced.

## [0.7.0] - 2026-09-13

Prepared locally on this date; not published. Live acceptance is pending;
confirm the release date before tagging. See the
[candidate acceptance procedure](docs/WEB_SEARCH_ACCEPTANCE.md).

### Added

- Experimental shared Codex `web.run` support through the native standalone
  search endpoint. Exact, tool-certified external models retain their own
  answer route while search requests use optional `bridge.webSearchModel` or
  the native `bridge.defaultModel`. No additional LM Studio inference request,
  provider API key, result cache, or result truncation is introduced. Native
  backend acceptance still requires live validation; the implemented protocol
  is covered by public Codex fixtures and offline tests.

### Changed

- Install and normal refresh opt the managed provider into standalone search
  and add the Codex feature only when it is not explicitly set. Existing
  disabling settings remain effective. Refresh migrates receipt-owned state
  transactionally, requires the running search contract, and rolls back on
  failure; uninstall removes only the feature block PickerMux added. When an
  old provider block needs this migration, its uniquely receipt-recovered
  missing end marker is materialized as part of that same transaction.
- One SHA-256-pinned public `web.run` description is reduced from 7,507 to 3,475
  UTF-8 bytes for LM Studio while retaining search, citation, and source-limit
  policy. Unknown or edited descriptions remain unchanged; schemas, search
  settings, explicit budgets, conversation context, and results are preserved.

### Security

- Standalone search resolves the exact selected route and requires its current
  Direct/appropriate Efficient Fidelity receipt and pending-state gate before
  external-model use. Requests target only the fixed native destination;
  native authentication never reaches an external provider. External-model
  search results use a validated envelope and fixed, redacted errors, while
  accepted native search requests and responses remain byte preserving.

## [0.6.1] - 2026-09-13

### Fixed

- LM Studio requests with both top-level `instructions` and system/developer
  input now combine them into one leading system message, with instructions
  first and the existing input order preserved. The separate `instructions`
  field is removed only when merged; instructions-only requests keep their
  existing shape. This fixes the Jinja `System message must be at the beginning`
  failure that can appear as `Channel Error`, including when LM Link chat works
  but the Codex API request fails. Native requests and other provider contracts
  are unchanged.

## [0.6.0] - 2026-09-03

### Added

- **Efficient Fidelity** for exact, additionally certified LM Studio models.
  Codex's client-executed `tool_search` and deferred tool delivery now keep
  large deferred function schemas out of the initial LM Studio request while
  retaining the complete coding harness, project instructions, conversation,
  selected skills, sandbox, approvals, and Codex-owned tool execution.
- An additive, model-bound `toolSearch` certification gate. The base live
  matrix is committed first as Direct fidelity, then a separate full-replay
  search probe can authorize Efficient Fidelity for the same provider, model,
  context, capabilities, and Codex client version.

### Changed

- LM Studio search calls are projected into a bounded temporary function and
  mapped back to public `tool_search_call` items. On the Codex replay, only the
  exactly correlated deferred tools in the completed `tool_search_output` are
  added through the existing namespace adapter; functions that were not
  deferred remain advertised normally.
- Remote Codex compaction keeps working after a search, including when Codex
  trims older selected schemas: historical namespace names are mapped for the
  compact request without re-advertising or re-authorizing those tools.
- A missing, stale, failed, or inapplicable additive gate now uses Direct
  fidelity when the base tool receipt remains valid. Base-uncertified models
  continue to use the conservative text-only path. PickerMux does not add a
  Fast Agent route, tool broker, or provider-wide capability switch. Failed
  additive probes report a fixed diagnostic reason without exposing provider
  response content.
- The bridge compatibility contract advances to `codex-responses-bridge/p6-v1`
  so older or non-p6 catalog entries cannot activate the new delivery mode.

### Security

- Efficient Fidelity fails closed for non-client execution, unknown search or
  loaded-tool types, malformed arguments, duplicate or mismatched call IDs,
  secondary tool inventories, incomplete or unterminated streaming calls, and
  bounded-inventory violations. Repeated identical search results are safely
  deduplicated, while schema drift under the same identity is rejected. Version
  0.6.0 requires full public replay and rejects `previous_response_id` on this
  path instead of inferring continuation state.
- Re-certification now uses a persisted request-time deactivation barrier. It
  blocks stale ordinary tool authority in an already-running service, opens the
  private probe transport only after conservative publication, and remains in
  place across interrupted pre-publication transitions until an explicit retry
  can recover safely. The same gate rejects Direct or Efficient Fidelity route
  claims when their required receipt grant has disappeared.
- LM Studio response calls are bound to the exact request-local advertised
  function inventory. All external text-only and compaction responses have no
  call authority, and LM Studio streaming calls remain held until a consistent
  successful terminal commits them.
- Native Codex request and response paths remain byte preserving and never
  enter the Efficient Fidelity adapter.

## [0.5.4] - 2026-09-02

### Fixed

- A successful canonical `pickermux uninstall --purge` now leaves a
  marker-bounded, credential-free, loopback-port-zero `model_bridge`
  compatibility table so Codex can open historical PickerMux chats without
  reviving an external route. Later installation removes only that exact table;
  modified or foreign provider definitions still fail closed. The table retains
  only config-file retention provenance so a later ordinary uninstall preserves
  an absent path, an empty existing file, or surviving user content.

### Added

- An explicit, interactive `pickermux refresh --full` recovery mode can refresh
  native account visibility without discarding the installed provider
  configuration, certifications, verified backups, or Keychain credentials. It
  gracefully quits Codex, temporarily suspends PickerMux, opens Codex natively,
  waits for a newly valid account cache for the exact installed client (and a
  later fetch timestamp when a valid baseline existed), quits Codex again,
  transactionally reactivates PickerMux, and reopens Codex with the mixed
  catalog.

### Changed

- A structurally valid account cache for the exact Codex client version no
  longer produces a warning merely because of its age. `doctor` retains its
  fetch timestamp and reports age only as neutral diagnostic metadata; missing,
  malformed, unsafe, future-dated, or version-mismatched caches still fail
  closed.

### Security

- Full refresh requires an explicit terminal confirmation, rejects `--json`,
  never escalates to a forced process kill, and records a private checkpoint so
  interrupted operations have bounded recovery instructions instead of being
  reported as complete. Reactivation retains the existing transactional
  lifecycle and ownership checks. Scheduler dispatch, worker execution, and
  helper cleanup share the lifecycle lock; indeterminate `launchctl` or
  checkpoint reads fail closed without deleting recovery state.

## [0.5.3] - 2026-09-02

### Fixed

- Setup no longer leaves an older CLI unable to uninstall when a
  receipt-recoverable provider end marker coincides with a missing or stale
  Codex account cache. Before the initial cache preflight returns its recovery
  instructions, the downloaded setup payload atomically restores only that
  uniquely receipt-proven marker under the lifecycle lock. CLI and runtime
  activation remain unchanged, while every ambiguous or edited configuration
  still fails closed.

## [0.5.2] - 2026-09-02

### Fixed

- Missing managed provider end markers are now recovered at the unique safe
  line boundary whose reconstructed block matches the private receipt. This
  preserves intervening blank or comment lines instead of requiring the marker
  to sit immediately before the next TOML table; ambiguous and provider-scoped
  content changes still fail closed.

## [0.5.1] - 2026-09-01

### Added

- Privacy-safe, in-memory text-only context telemetry reports byte and part
  counts without retaining prompt text, model or provider identifiers,
  filesystem paths, hashes, or request and conversation identifiers.
- The running bridge now watches the installed Codex executable identity and
  revalidates the client version and bundled catalog when it changes. A
  confirmed compatibility drift is quarantined with a stable `update-required`
  response; an unverifiable check fails closed as `check-failed` and remains
  retryable instead of continuing on stale startup state.

### Fixed

- Text-only prompt compaction no longer depends on full-payload hashes from one
  Codex Desktop release. Generic developer context is retained, while later
  memory, multi-agent, and exactly wrapped generated bootstrap remains
  independently removable through private semantic annotations, expected
  roles, exact shapes, and fail-closed envelope checks.
- A receipt-verified missing managed provider end marker is recovered
  virtually when reinserting that one exact marker recreates the recorded
  block digest at the next TOML table or end of file. Status, refresh,
  selection changes, and uninstall remain recoverable without silently editing
  the user's configuration; every ambiguous or modified case still fails
  closed.
- Catalog synchronization now checks the live compatibility gate at each
  publication boundary and rolls back selection or catalog changes if a Codex
  update races an in-flight discovery cycle.

### Security

- Unknown generic bootstrap is never guessed away, user and project context is
  still retained, and compatibility and telemetry endpoints expose only fixed
  status enums and aggregate numeric counters.

## [0.5.0] - 2026-09-01

### Added

- A standalone `codex-account-cache` check in `pickermux doctor`, independent
  of bridge-runtime and mixed-catalog availability.
- An explicit `pickermux uninstall --purge` lifecycle that removes the managed
  integration, receipt-owned CLI distribution, verified configuration backups,
  and registered PickerMux provider credentials.

### Fixed

- Setup now validates the account-scoped Codex model cache before staging,
  repeats that read-only preflight under the lifecycle lock, and checks it once
  more immediately before activation. A missing or version-mismatched cache
  leaves the active PickerMux installation unchanged.
- Reduced LM Studio prompt-prefill overhead for uncertified text-only models by
  replacing the donor coding-agent profile with a latency-first allowlisted
  prompt and excluding verified desktop-app, cross-thread-memory, tool, and
  agent-mode bootstrap whose private annotation, incoming role, and exact
  message/content shape plus per-kind envelope or pinned-template verifier match
  the Codex contract. User content, attachments, current environment facts,
  project and managed instructions, selected skill instructions, and history
  remain intact. A recognized pinned/template mismatch is retained without
  re-enabling later independently verified bootstrap context.

### Security

- Runtime, CLI, backup, and provider-registry removal now use exact ownership
  inventories with receipt, digest, and filesystem-identity revalidation;
  changed or foreign data is retained for review instead of being deleted
  recursively.
- Full purge deletes only exact provider-scoped Keychain entries recorded in
  PickerMux's private, secret-free registry. Native Codex authentication,
  including `~/.codex/auth.json`, is never read, modified, or removed.
- External Responses requests now remove Codex `client_metadata`, including
  installation, session, thread, window, and turn identifiers. Native request
  bodies remain byte preserving and ordinary provider `metadata` is retained.

## [0.4.1] - 2026-08-30

### Fixed

- Enforce conservative `text-only` model status at the bridge boundary by
  removing optional function-tool catalogs before external requests are sent.
- Reject forced tool choices and tool-call history for models without a valid
  model-bound certification receipt.
- Preserve live certification through a private per-runtime marker that is
  accepted only by the local bridge and is never forwarded to providers.

### Security

- Tool certification is now a transport-enforced capability instead of relying
  only on Codex catalog metadata. This prevents uncertified models from
  receiving large or executable function schemas when a client still submits
  them.

## [0.4.0] - 2026-08-29

### Added

- Initial public release under the PickerMux name.
- A single loopback bridge that adds currently loaded LM Studio models to the
  normal Codex Desktop picker while preserving account-visible native models.
- Strict namespace and header separation between native Codex traffic and
  external providers.
- Dynamic discovery of loaded LM Studio models and their active context sizes.
- Conservative text-only defaults for external models plus per-model tool-use
  certification gates.
- Request and streaming-response normalization for the LM Studio Responses API.
- Transactional install, refresh, rollback, status, doctor, and uninstall
  workflows for the managed catalog and per-user LaunchAgent.
- Optional provider-scoped credential storage in the macOS Keychain, with
  secret-free status output and isolated credential resolution.
- A private compatibility manifest that detects drift between the installed
  bridge contract, Codex Desktop version, and bundled catalog.
- Automatic selection reconciliation when a local model or reasoning mode is
  no longer available.
- Automated tests and syntax checks across supported Node.js releases on
  macOS.
- A one-line, versioned GitHub Release installer with a persistent user-local
  CLI, idempotent setup, explicit upgrades, version reporting, and safe
  distribution removal.
- Deterministic release archives, generated checksums, and automated release
  publication gates.

### Security

- Native authentication, account, cookie, attestation, and Codex metadata are
  excluded from requests routed to external providers.
- Inline secrets, wildcard model allowlists, and unapproved private-network
  targets are rejected by configuration validation.
- Certification evidence is bound to model, provider, capability, context, and
  client-version metadata so stale evidence cannot silently enable tools.
- Release setup verifies an embedded SHA-256 digest, rejects unsafe archive
  paths and file types, refuses root execution and foreign launchers, and
  restores the previous distribution state when activation fails.

[Unreleased]: https://github.com/patrickschiller/pickermux/compare/v0.56.0...HEAD
[0.56.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.56.0
[0.55.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.55.0
[0.54.4]: https://github.com/patrickschiller/pickermux/pull/59
[0.54.3]: https://github.com/patrickschiller/pickermux/pull/58
[0.54.2]: https://github.com/patrickschiller/pickermux/releases/tag/v0.54.2
[0.54.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.54.1
[0.54.0]: #0540---2026-12-06
[0.53.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.53.1
[0.53.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.53.0
[0.52.2]: https://github.com/patrickschiller/pickermux/releases/tag/v0.52.2
[0.52.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.52.1
[0.41.2]: https://github.com/patrickschiller/pickermux/releases/tag/v0.41.2
[0.41.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.41.1
[0.41.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.41.0
[0.40.3]: https://github.com/patrickschiller/pickermux/releases/tag/v0.40.3
[0.40.2]: https://github.com/patrickschiller/pickermux/releases/tag/v0.40.2
[0.40.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.40.1
[0.40.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.40.0
[0.31.2]: https://github.com/patrickschiller/pickermux/releases/tag/v0.31.2
[0.31.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.31.1
[0.31.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.31.0
[0.30.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.30.0
[0.24.6]: #0246---2026-10-06
[0.24.5]: #0245---2026-10-06
[0.24.4]: #0244---2026-10-06
[0.24.3]: #0243---2026-10-06
[0.24.2]: #0242---2026-10-06
[0.24.1]: #0241---2026-10-06
[0.24.0]: #0240---2026-10-06
[0.23.1]: #0231---2026-10-06
[0.23.0]: #0230---2026-10-06
[0.22.2]: https://github.com/patrickschiller/pickermux/releases/tag/v0.22.2
[0.22.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.22.1
[0.22.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.22.0
[0.20.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.20.1
[0.20.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.20.0
[0.10.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.10.0
[0.9.6]: #096---2026-10-01
[0.9.5]: #095---2026-10-01
[0.9.4]: #094---2026-10-01
[0.9.3]: #093---2026-10-01
[0.9.2]: #092---2026-10-01
[0.9.1]: #091---2026-10-01
[0.9.0]: #090---2026-10-01
[0.8.3]: https://github.com/patrickschiller/pickermux/releases/tag/v0.8.3
[0.8.2]: https://github.com/patrickschiller/pickermux/releases/tag/v0.8.2
[0.8.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.8.1
[0.8.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.8.0
[0.7.6]: https://github.com/patrickschiller/pickermux/releases/tag/v0.7.6
[0.7.5]: https://github.com/patrickschiller/pickermux/releases/tag/v0.7.5
[0.7.4]: docs/RELEASE_NOTES_0.7.4.md
[0.7.3]: docs/RELEASE_NOTES_0.7.3.md
[0.7.2]: docs/RELEASE_NOTES_0.7.2.md
[0.7.1]: docs/RELEASE_NOTES_0.7.1.md
[0.7.0]: docs/RELEASE_NOTES_0.7.0.md
[0.6.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.6.1
[0.6.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.6.0
[0.5.4]: https://github.com/patrickschiller/pickermux/releases/tag/v0.5.4
[0.5.3]: https://github.com/patrickschiller/pickermux/releases/tag/v0.5.3
[0.5.2]: https://github.com/patrickschiller/pickermux/releases/tag/v0.5.2
[0.5.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.5.1
[0.5.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.5.0
[0.4.1]: https://github.com/patrickschiller/pickermux/releases/tag/v0.4.1
[0.4.0]: https://github.com/patrickschiller/pickermux/releases/tag/v0.4.0
