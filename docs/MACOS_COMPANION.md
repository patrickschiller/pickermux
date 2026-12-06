# macOS companion

PickerMux 0.50.0 includes a SwiftUI menu-bar app with native macOS controls for
inspecting and operating the PickerMux installation. It requires macOS 13 or newer,
Apple silicon or Intel, and Node.js 22.15.0 or newer. The supported Node
locations are `/opt/homebrew/bin/node`, `/usr/local/bin/node`, and
`/usr/bin/node`; a runtime available only through an interactive shell profile
is insufficient for the app.

The app includes a manifest-verified PickerMux backend but does not bundle
Node.js. Providers, routing, tool certification, configuration ownership,
LaunchAgents, rollback, and account-cache recovery remain implemented by the
Node.js core. PickerMux remains an unofficial community project, unaffiliated
with OpenAI, Codex, or LM Studio.

## Install from a disk image

The public release offers only `PickerMux-macos-universal.dmg`, a Developer ID
signed and notarized image for macOS 13+ on Apple silicon and Intel. Internal
build output retains versioned filenames and manifests. Development images
are labelled `unsigned-development` or `apple-development` and remain local
test artifacts. Use the [DMG download](../README.md#install).

1. Install a supported Node.js runtime at one of the locations listed above.
2. Open the reviewed disk image and drag **PickerMux.app** to **Applications**.
3. Eject the disk image and open the copied app from **Applications**.
4. Fully quit Codex and make the provider's models available. Turn on
   **Use PickerMux in Codex** for the LM Studio default or choose Ollama in
   **Config → Local provider**.

The image contains only the app and an Applications shortcut. Dragging the
app installs its bundle; it does not install the CLI, modify Codex TOML,
start a bridge, or authorize provider requests. Setup remains the explicit
transaction described below. The app does not need to run from the mounted
image after it has been copied.

For an app upgrade, quit the existing companion before replacing its copied
bundle with the matching reviewed release. PickerMux 0.22.2 presents the existing
backend upgrade review automatically
when the installation is ready; see [Updates and app versions](#updates-and-app-versions).
Setup preserves the installed provider configuration; replacing the app alone
does not upgrade the CLI or runtime. The live release acceptance includes
mounting the image, copying and opening the app, and testing the app upgrade
on the target Mac.

## Daily use

Open `PickerMux.app` and click its menu-bar icon. The panel shows Codex state,
bridge state, compatibility, account-cache status, integration ownership, and
any recovery phase. Status is checked on a five-second polling cycle; slow
checks can extend that interval. The backend isolates failed probes so one
broken component does not disclose raw diagnostics or discard other results.
Manual **Config → Check status** requests wait behind a running check and show a visible
checking state followed by the completion time, even when the result is
unchanged. **Config…** and **Help…** open persistent, reusable windows.
Actions show their current progress while setup or certification
is running; keep configured models available until the operation finishes. A setup
failure describes the last attempt. A successful status check inspects the
installation and Codex state; it does not prove that the model server is
reachable. After addressing the error, turn the switch on again to retry setup.

The compact 320-point menu places integration state and general token usage
before its full-width action rows. The menu shows **Refresh picker**,
**Open Codex**, **Certify models…**, and **Repair after a Codex update…**
directly when the current installation offers them. External models
themselves appear in the Codex model picker; this menu labels providers and
their usage rather than duplicating the model list. A single divider precedes
the **Config…**, **Help…**, and **Quit** footer group, with no dividers between
those three rows. It no longer shows **Complete PickerMux setup** or **Complete
Codex setup…**. Config is the single home for **Check status**, **Check
installation**, **Installation details**, initial/installed-backend setup and
update recovery, and **Full refresh…**, together with preferences, updates,
token reset, and removal. **Full refresh…** and **Reset accumulated counts…**
remain visible when the verified backend does not authorize them and show the
specific reason they are disabled. Other bridge actions are offered according
to the verified state and are disabled while another operation is running.

Config shows when the app includes a newer backend than the validated installed
version and keeps the reviewed update action and its bounded disabled reason
there. The compact menu does not add a setup-completion row. Completing the
upgrade still requires Codex to be fully closed.

**Config…**, **Help…**, and **Quit** remain visible when a status check fails;
Config retains the retry. Help explains the Node.js requirement and opens
only the fixed official download or troubleshooting links you choose.
Homebrew-installed Node.js is supported; an existing runtime that fails
validation needs review rather than an automatic reinstallation. See
[Node.js troubleshooting](TROUBLESHOOTING.md#companion-cannot-find-or-validate-the-cli-or-nodejs).
Bridge actions remain unavailable until a validated status permits them.

## Live Ollama activity

Open the PickerMux menu during a local Ollama request to see **Ollama
activity**. It shows the latest active request’s phase and elapsed time and
updates while the menu is open. When Ollama starts streaming text,
`≈` marks the approximate output count and speed. PickerMux estimates one
token per four UTF-8 bytes of streamed answer and thinking text and averages
the rate across observed stream samples.
Ollama’s reported counts and measured generation speed appear in **Token
usage** after the request finishes.

Turn on **Show thinking** to open a resizable **Ollama Thinking** window. It
shows a bounded recent portion of the thinking your selected model supplies
after you enable the switch, using the current reasoning setting in Codex.
Dismissing the menu leaves the window and switch active. Text clears when the
request ends and the window stays ready for the next one. Close the window or
turn the switch off to stop the display. The switch starts off when PickerMux
launches. PickerMux stores no thinking transcript.
[Ollama thinking controls](CONFIGURATION.md#ollama-reasoning-settings).

Live activity requires PickerMux.app and the installed backend at 0.52.0 or
newer. The separate window requires an updated PickerMux.app.
[Missing Ollama activity or thinking](TROUBLESHOOTING.md#ollama-live-activity-or-thinking-is-missing).

## Token usage

The panel shows a **Token usage** card for each visible external provider
with recorded usage, including previously used providers. The conventional
IDs `lmstudio` and `ollama` appear as **LM Studio** and **Ollama**. Usage for
`kolibri` remains available in the backend status.

Each card has a bar for **Last model request** and another for **Since reset**.
Each bar shows the split between **Input** and **Output** for that period,
with the exact counts and total alongside it.

**Output speed** uses the provider’s generation duration, as Ollama reports
it. **Request rate** uses the full LM Studio provider request observed by
PickerMux, including prompt processing and transfer. Both are shown in output
tokens per second and require a valid matching measurement for the provider's
latest completed request. Timing clears when the bridge restarts.
The last request is the one that most recently finished, including when
several chats run concurrently. A user turn can make several model requests
for tools and context summaries; each is counted once. The values are updated
with the existing status polling, normally about every five seconds, after
the response finishes. No additional inference or provider-history request is
made to collect them.

Counts come from the provider's Responses `usage` fields or the equivalent
fields of a dedicated adapter. Ollama sends `prompt_eval_count` and
`eval_count` and reports generation time in `eval_duration`. Input includes
the context, instructions, and tool definitions the provider processes. Cached
input and reasoning output count toward their respective provider totals when
reported. Total is Input plus Output. The menu reports usage per request,
including tokens that may have appeared in earlier context.

An aborted response, missing or malformed usage, an unsupported response
format, or a compressed passthrough reply is marked **Unavailable**. Fully
received terminal responses can still report consumed tokens when their
generation was incomplete. The cumulative values sum only verified reported
counts; if some requests lack counts, the panel identifies the partial sum
and the number of unavailable requests. If none have reported counts, it shows
Unavailable instead of zero. Genuine reported zero counts remain valid.
If cumulative counts exceed the safe numeric range, totals are unavailable
rather than displayed as an exact rounded or saturated value.
Observation is bounded to 32 MiB for a JSON response and 1 MiB for each SSE
frame. A larger payload is still handled by the existing transport contract,
but its optional usage cannot be reported. More than 128 observed providers
make the usage snapshot unavailable instead of omitting providers.

The statistics cover only external inference through PickerMux. Native Codex
models, standalone native web search, and recognized certification traffic are
excluded. Requests made directly in LM Studio or other applications are outside
this scope. Explicit manual live diagnostics that use the ordinary inference
path are counted. No account-wide usage or billing total is queried.

Private local usage storage preserves accumulated counts and the last model
request across bridge restarts, refreshes, backend upgrades, and companion
restarts. **Config → Token usage → Reset accumulated counts…** clears the
accumulated counts for all recorded providers and starts a new **Since reset**
total. It retains each provider's last model request. Usage before installing
a persistence-capable backend cannot be reconstructed after an older bridge
has restarted.

The private file is `~/Library/Application Support/PickerMux/usage/token-usage.json`.
Ordinary uninstall and CLI removal retain it; complete PickerMux removal
deletes only verified owned usage state. Graceful bridge shutdown flushes queued
observations. A forced termination or crash can lose observations that were
not yet committed. An unsafe or corrupt store is retained for review and
makes usage unavailable; it does not stop model routing or authorize an
overwrite. Reset is offered only when the installed backend validates the
reset authority. An existing empty usage directory or a missing statistics
file shows usage as unavailable until you explicitly choose **Reset accumulated
counts…**; new requests do not silently restart the totals at zero. The reset
control remains visible when unavailable, with a reason explaining the missing
verified authority. This narrow recovery does not permit overwriting malformed
or foreign statistics files.

Version 0.30.0 also recognizes the optional reviewed `runtime/mlx` payload in a
receipt-owned installed distribution. Recognition requires the exact four-file
inventory, private real directories and files, single-link regular files, size
bounds, and byte-for-byte inclusion in the receipt-bound distribution digest.
A valid installation therefore remains the source of the `usage-reset` action
instead of being mistaken for an unavailable installed launcher. Missing,
additional, changed, linked, or shared runtime state still fails closed, and
the app's bundled fallback never gains permission to reset another installed
backend's durable usage store.

Stored usage contains canonical configured provider IDs, availability, numeric
counters, the reset time, and private storage bookkeeping, never model names,
prompts, responses, credentials, or endpoint/capability URLs. No request history
is stored or queried. Older finite backend snapshots remain readable and their
session totals are labelled **Since bridge start**; update the app and installed
backend together to enable durable **Since reset** counts and explicit reset.

## Activate or deactivate in Codex

The **Use PickerMux in Codex** switch reflects the verified integration
state and is the main setup control. On a first
installation, turning it on obtains a fresh status and configuration preview,
then automatically installs using that exact preview token. Switching on is
your explicit consent; there is no second confirmation popup. Setup may
replace the current integration after a verified backup and send live
certification test prompts to configured models. On an inactive installation it
offers reactivation with the retained provider settings. If Codex settings
changed while PickerMux was off, the verified backend reports
`deactivated-changed` and the switch opens a confirmation review. The preview
identifies any existing native model, provider or reasoning setting that
activation will manage again. Other Codex settings and the original uninstall
baseline are preserved. The switch displays the verified backend state after
the operation.

Fully quit Codex before changing the toggle. Setup requires the current native
account cache and a reachable configured provider with an available external
model. The first-install default uses LM Studio and requires loaded models.
A missing server or loaded model produces a specific setup message; it does not remove that prerequisite
or infer compatibility from an Ollama installation.
Setup also distinguishes a discovery timeout, access denied by the operating
system, HTTP 401/403 authentication, and malformed JSON or unsupported model
metadata. Other failures retain a generic safe message rather than claiming
the server is stopped. Failed preflight does not install or activate anything.

An earlier explicit `providers: []` installation is different from a stopped
LM Studio server: it has no external provider configured at all. Upgrades
correctly preserved that native-only service configuration, so there was no
provider model for the Codex model picker and no provider usage for the menu.
When the current receipt-active installation is otherwise ready and Codex is
fully closed, Config shows **Enable LM Studio models…** for only that exact
state. The **Enable LM Studio models?** review names the fixed preservation and
rollback changes; **Enable LM Studio** sends the exact preview token and consent.
LM Studio must be running with at least one loaded LLM.

The setup copies only the bundled release's fixed LM Studio provider into a
target that retains the installed bridge settings. It preserves unrelated user
settings and historical chats, accepts no GUI-selected endpoint, model,
credential, or path, and refuses any configuration that already contains an
external provider. The apply path rechecks the preview and installed bytes
inside the ordinary setup transaction. A stale preview, concurrent change, or
activation failure cannot leave a partial replacement; rollback restores the
previous native-only state. Post-activation certification retains the existing
explicit incomplete-certification recovery semantics.

Turning the toggle off authorizes deactivation. PickerMux stops its
bridge and removes the active integration from the Codex root, while retaining
the CLI, service configuration, original backup, certification receipts and
runtime for reactivation. An inert historical `model_bridge` provider alias
keeps old chats readable. Continuing an old chat while PickerMux is off may
require [native-provider recovery](TROUBLESHOOTING.md#reconnecting-in-an-old-chat-after-deactivation-or-uninstall),
even with a native model selected. Deactivation is separate from account-cache
recovery and does not create a full-refresh checkpoint. Pending recovery, edited ownership
state or concurrent configuration changes block the operation.

Reopen Codex after successful deactivation to load its native picker. The
generated mixed catalog retained on disk is inactive while the toggle is off;
the inert provider alias adds no picker models. A historical chat may still
show its former model selection until you choose a native model.

Setup, backend-update recovery, and status details live under **Config →
Installation details** so that the integration control remains prominent in
the compact menu without separate setup-completion prompts.
The app has a dedicated Finder/Dock icon compiled from the versioned
[master artwork](../macos/Resources/AppIcon.md).
Its separate monochrome [menu-bar mark](../macos/Resources/MenuBarIcon.md)
uses native vector geometry and macOS template tinting for light and dark mode.

The menu offers actions according to the current validated state:

| Action | Behavior |
| --- | --- |
| Use PickerMux in Codex | Automatically install/reactivate when turned on; deactivate while retaining installed state when turned off. |
| Local provider (Config) | Review and apply the LM Studio or Ollama preset on an eligible installation with Codex fully closed. |
| Refresh picker | Run the ordinary transaction with Codex fully closed. It does not quit Codex or submit certification prompts. |
| Open Codex | Open Codex after the ready integration and active CLI have been verified. A refreshed catalog is loaded at app startup. |
| Full refresh… (Config) | Confirm two graceful quits, possible task interruption, and invalidation of earlier encrypted compaction continuations, then schedule the independent receipt-bound recovery helper. |
| Certify models… | Confirm live probes for eligible discovered models, including local Ollama Direct candidates. Keep Codex closed and configured models available. |
| Check status (Config) | Refresh the bounded installation and Codex snapshot without provider inference. |
| Check installation (Config) | Run the deterministic doctor without live inference. |
| Installation details (Config) | Show the bounded setup, version, service, and compatibility details returned by status. |
| Check for PickerMux updates (Config) | Inspect the fixed public release endpoint without modifying the installation. |
| Download DMG (Config) | Open the exact version-pinned GitHub download for a validated newer app release. |
| Update installed backend (Config) | Review setup using the verified newer backend bundled with the app; preserve installed provider settings. |
| Enable LM Studio models… (Config) | For an exact native-only installation, preview and confirm the fixed receipt-active bundled LM Studio setup; preserve bridge/user/chat settings and refuse external-provider configurations. |
| Reset accumulated counts… (Config → Token usage) | Clear all providers' accumulated usage while retaining each last model request. |
| Remove PickerMux completely… (Config) | Preview and confirm native Codex restoration plus complete owned removal, then stop background actions and explain app deletion in Finder. |

**Config → Local provider** can start PickerMux with Ollama or switch between
eligible LM Studio and Ollama installations. It remembers both presets and
publishes one at a time. Use the CLI to activate a custom or multi-provider
configuration. Later app actions reuse it.
[Local provider presets](CONFIGURATION.md#local-provider-presets).

With LM Studio, load the desired weights and start its server before refreshing
or installing. With Ollama, keep its local server running, either through
Ollama Desktop or `ollama serve`, with the allowlisted models installed.
[Ollama setup](CONFIGURATION.md#ollama).

In **Config**, login startup uses `SMAppService.mainApp`. Automatic refresh
and notifications are off by default. An enabled automatic refresh runs once
after Codex changes from running to fully stopped, while the integration is
ready and no operation or recovery is pending. It does not repair mismatches,
change configuration, certify models, update software, or quit Codex.
Notifications concern meaningful actionable state changes rather than every
poll. macOS may require approval in **System Settings > General > Login Items**
or notification settings.
Update checks, their results, and app/backend versions also live in Config.
Opening or reopening Config does not automatically download or activate an
update. Recovery, live certification and software updates still require their
explicit asynchronous confirmation before starting.

## Remove PickerMux completely

Fully quit Codex with **Command-Q**, then choose **Config → Remove PickerMux
completely…**. The app obtains a fresh removal preview and asks for explicit
consent before deleting the integration, runtime, CLI, certifications, verified
backups and registered PickerMux provider credentials. It restores native Codex
defaults instead of bringing back a former Ollama gateway/catalog. The action
works with a verified active or toggle-deactivated installation. Provider
availability and a current account cache are not required for removal.

Login startup is disabled before purge. The app skips an explicitly
unregistered service, otherwise awaits macOS unregister completion and
recognizes its documented already-absent response. A `notFound` status alone
does not authorize removal. A bounded status check must confirm the service
is no longer registered; permission, signature, unknown-service errors and a
still-registered service retain the integration and CLI. A purge failure
retains the app for recovery and leaves login startup disabled. After verified
success, the app clears only its own refresh and
notification preferences and its named notification, and stops polling and
queued automatic actions. A local-cleanup retry never reruns a successful
backend purge. Quit the app, move **PickerMux.app** from Applications to the
Trash in Finder, and reopen Codex. The app does not delete its own bundle.

After reopening an app whose integration and CLI are already absent, removal
is disabled because there is nothing left to uninstall. The Config message
directs you to quit and delete the remaining app in Finder. It does not ask you
to reinstall or update the CLI. Partial or unknown installation state is
reported separately and never treated as confirmed absence.

Native sign-in, the account model cache, projects, chats and unrelated settings
are preserved. One inert `model_bridge` provider table remains so older chats
can open; it contains no catalog models or usable provider route. Changing the
selected model may leave the chat's saved provider unchanged. Follow
[native-provider recovery](TROUBLESHOOTING.md#reconnecting-in-an-old-chat-after-deactivation-or-uninstall)
to continue an older PickerMux chat natively.

Removal requires the receipt-owned installed CLI with the new native-uninstall
capability. An older or unverified backend cannot use the bundled setup payload
to purge an installed distribution. Update the matching app/CLI explicitly or
follow the supported manual uninstall instructions; the app does not run setup
or certification automatically merely to enable removal.

The equivalent CLI command is:

```bash
pickermux uninstall --purge --restore-native
```

Without `--restore-native`, the existing uninstall modes continue restoring the
original configuration, which may include a previous Ollama integration.
Native restoration rejects foreign, edited or ambiguous routing state and
cannot be combined with `--force`.

## Switching from Ollama or cleaning configuration

To serve local Ollama models through PickerMux, use the
[Ollama provider setup](CONFIGURATION.md#ollama). The gateway switch below
concerns ownership of the Codex picker settings.

PickerMux and Ollama can both write the root gateway and model-catalog fields.
The preview identifies an Ollama integration only from its supported local
gateway/catalog structure; other overrides remain a foreign integration.
There is one active owner of these fields.

With Codex fully closed and its account cache matching the installed client,
turn on **Use PickerMux in Codex**. This authorizes replacement of the current
picker gateway through a fresh preview. The activation is bound to a
lowercase hexadecimal preview token generated from the inspected
configuration and ownership state. The token stays inside the control protocol
and is not displayed as a capability or credential.

Before activation, PickerMux checks the same configuration again, creates a
verified backup, preserves unrelated user bytes and LF/CRLF line endings, and
uses the existing installation lock and rollback. A concurrent edit or unknown
schema stops the switch. Modified managed blocks require review instead of
automatic replacement. During pending recovery, configuration migration is
unavailable.

Only PickerMux-owned provider layout is canonicalized. Explicit HTTP/SSE,
WebSocket exclusion, zero request/stream retries, and configured timeout
controls remain. The optional root-only built-in-provider mode is blocked:
its default retries differ and the complete required transport contract has
not qualified. Shorter TOML alone cannot authorize a mode change.

The original verified configuration remains the uninstall baseline after a
switch and after subsequent full refreshes. Uninstall restores that baseline,
including a previous Ollama gateway when applicable, while retaining the
receipt-proven historical `model_bridge` compatibility table. An old chat must
select a usable model before sending another turn; the inert alias preserves
parsing and cannot serve requests.

For a first installation with custom providers, use the existing
[custom-config installer](CONFIGURATION.md). The GUI accepts no custom path or
provider argument. Existing installations reuse their activated private
service configuration.

## Recovery after a Codex update

The bridge validates the actual Codex executable before admitting model
requests and on its background poll. The companion observes that verdict and
the independently checked account cache. It offers recovery when required;
cache age alone does not trigger it.

Choose **Config → Full refresh…** for a deliberate refresh of native account
visibility even when ordinary status is ready. The button remains visible in
Config; it is enabled only for a verified active installation and otherwise
shows a specific disabled reason. Codex may be running because the independent
helper performs both graceful quits after confirmation. The request cannot
select a provider, model, executable, configuration path, or force option.

The confirmation explicitly covers two graceful quits, interrupted active
tasks, and the capability replacement that prevents replay of earlier
encrypted compaction continuations. The helper follows these recorded phases:

`prepared → first-quit-complete → suspended → native-opened → cache-refreshed
→ second-quit-complete → reactivated → completed`

Temporary suspension retains the private ownership receipt and original
backup. It gives Codex neutral native configuration rather than restoring an
earlier gateway during the account-cache fetch. The suspended configuration is
bound to its receipt; changed bytes produce `suspension-conflict` and block
reactivation. Successful recovery retains the original eventual-uninstall
baseline.

The helper runs independently after scheduling. Closing the companion does
not cancel a committed recovery. A refused Apple event or timed-out graceful
quit never becomes a forced Codex kill. An interrupted operation retains its
validated checkpoint and requires the full confirmation again to resume.
Read [recovery troubleshooting](TROUBLESHOOTING.md#full-account-cache-refresh-stops-before-completion)
before changing private recovery files.

## Local control protocol

The app invokes a validated absolute launcher or a verified bundled backend
with argument arrays and a narrow environment. It does not interpolate a shell
command, run a terminal, accept caller-selected executables, or create an HTTP
control server. Normal mutations require the active receipt-owned installed
CLI. The bundled backend is limited to status, diagnosis, update checks,
configuration preview, and explicitly confirmed setup through configuration
apply.

The installed-launcher validator hashes the complete receipt-owned
distribution before process creation. Its optional `runtime/mlx` subtree is
accepted only as `kolibri.py`, `manage.py`, `model_store.py`, and `server.py`
under private real directories; each entry must be a private single-link
regular file within the existing size budget. Those names and bytes join the
same canonical distribution digest as `bin`, `src`, and the top-level payload.
An incomplete or extended runtime is unsafe, not a reason to weaken validation.
The app-bundled copy independently requires the same complete path set, sizes,
and hashes in its compiler-pinned release manifest and rejects unmanifested
runtime entries.
This check restores selection of a valid installed 0.30.0 backend without
giving the bundled backend ordinary mutation authority.

Read-only status can also be inspected from the CLI:

```bash
pickermux companion status
```

Its direct JSON snapshot has `schemaVersion: 1`, the fixed base
`capabilities: ["integration-toggle-v1", "native-uninstall-v1",
"native-only-lmstudio-setup-v1", "local-provider-setup-v1", "token-usage-v2",
"token-usage-reset-v1"]` markers,
the PickerMux version, fixed
component status enums, a state, allowed actions, and fixed safe issues. Recovery
contains only a known phase and an operation UUID. `tokenUsage` contains a
`schemaVersion: 2`, a fixed availability status, a canonical UTC `resetAt` time
or `null`, and bounded per-provider request counts, last counts, and cumulative
counts. Request counts and cumulative counts are measured since reset; they
may be zero while a last request from before the reset remains. Live bridge
usage requires instance attestation; durable counts can also be read from the
verified installed backend's private usage store while the bridge is stopped.
Missing or invalid usage becomes an unavailable empty
snapshot without changing lifecycle permissions. Older finite status payloads
without usage or with `token-usage-v1` remain readable. The v1 and v2 usage
capabilities are mutually exclusive. The optional `token-performance-v1`
projection carries volatile latest-request timing outside the durable usage
ledger. An available measurement has one duration field. `generationDurationMs`
is provider generation time. `requestDurationMs` is the full observed
LM Studio upstream exchange, measured from its start to clean completion.
The backend protocol includes validated usage for `kolibri`.
`providerConfiguration` projects only
`native-only`, `external`, `not-installed`, or `unknown`; provider identities and
endpoints stay outside that field. `localProviderKind` adds a finite
classification for the Config preset editor. Periodic status excludes
provider ports, model tags, paths, capability URLs, account identifiers,
prompts, credentials, and raw exceptions.

Config uses `local-provider-settings` to read saved preset settings and
`local-provider-preview` to review the selected changes. `local-provider-apply`
requires the corresponding preview token and explicit consent. The presets
accept a loopback port and, for Ollama, exact tags with context sizes. The
backend verifies eligibility and Codex shutdown before activating the
profile. The action returns completion and restart status.

`run` accepts exactly one UTF-8 JSON request from stdin, up to 4,096 bytes,
with a bounded wait. It rejects duplicate or unknown fields, extra requests,
unknown schema versions, and arbitrary action parameters. For example:

```bash
printf '%s\n' '{"schemaVersion":1,"action":"configuration-preview"}' | pickermux companion run
```

The finite actions are `refresh`, `full-refresh`, `open`, `recover`, `certify`, `diagnose`,
`update-check`, `update`, `configuration-preview`, `configuration-apply`,
`lmstudio-default-preview`, `lmstudio-default-apply`, `integration-deactivate`,
`usage-reset`, `uninstall-preview`, and `uninstall`.
Both deliberate `full-refresh` and mismatch-driven `recover` require
`confirmation` containing exactly `quitCodexTwice: true`,
`interruptTasks: true`, and `invalidateCompaction: true`. Configuration apply
requires the exact prior `previewToken` and
`confirmation: {"replaceIntegration": true}`. Paths, provider selections,
executables, and `force` are not part of the request schema.
The LM Studio preview is read-only but available only from the receipt-active
installed source with Codex stopped and an exact native-only configuration. It
returns only the fixed changes and a digest token. Apply requires that exact
token and `confirmation: {"enableBundledLmStudio": true}`, repeats the preview
before and within transactional setup, and accepts no provider, model, endpoint,
credential, or path fields. A nonempty provider configuration fails closed.
Deactivation requires exactly
`confirmation: {"deactivateIntegration": true}` and a freshly verified active
integration with Codex stopped. It is available only through the receipt-owned
installed CLI. The app detects older backends even when both versions are
labelled 0.9.0; the missing capability marker selects its pinned setup backend
before any mutation. Confirm setup to upgrade that CLI before deactivating.
The current payload installs into its own version directory. This keeps the
receipt-owned older payload available during the reviewed upgrade.

`usage-reset` requires exactly
`confirmation: {"resetAccumulatedUsage": true}` and a validated installed
backend with available durable usage. It accepts no provider, path, or count
parameters. Successful `data` reports `action: "usage-reset"`,
`status: "reset"`, the canonical UTC `resetAt`, and
`lastRequestPreserved: true`. This action changes statistics only; it does not
change Codex configuration, provider credentials, or model routing.

`uninstall-preview` returns only fixed removal changes and a digest token.
`uninstall` requires that exact `previewToken` and a confirmation containing
exactly `removePickerMux: true`, `restoreNativeCodex: true`,
`deleteProviderCredentials: true`, and `deleteBackups: true`. A successful
removal result must explicitly report `status: "removed"`, `removed: true`,
`nativeRestored: true`, and `historicalChatsPreserved: true` before the GUI
claims completion. An old toggle-only capability remains readable but cannot
authorize removal.

Successful action output has `schemaVersion`, `ok`, `code`, and a bounded
`data` object. Failures contain a fixed safe code and message, such as
`CODEX_RUNNING`, `CONFIGURATION_CONFLICT`, `ACCOUNT_CACHE_REFRESH_REQUIRED`,
`RECOVERY_PENDING`, or `DISTRIBUTION_INVALID`. Callers must inspect `ok`; a
completed subprocess alone does not mean the action succeeded. Structured
progress uses separate JSON lines on stderr. The app drains that stream and
shows a busy indicator plus recovery state from snapshots.

## Updates and app versions

Update checks run through the pinned backend bundled with the app, so an older
installed CLI can discover the DMG distribution. The endpoint is fixed to the
PickerMux repository's GitHub release API, with bounded HTTPS responses and
redirects. A DMG release requires exactly one stable-named image and one
canonical metadata record binding version, filename, checksum and production
signing status. Ambiguous assets, mixed CLI/DMG packages or invalid metadata
fail closed.

**Download DMG** opens a URL constructed locally from the validated version and
fixed repository and filename. Response-supplied URLs never open a browser.
No image is executed or installed by the update check. The CLI's old `update`
action returns `DOWNLOAD_REQUIRED` for this distribution before downloading
an asset or changing the installation. Immutable historical CLI releases
retain their existing archive/manifest/checksum verification path.

Quit PickerMux, replace its app from the reviewed DMG, eject the image, and
reopen the copied app. If its canonical version is newer than the validated
installed backend, Config offers **Update installed backend**. Keep Codex
closed, ensure its native account cache is ready, and review the setup change.
Updating an inactive installation also activates it. The confirmation explains
that setup can send live model-certification prompts. If a verified older
backend reports a suspension conflict, use this Config action to check for a
recoverable paused installation. The newer bundled backend must verify the
state and obtain a fresh confirmed preview before any change.

Since 0.22.2, the companion automatically presents this existing review after a
successful status check only when the installed backend is validated and older
than the app, the integration is active, Codex is fully closed, the account
cache and compatibility checks are ready, no recovery is pending, and no other
operation or confirmation is in progress. It waits while Codex is running and
does not count that wait as a presented offer. This upgrade path never quits
Codex. One confirmation of the review starts the existing pinned preview/apply
transaction.

The automatic review appears at most once for each app/backend version pair
within the running app process. Cancelling it or encountering an upgrade failure
prevents repeated popups for that pair during the same session. Use
**Config → Update installed backend…** to retry explicitly after addressing
the problem. An inactive, foreign, or unsafe integration receives no automatic
activation offer; the existing manual review remains available when its checks
permit explicit setup. The 0.22.1 app requires the manual Settings action and
does not offer the review automatically.

The explicit setup client proves the newer bundled version matches the app,
validates the installed launcher and pinned backend afresh, and permits only
configuration preview/apply. No equal-version or downgrade activation is
inferred. Setup keeps the installed provider configuration and uses the core's
existing ownership, lock, certification and rollback checks. Normal status,
deactivation, removal and other service actions remain bound to the validated
installed CLI. An action that may have committed is never retried via a
different source. Legacy installations missing required capabilities retain
the separately reviewed bootstrap setup path.

Checksums and metadata trust HTTPS, GitHub and the maintainer account. The
release build additionally verifies Developer ID signatures and accepted,
stapled Apple notarization; a checksum alone does not establish those properties.

## Development and distribution

Use macOS with Apple command-line tools. The Swift package requires Swift 6
tooling and compiles in Swift 5 language mode. Ordinary tests use temporary
files and fake processes and do not install services or touch live credentials.

```bash
npm run verify
swift test --package-path macos
node scripts/build-companion.mjs --output /tmp/pickermux-companion-development
```

Choose a new output directory for each build; the builder refuses to replace
one. The output contains `PickerMux.app`,
`PickerMux-v0.50.0-macos-universal.tar.gz`,
`PickerMux-v0.50.0-macos-universal.dmg`, `companion-manifest.json`, and
`SHA256SUMS`. The universal binary contains `arm64` and `x86_64` slices
targeting macOS 13. The manifest distinguishes `unsigned-development`,
`apple-development` and `developer-id-notarized` artifacts and binds the bundled backend manifest,
archive, and disk image. Its `diskImage` entry records the versioned filename,
SHA-256 digest, `UDZO` format, `HFS+` filesystem, and
`drag-to-applications` installation method. Unsigned development output is for
local validation; it is not evidence of a distributable signed release.

When the selected command-line tools do not match the installed Xcode, use
the full Xcode toolchain for this command without changing the system-wide
selection:

```bash
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer node scripts/build-companion.mjs --output /tmp/pickermux-companion-xcode
```

Login startup uses Apple's ServiceManagement API, which requires a signed app
bundle. A linker-signed executable inside an unsigned bundle is insufficient.
For a local test with an existing Apple Development identity, configure it
outside the repository and choose a fresh output directory:

```bash
PICKERMUX_DEVELOPMENT_SIGNING_IDENTITY="Apple Development: Developer Name (TEAMID1234)" node scripts/build-companion.mjs --development-signed --output /tmp/pickermux-companion-development-signed
```

This mode signs and verifies the complete app before packaging and verifies
its signature again in the read-only mounted DMG. It does not notarize or
claim a Developer ID release. `--development-signed` and `--release` are
mutually exclusive. The default unsigned build remains available for offline
packaging checks; it does not establish working login-startup operations.

For a release, configure an existing Developer ID Application identity and
existing `notarytool` Keychain profile outside the repository.

To check the identity in Xcode, open **Xcode > Settings > Accounts**, select
the account and team, then choose **Manage Certificates**. The required type
is **Developer ID Application**; **Apple Development** is for development.
The certificate and its matching private key must be available locally for
this command-line signing workflow. Xcode can also use cloud-managed
certificates in its Organizer distribution workflow; their availability
does not establish a local `codesign` identity. See Apple's
[signing identity instructions](https://developer.apple.com/documentation/xcode/sharing-your-teams-signing-certificates)
and [cloud-managed certificate guide](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/).

Once the local identity and profile are configured:

```bash
node scripts/build-companion.mjs --release --output /tmp/pickermux-companion-release
```

The build reads `PICKERMUX_SIGNING_IDENTITY` and `PICKERMUX_NOTARY_PROFILE`.
Missing signing configuration fails before a release is produced. The release
path enables the hardened runtime and Apple-event entitlement, verifies the
signature, requires an accepted notarization, staples and validates the
ticket, and assesses the app with Gatekeeper before packaging it. It then
creates a compressed read-only DMG containing exactly the app and
`Applications` pointing to `/Applications`. The image receives its own
Developer ID signature, accepted notarization, stapled ticket, signature
validation, and Gatekeeper assessment. Both release assets are checksummed
after their final signatures and tickets are applied.

Every build checks disk-image integrity and format and mounts it read-only
to verify the complete app tree against the packaged bundle before unmounting
it. Unexpected entries, altered app bytes or modes, and a changed Applications
shortcut fail the build. These checks do not open the app or run setup.

The `macOS companion` workflow tests Swift and build boundaries and retains
unsigned development archive and DMG artifacts. Its separately dispatched
signed-release job requires the protected `companion-signing` environment
and provisioned macOS runner labeled `pickermux-signing`; it retains both
assets for release review.
That review workflow does not publish a GitHub release. The separate tag
workflow in `release.yml` runs the verification and protected signing gates,
then publishes only the stable-named DMG. Manifests and checksum files remain
internal; the DMG checksum and bound metadata record appear in the release
body. See the [release procedure](RELEASING.md) for production prerequisites
and independent public-download verification.

## Acceptance status

The maintainer tested the 0.30.0 candidate and approved release on
6 October 2026, including the compact menu and Config token reset. Public
distribution additionally requires the production signing and download checks
in [Releasing PickerMux](RELEASING.md).

The maintainer confirmed the 0.8.3 live baseline on 1 October 2026. That is
the working starting point for 0.9.0 and does not validate new app behavior.
Offline Node/Swift tests and an unsigned universal build cannot establish the
following live checks:

- Native app startup, menu actions, and a matching installed CLI on macOS.
- Apple-event/TCC approval and denial, refused graceful quit, actual Codex
  update recovery, interruption/resume, and historical chat opening.
- Confirmed Ollama switching, restored eventual uninstall, and failure with
  intentional user edits on the target installation.
- Login startup, notification authorization, and an opt-in refresh after
  Codex fully closes.
- A real signed/notarized app and DMG, drag-to-install/open after ejecting the
  image, and app/CLI upgrade through the release channel.

Apply the relevant release acceptance checks to each candidate. The release build requires a usable
Developer ID Application identity with its private key and an existing
notarytool Keychain profile. An Apple Development identity does not fulfill
this distribution requirement. Offline tests and development artifacts do
not demonstrate successful signing or notarization.
