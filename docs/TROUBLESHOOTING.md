# Troubleshooting

Start with deterministic diagnostics:

```bash
pickermux status
pickermux doctor
```

Use `doctor --live` only when the static checks pass and a real model inference
is needed.

## Companion cannot find or validate the CLI or Node.js

The optional menu-bar app requires macOS 13+ and Node.js 22.15.0+ installed in
`/opt/homebrew/bin`, `/usr/local/bin`, or `/usr/bin`. A Node runtime added only
by a shell profile is unavailable to the app's narrow process environment.
The panel keeps **Config…**, **Help…**, and **Quit** visible even before a
backend status is available. Use **Config → Check status** to retry. **Help…**
explains the supported locations and links to the official Node.js downloads
and this guide.

If Node.js is missing or too old, install a supported runtime from
[Node.js downloads](https://nodejs.org/en/download) or through the existing
Homebrew installation, then choose **Config → Check status**. The app does not
start a terminal or install Node.js automatically. An installed runtime that cannot
be verified needs review of its installation rather than repeated setup.
Keep credentials out of shell workarounds and app launch arguments.

Standard Homebrew Node.js installations are supported, including the
administrator-group-writable Homebrew `bin` and `Cellar` directories. Earlier
companion builds incorrectly rejected that normal layout and displayed an install-Node
message even when a supported version was present. The corrected validator
recognizes only those exact standard directories under `/opt/homebrew` or
`/usr/local`; it continues to reject unsafe executable ownership,
world-writable directories, unsafe link targets, and untrusted ancestors.
Update the companion and retry status instead of
changing Homebrew permissions to work around the old check.

Bridge actions appear only after a validated status grants them. A Node.js
failure does not authorize configuration setup, refresh, recovery, or an
update. Copying the app from the DMG installs its bundle; enable the top switch
once status is available to authorize automatic setup if the integration is
not installed yet.

The app validates the receipt-owned launcher, current pointer, source
inventory, and bounded protocol output. It can fall back to its verified
bundled backend for read-only checks and explicitly authorized configuration
setup when the installed CLI is absent or predates the protocol. Other
mutations require the active installed CLI. If ownership validation fails,
review the CLI installation; replacing receipts or disabling checks is not a
recovery procedure.

App and CLI version differences are shown in the panel. Install the matching
reviewed app build after a CLI update. An unsigned development build does not
prove that a signed/notarized app is available; see
[the companion guide](MACOS_COMPANION.md#development-and-distribution).

## Companion configuration preview is blocked or stale

An Ollama or other gateway owns the same root catalog and gateway fields that
PickerMux uses. Fully quit Codex, ensure its signed-in account cache matches
the installed client, then enable **Use PickerMux in Codex** to authorize the
switch. The automatically acquired preview is bound to the inspected
configuration and receipt; after any edit, request a fresh preview.

## Companion cannot enable PickerMux in Codex

Copying the app from a DMG installs the menu-bar utility. Turn on
**Use PickerMux in Codex** to authorize automatic CLI/bridge setup. First
installation is shown as setup required; the absence of a compatibility
manifest alone does not mean that Codex was updated.

Setup needs Codex fully closed, its account model cache matching the installed
client, and loaded external models at the configured provider. The default
provider is LM Studio. If the app reports a provider unavailable, start its
server. If it reports no loaded models, load a model before retrying. For
Ollama, start its local server and select **Ollama** under **Config → Local
provider**. [Local provider presets](CONFIGURATION.md#local-provider-presets).

From 0.9.3, setup reports separate fixed messages for a refused connection,
timeout, denied access during discovery, HTTP 401/403 authentication, and malformed or
unsupported discovery responses. A general setup failure does not imply that
the server is stopped. For authentication, review the configured provider's
credential settings without changing native Codex authentication. For an
invalid response, check that the configured endpoint serves a supported model
API; setup stops rather than guessing a schema. For denied access, review the
app's access before retrying; do not disable system protections.

The displayed error records the last setup attempt. **Config → Check status**
checks the installation and Codex state without testing provider connectivity. After
starting the server or fixing the reported prerequisite, turn the switch on
again to retry setup. The 0.9.3 panel uses larger primary text and controls.

For an account-cache message, open signed-in Codex until the native picker has
loaded, fully quit it with Command-Q, and check status again. Do not delete
native authentication or replace ownership receipts to work around setup.

The toggle follows the verified integration rather than a pending UI choice.
Cancellation or a failure leaves its actual state visible. An installation can
remain active after incomplete model certification; its unverified routes stay
conservative and the app offers the existing certification recovery.

An older CLI can lack toggle support even if its displayed version matches the
app. The new app uses its pinned setup backend when the required feature marker
is absent. Confirm the offered setup upgrade first; only the current
receipt-owned CLI can deactivate its bridge. Edited suspended configuration
and pending full-refresh recovery block toggle changes until reviewed.

## Integration needs review after an unrelated Codex setting change

**Integration needs review** means the companion could not verify the current
configuration ownership. It does not by itself establish that the bridge or
LM Studio stopped. In 0.20.1 and earlier, a root `service_tier` assignment
inserted inside PickerMux's marked root block changes its recorded digest and
can trigger this warning even without a manual edit. `service_tier` is an
ordinary string-valued [Codex configuration setting](https://learn.chatgpt.com/docs/config-file/config-reference)
and is not owned by PickerMux.

The [0.22.0 backend](../CHANGELOG.md#0220---2026-10-02) accepts exactly
one unambiguous, nonempty string assignment there only when excluding that
line reproduces the receipt's managed-block digest, including the existing
allowance for model and reasoning selection changes. It preserves the original
`service_tier` bytes during selection, migration, deactivation, suspension, and
ordinary or native-restoring uninstall. Malformed, duplicate, or dotted
assignments and other managed routing edits still block changes. Updating the
source checkout or replacing only the app does not update the installed backend;
review **Config → Update installed backend…** in the matching current app.

For an installed release affected only by this extra line, the narrow manual
workaround is:

1. Fully quit Codex with **Command-Q**.
2. In your Codex `config.toml`, locate the root block between
   `# >>> lm-studio-model-router:p2 root >>>` and
   `# <<< lm-studio-model-router:p2 root <<<`.
3. Move the **same existing `service_tier` assignment line**, including its
   value and any inline comment, immediately before the root begin marker.
   Keep it in the global TOML root, before the first table. Do not copy the line
   or place it below a provider table, which would change its scope.
4. Save and choose **Config → Check status** in PickerMux before reopening Codex.

This workaround requires no reinstall, purge, receipt edit, or change to
provider settings when the extra `service_tier` line is the sole ownership
conflict. If the block has other changes, the line is ambiguous, or status
still reports a conflict, preserve the configuration and review the reported
issue instead of moving further settings or bypassing the ownership check.

## Local provider presets are unavailable

Use PickerMux 0.50.0 or newer and fully quit Codex before reviewing and
applying the preset. If PickerMux is paused, re-enable it or use the reviewed
recovery below when offered. A changed configuration requires a fresh review.

If you use a remote endpoint, custom URL path, provider credentials, or
multiple configured providers, apply provider changes through the CLI.
[Provider configuration changes](CONFIGURATION.md#provider-configuration-changes).

### Restore a paused local-provider setup

If PickerMux reports `suspension-conflict` while its backend is missing,
0.50.1 can recover a verified paused local setup whose inert historical
provider table has been removed. Fully quit Codex with **Command-Q**, keep
the selected provider running, and choose it in **Config → Local provider**.
Review and confirm the recovery, then reopen Codex.

The review requires an unambiguous native Codex configuration and verified
retained PickerMux settings and backup. If the previous launcher is still
present, PickerMux checks it against its canonical launcher before adopting
it. Recovery keeps unrelated native edits and the original uninstall backup.
If the review is unavailable, use **Config → Check status** to identify the
remaining configuration conflict.

## Ollama models or output speed are missing

Check that Ollama Desktop or `ollama serve` is running. Confirm that
`/api/version` at `http://127.0.0.1:11434` reports Ollama 0.18.1 or newer,
then compare the configured port and full tag against Ollama’s settings and
`ollama list`. PickerMux requires an exact local text model tag and a context
size within the model’s reported limit.

If the adapter discovers the model but it is missing from Codex, fully quit
Codex, apply the reviewed configuration or refresh the picker, then reopen
Codex. If you used Ollama’s direct ChatGPT integration, turn off that
integration in Ollama’s **Apps** while leaving Ollama Desktop running.
[Ollama configuration and activation](CONFIGURATION.md#ollama).

Open a new text chat in Codex, select the Ollama model, and send a short
prompt. Wait for the response and the next PickerMux status poll.
The menu’s **Output speed** needs Ollama to provide a valid generation
duration and matching counts for the latest request. After a bridge restart,
complete a new model request to obtain a fresh measurement.
[Token usage and timing](MACOS_COMPANION.md#token-usage).

## Ollama live activity or thinking is missing

Check the versions of PickerMux.app and the installed backend in **Config**.
Both must be at 0.52.0 or newer. Fully quit Codex before reviewing a backend
update. Reopen Codex, select a local Ollama model, send a prompt, and open
PickerMux’s menu while the request is running.

If the **Ollama Thinking** window stays empty, check the selected model’s
reasoning setting in Codex. Turn on **Show thinking** in the PickerMux menu
to open the window. The display starts with the next thinking text Ollama sends.
A short request can finish before the next live update. Exact counts and
generation speed remain available in **Token usage** when Ollama reports
them.
[Ollama reasoning settings](CONFIGURATION.md#ollama-reasoning-settings).

## PickerMux rejects an Ollama request before generation

HTTP 400 with `OLLAMA_REQUEST_UNSUPPORTED` means PickerMux rejected that
request before Ollama began generation. A certified model can hit this error
if the request contains an unsupported shape.

If the chat carries opaque compacted history from another model, PickerMux
can report `OLLAMA_COMPACTED_HISTORY_UNSUPPORTED`. Continue with the model
that created the checkpoint or start a new Ollama chat with a brief handoff.

If context compaction succeeded and the next request fails after another
Codex chat delegated work to this one, update the installed backend to
PickerMux 0.54.2 or newer. Then reopen Codex and retry in the affected chat.

PickerMux 0.51.1 accepts larger function inventories within the existing
request-size bounds and accepts valid Codex `request_country` metadata.
PickerMux leaves that metadata out of the request to Ollama. Fully quit
Codex, update the app and installed backend, then reopen Codex and retry
the turn. Existing matching Direct receipts can be reused.

If the request is still rejected, report the fixed code and app and backend
versions. Keep the original request body private.

## An Ollama chat fails during context compaction

An error beginning with `Error running remote compact task` after successful
tool calls means Codex stopped while trying to summarize the conversation
history. PickerMux 0.53.0 can report `OLLAMA_REQUEST_UNSUPPORTED` here after
the preceding tool calls have already completed. On that backend, continue
in a fresh chat with a brief handoff that records what already ran and what
remains.

Supported V2 compaction uses the same Direct-certified Ollama model.
`INVALID_COMPACTION_REQUEST` indicates an unsupported compaction request.
`COMPACTION_FAILED` means the previous chat history was retained. A fixed
diagnostic in the error message can explain the failure.

| Diagnostic | Meaning |
| --- | --- |
| `OLLAMA_COMPACTION_OUTPUT_LIMIT` | Ollama reached its output limit. If a larger summary budget fits the configured context, PickerMux retries once before returning this error. |
| `OLLAMA_COMPACTION_EMPTY_SUMMARY` | Ollama stopped without visible summary text. |
| `OLLAMA_COMPACTION_SUMMARY_TOO_LARGE` | The summary exceeds the checkpoint's byte limit. |

If the failure persists, start a new chat with a short handoff recording
what ran and what remains. Give the app and backend versions and the fixed
diagnostic when reporting a failure. Keep the chat and summary private.
[Ollama context compaction](CONFIGURATION.md#ollama-context-compaction).

## An Ollama request fails while generating

If a short question spends minutes in **Preparing**, check the input
count in **Last model request**. A large tool list can dominate the first
turn. Update the app and installed backend to 0.56.0 or later for the
[short text optimization](CONFIGURATION.md#ollama-tool-certification).
Tool requests can still take time to process the full list.

Ollama can start `/api/chat` with HTTP 200 and then fail during generation.
PickerMux 0.52.1 distinguishes failures in certified tool calls and incomplete
streams. Codex receives at most one tool call per reply. If Ollama sends
several optional calls, PickerMux validates the full response and passes
only the first. Codex can supply its result and let the model request
another in the next reply. When Ollama selects an unadvertised function on
an ordinary Direct-certified request with optional tools, PickerMux can
retry generation once if it has sent no response to Codex. The original
request's total timeout still applies. From 0.54.4, PickerMux also holds the
first 64 KiB of answer text while it validates a retryable stream. The Thinking
window updates during that time. If the stream exceeds the buffer and has sent
output to Codex, or Ollama repeats the mistake, PickerMux returns the error.

If an ordinary Ollama request reaches `UPSTREAM_TOTAL_TIMEOUT`, resume
with a smaller step at a lower Thinking level offered by the same certified
model. Lower Thinking can reduce generation time. PickerMux keeps the
configured total limit for the request, including any tool retry.

| Code | Meaning |
| --- | --- |
| `OLLAMA_GENERATION_FAILED` | Ollama reported a generation failure in the response body. Retry with a short prompt in a new text chat. If it repeats, note the fixed code and the time of the request to check against Ollama’s server log. |
| `OLLAMA_PARSER_UNKNOWN_TOOL` | Ollama's parser reported a tool name outside the current list. PickerMux can retry once for an optional call before any visible output. Ask for one available operation if the error persists. |
| `OLLAMA_PARSER_INCOMPLETE_CALL` | Ollama's parser reached the end of a tool call without a complete name or argument object. Retry with a smaller step. |
| `OLLAMA_TOOL_OUTPUT_UNSUPPORTED` | Ollama returned a tool-call field without permission to use tools. Certify the local model for Direct tools, or choose a native or certified model with the tools needed by your task. |
| `OLLAMA_MULTIPLE_TOOL_CALLS` | Ollama returned more calls than the request permits, including calls spread across stream chunks. Ask for one tool call per reply and wait for its result. |
| `OLLAMA_TOOL_CALL_NOT_ADVERTISED` | Ollama chose a function that PickerMux had not made available for that request. |
| `OLLAMA_TOOL_CALL_INVALID` | PickerMux could not validate the returned tool call. The fixed marker in the message identifies the failed check. |
| `OLLAMA_TOOL_CALL_TRUNCATED` | Ollama reached the output limit while returning a tool call. |
| `OLLAMA_STREAM_INCOMPLETE` | The Ollama stream ended without a valid completion frame. |

Invalid call markers distinguish the tool frame (`OLLAMA_TOOL_FRAME`), its
call envelope (`OLLAMA_TOOL_ENVELOPE`), call index (`OLLAMA_TOOL_INDEX`),
argument values (`OLLAMA_TOOL_ARGUMENTS`), argument size
(`OLLAMA_TOOL_ARGUMENT_LIMIT`), and the fixed marker for an argumentless
tool (`OLLAMA_TOOL_MARKER`). Share the code and marker when reporting a
failure.

To get these diagnostics, fully quit Codex and update PickerMux.app and its
installed backend. Matching Direct receipts remain usable. Reopen Codex
and retry the task from its current state. Earlier model requests in the
same turn may already have run tools.

If Codex is still using an older catalog, fully quit it with **Command-Q**,
choose **Refresh picker** in PickerMux, then reopen Codex and start a short
text chat with the Ollama model. Keep the server available while refreshing.

A generic `UPSTREAM_RESPONSE_ERROR` can still indicate an unreadable or
unsupported response. If you report a failure, share the fixed code, app
and backend versions, and whether a new text chat reproduces it. Keep the
raw provider log, requests, and responses private.
[Ollama server logs](https://docs.ollama.com/troubleshooting).

## Ollama follow-up turns fail

If a plain Ollama text chat starts successfully and a later turn fails with
`UNSUPPORTED_TOOL_CHOICE`, Codex may have added Page context. This can happen
even with no Page open. Upgrade PickerMux and its installed backend to 0.50.3
or newer. Fully quit Codex with **Command-Q**, choose **Refresh picker**,
open Codex again, and retry in the same chat. PickerMux recognizes these Page
context records and keeps their content outside the Ollama request.

An Ollama chat can continue with previous text messages. If a text-only route
encounters actual tool history, start a new Ollama text chat. To use the tools
offered by Codex, choose a native model or complete
[Ollama tool certification](CONFIGURATION.md#ollama-tool-certification).

## Ollama does not accept a screenshot

For `OLLAMA_IMAGE_NOT_CERTIFIED`, use a local Ollama model that reports vision.
Keep Ollama running, fully quit Codex, and choose **Certify models…** in the
PickerMux menu. Reopen Codex after the image check passes to load the updated
picker. After an Ollama version, model, or context change, refresh and certify
again if the image certification no longer matches.

For `OLLAMA_IMAGE_UNSUPPORTED`, attach a PNG, JPEG, or WebP directly in the
Codex composer. For `BODY_TOO_LARGE`, try a smaller image or a new chat with
less history. If Ollama cannot compact history with attachments, start a
new chat with the relevant screenshot and a short recap.
[Ollama image attachments](CONFIGURATION.md#ollama-image-attachments).

## Companion buttons appear unresponsive

Use the 0.9.2 companion or newer. Earlier builds could drop a manual status
request during polling and open configuration or modal alerts from the transient
menu panel. The corrected app queues manual checks, always shows their result
time, and opens Config and Help in their own reusable windows. Enabling the
top switch installs automatically without the old second popup. Recovery and
software updates use a separate asynchronous confirmation window.

A busy indicator and elapsed time mean the requested operation is still
running. Installation can take several minutes while loaded models are
certified. If a fixed model-server error appears, start the configured provider
and load a model, then retry; reopening Config or checking status cannot
satisfy that setup prerequisite. Update checks and their results are in Config.

Modified managed blocks, ambiguous root assignments, unknown ownership state,
or an interrupted recovery prevent automatic switching. Keep the original
bytes and review the conflict. The app has no force option. Ordinary uninstall
uses the verified pre-switch backup to restore the former gateway. Historical
`model_bridge` aliases remain necessary for old chats and must not be removed
as cosmetic cleanup.

An active root `profile` selector also blocks integration setup or migration.
A fresh configuration reports `integration-conflict`; a managed one is
inconsistent. Review the profile selection explicitly before retrying instead
of deleting ownership markers or choosing a gateway by guesswork.

## Companion refresh, update, or repair is unavailable

Refresh, certification, updates, and configuration changes require Codex to be
fully quit with `Command-Q`. Closing its last window does not establish that
state. The optional automatic refresh runs only once after an observed full
close while the installation is ready; it does not resolve a cache/version or
configuration conflict.

Use **Config → Check status** or the safe structured CLI snapshot:

```bash
pickermux companion status
```

`CODEX_RUNNING` requires a normal full quit. `BUSY` requires waiting for the
other lifecycle operation. `DISTRIBUTION_INVALID` requires review of the
installed CLI ownership. `ACCOUNT_CACHE_REFRESH_REQUIRED` or `UPDATE_REQUIRED`
directs you to confirmed account-cache recovery. `RECOVERY_PENDING` requires
resuming that checkpoint, with renewed confirmation, before another mutation.
`CONFIGURATION_CONFLICT` requires review or a fresh configuration preview.

`UPDATE_UNAVAILABLE` can be retried after connectivity returns.
`UPDATE_INVALID` means release integrity/schema validation failed; do not
execute the refused payload or bypass checksums. `UPDATE_UNSUPPORTED` requires
review of the runtime or available release package. Software updates do not
automatically replace the running app bundle.
`DOWNLOAD_REQUIRED` means the new release is distributed as a DMG. Download
and replace the app, then review **Update installed backend** in Config.
An older installed CLI can remain the source for safe deactivation and removal.

### The app is newer but the installed backend still uses the old version

Copying a new app from the DMG changes the app bundle; the installed CLI and
bridge need their own reviewed upgrade. In the 0.22.1 app, fully quit
Codex and choose **Settings → Update installed backend…**. Review the versions
and confirm the proposed setup. Existing provider configuration and valid
certifications are preserved through the normal activation and rollback checks.

Since 0.22.2, the companion presents that review automatically once a successful
status check confirms an active, validated integration with an older backend,
Codex fully closed, ready cache and compatibility checks, no pending recovery,
and no operation or confirmation in progress. The menu's version guidance and
Config action remain available while Codex runs. Quit Codex normally when
you are ready; closing a window is insufficient. Waiting for Codex to close
does not consume the automatic offer.

After cancellation or a failed upgrade, the automatic popup does not repeat for
the same app/backend version pair in that app process. Address the reported
problem and retry manually through Config. The app does not automatically
activate an inactive, foreign, or unsafe integration, and it does not quit
Codex to make an upgrade possible. Confirming the review once uses the same
pinned setup transaction; no second confirmation is required. The 0.22.1 app
requires the manual Settings review.

If an operation times out or the app closes, recheck status before retrying.
The recovery helper runs independently once armed. Setup can also retain a
committed installation when certification is incomplete; use the existing
[certification recovery](#installation-completes-but-model-certification-does-not)
instead of assuming the old version remains active.

### Codex settings changed while PickerMux was off

After upgrading the app to 0.41.0, fully quit Codex with **Command-Q**. If the
installed backend is older and reports `suspension-conflict`, choose
**Config → Update installed backend…**. The new app checks the paused
installation with its verified bundled backend. If the installed backend
already reports `deactivated-changed`, turn on **Use PickerMux in Codex** to
open the review.

The review lists any native model, provider or reasoning setting that PickerMux
will manage again. If you confirm, setup preserves your other Codex settings
and the existing provider configuration. Standard CLI uninstall restores the
original picker settings. Keep your configured provider models available for
setup and reopen Codex when it finishes.

If the review is unavailable, check status. A changed historical alias,
ambiguous routing, a changed backup or a pending full refresh requires its
own recovery. If settings changed after opening the review, check status and
open a fresh preview.

## Companion login startup, notifications, or Apple events are denied

An unavailable removal button does not always mean the CLI needs an update.
When installation, managed configuration and service are absent and no
integration is active, there is nothing left for the backend to remove. Quit
PickerMux, move the remaining app to the Trash and reopen Codex. Unknown or
partial state, a running Codex, pending repair and missing backend capabilities
have distinct removal messages and retain their safety checks.

If complete removal reports that login startup could not be disabled or
verified, the backend purge has not run: the integration and CLI are retained.
Companion 0.9.6 fixes the earlier false failure for an already-absent login
registration. It waits for macOS unregister completion and still stops on
permission, signature or registration errors. Install the corrected app and
retry **Config → Remove PickerMux completely…** with Codex fully closed.
The installed CLI must support native removal (0.9.5 or newer).

Enable login startup and notifications only through the app's settings.
Review **System Settings > General > Login Items**, notification authorization,
or **Privacy & Security > Automation** when macOS asks for approval. A refused
or timed-out graceful Codex quit leaves recovery pending or blocked; it never
authorizes a forced Codex kill. Save work, quit Codex normally, check status,
and explicitly resume the validated repair.

The new companion's real TCC, login-start, notification, and Codex-update
acceptance checks are separate from the maintainer-confirmed 0.8.3 live
baseline. An offline test or unsigned build cannot establish those permissions
or a successful signed/notarized distribution.

## Historical chats cannot load `model_bridge`

An older `pickermux uninstall` or `uninstall --remove-cli` can remove the
`model_bridge` provider table while old chats still name that provider. Codex
may then say it cannot load `config.toml` because “Model provider
`model_bridge` not found.” The repair restores a provider definition only so
those chats can open. It does not restart PickerMux or make that provider usable.

Fully quit Codex Desktop with `Command-Q`, then run the version-pinned 0.8.3
recovery installer. It verifies the release payload and invokes only the
repair, without setup, LM Studio, or a current account model cache:

```bash
/usr/bin/curl --proto '=https' --proto-redir '=https' --tlsv1.2 -fsSL https://github.com/patrickschiller/pickermux/releases/download/v0.8.3/install.sh | /bin/sh -s -- --repair-chats
```

From a trusted local 0.8.3 source checkout, you can instead run
`node bin/pickermux.mjs repair-chats` from the repository root. Reopen Codex
and the affected chat after repair. The inert `model_bridge` table points to
loopback port zero and cannot serve a turn. Changing the selected model may
leave the chat's saved provider unchanged; follow
[native-provider recovery](#reconnecting-in-an-old-chat-after-deactivation-or-uninstall)
before continuing it natively. If you want PickerMux again, first let the signed-in
native picker refresh its account model cache, fully quit Codex, and then install the [current DMG](../README.md#install) and enable its Codex switch.

The installed 0.8.3 CLI also offers `pickermux repair-chats [--json]`.
The installer mode helps when the old CLI lacks that command or setup is
blocked by a stale cache. The repair is idempotent. It refuses an active
installation, managed markers, a foreign or modified `model_bridge` table, and
other ambiguous configuration state rather than overwriting it. Review such a
failure with `pickermux status` and `pickermux doctor` where available; do not
delete a provider table or use `--force` to bypass ownership checks.

Starting with 0.8.2, normal uninstall and `uninstall --remove-cli` for the
canonical `model_bridge` integration leave this same inert compatibility table.
Full purge already preserved it.

## `Failed to read the Codex client version`

PickerMux 0.7.5 checks the older
`/Applications/ChatGPT.app/Contents/Resources/codex` location, then `codex` on
`PATH`. Newer app bundles put the executable inside `codex-cli/CodexCLI.app`.
When the old location and a usable `PATH` command are absent, setup cannot read
the client version. You can check the newer bundled executable directly:

```bash
/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex --version
```

Upgrade using the [current DMG and reviewed backend setup](TECHNICAL_GUIDE.md#installation-and-upgrades).
Rerunning the 0.7.5 installer does not include the fix. Version 0.7.6 detects
both bundled layouts and continues to validate the exact client version and
catalog. A successful version check alone does not establish full
compatibility.

If `CODEX_BINARY` is set, confirm that it points to the intended bundled
executable. It overrides automatic discovery and is not saved to the installed
service. See [discovery order](CONFIGURATION.md#codex-executable-discovery).

## Simulator connections fail inside Codex

A `CoreSimulatorService` connection error or `simdiskimaged` failure does not
by itself prove that Xcode or the Simulator is broken. Codex's execution sandbox
can block access to these macOS services even when they work outside it.
First check the selected tools with `xcode-select -p` and
`xcrun --find simctl`. `xcrun --find xcodebuild` checks the Xcode build tool;
`xcrun --find xcode` is not a valid Xcode availability test.

If full Xcode is installed at the standard location, a read-only check is:

```bash
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcrun simctl list devices available
```

Keep the assignment and command on one line. It selects the tools for this
process without changing the global developer directory. It does not grant
access through the execution sandbox.

Version 0.31.2 adds guidance for certified external models to check the failure
and request that same narrowly scoped command through Codex's approval flow,
using `sandbox_permissions: "require_escalated"` and a justification only
when the supplied tool schema and current policy allow it. Codex may ask the
user to approve the command. A denied or unavailable request must be respected;
commands with possible side effects require a safe-retry check. The hint does
not change permissions, disable the sandbox or restart services. It cannot
guarantee that every model will choose the correct recovery.

Upgrade the installed backend, refresh the picker, then fully quit and reopen
Codex to load the guidance. Matching tool certifications and previously sealed
compacted history remain valid. Native and text-only model instructions are
unchanged. If an approved invocation outside the sandbox also fails, continue
investigating Xcode and CoreSimulator rather than assuming a sandbox cause.

## Automatic approval fails with INVALID_COMPACTION_STATE after Ollama compaction

PickerMux 0.55.0 lets the native automatic reviewer read a PickerMux checkpoint
from the original Direct-certified Ollama route. Update the app and installed
backend, reopen Codex and retry the action through the usual approval flow.
The native reviewer receives the summary as untrusted assistant context
and decides whether to approve the action.

A rejected checkpoint on 0.55.0 can indicate a changed route or certification.
Check the selected model and the installed backend version. Automatic review
sends this context to OpenAI even when the task model is local.

## Automatic approval fails with COMPACTION_STATE_ROUTE_MISMATCH

Before 0.40.0, Codex's native automatic reviewer could receive a PickerMux
checkpoint from a local model and hit the ordinary model-switch guard. The
review failed before the proposed command ran; the error was not a safety
decision about the command itself.

Upgrade the app and installed backend to 0.40.0, then refresh the picker and
fully quit and reopen Codex. Existing matching tool certifications and sealed
LM Studio history remain valid. PickerMux now recognizes the reviewed native
Guardian request markers, authenticates the checkpoint against its exact
current external source and supplies the summary as untrusted assistant
context to the native reviewer. Codex continues to approve or deny the action.
Automatic review sends this context to OpenAI even when the task model is local.

This does not authorize switching the task itself to another provider with
local encrypted history. Such switches still fail closed. Missing or malformed
Guardian markers, unknown review modes, stale/changed model bindings, unavailable
source certifications and mixed checkpoints also remain blocked. Complete
certification recovery when reported rather than editing state or bypassing the
sandbox. If needed, use Codex's manual approval mode for the specific command.
Do not delete the old history or disable approval checks to force recovery.
`REVIEW_SERVICE_ERROR` means the native service could not complete the review;
check Codex's native account availability. Provider API keys do not authorize
this native operation. Native error details are deliberately redacted.

## Automatic approval fails with HTTP 502 after the 0.40.1 upgrade

`Automatic approval review failed: unexpected status 502 Bad Gateway: The
upstream response could not be read or validated` identifies a response failure
before the proposed command executes. It does not establish an Xcode,
CoreSimulator or command-sandbox failure.

In 0.40.0 and 0.40.1, PickerMux's review response guard rejected known native
transport events outside the `response.*` family, including metadata and timing
events around a successful completion. That deterministic compatibility error
also produced this public 502. The corrected guard admits only the exact known
native metadata names while preserving response bytes, completion requirements,
error redaction, source authentication and Codex's approval decision.

Upgrade both the app and installed backend to 0.40.2 or newer,
fully quit and reopen Codex, then retry the approval. Existing matching
certifications and sealed history remain valid. The same generic 502 can still
occur on 0.40.2 for another malformed, compressed, interrupted or unsupported
response. Its old public text does not identify the failed check, even after
confirming that both app and backend are current.

The diagnostic update adds a fixed `REVIEW_*` marker to the public error text
for projected Guardian replies. It preserves every existing response check;
it does not grant approval or establish that the recurring live failure has
been fixed. Use the marker to identify the next investigation:

| Diagnostic marker | Failed check |
| --- | --- |
| `REVIEW_HTTP_STATUS`, `REVIEW_REPORTED_ERROR` | Native HTTP failure or a reported error/failed or incomplete response. Native details remain redacted. |
| `REVIEW_CONTENT_TYPE`, `REVIEW_CONTENT_ENCODING` | Unsupported response format or compressed response despite the identity request. |
| `REVIEW_BODY_TOO_LARGE`, `REVIEW_INVALID_UTF8`, `REVIEW_INVALID_JSON` | Response size bound or text/JSON decoding. |
| `REVIEW_RESPONSE_SHAPE`, `REVIEW_COMPLETION_ID`, `REVIEW_COMPLETION_STATUS`, `REVIEW_COMPLETION_OUTPUT` | Response or successful-completion structure. |
| `REVIEW_EVENT_WITHOUT_DATA`, `REVIEW_EVENT_TYPE`, `REVIEW_EVENT_NAME` | SSE data, event type or event-name consistency. |
| `REVIEW_DONE_ORDER`, `REVIEW_DATA_AFTER_DONE`, `REVIEW_DATA_AFTER_COMPLETION`, `REVIEW_MISSING_COMPLETION` | SSE completion or terminal ordering. |
| `REVIEW_STREAM_READ`, `REVIEW_STREAM_ABORTED` | Upstream response read failure or interrupted transport. |

`REVIEW_STREAM_READ_AFTER_COMPLETION` and
`REVIEW_STREAM_ABORTED_AFTER_COMPLETION` mean the bounded bytes received before
the transport failure already passed the complete response validator. The
request still fails under the existing transport rule; this suffix does not
authorize the action or turn the interrupted reply into a successful review.
General connection and timeout errors retain their existing separate codes
and messages without a `REVIEW_*` suffix.

Record both app and installed-backend versions, the time and the fixed marker
when reporting a recurrence. Do not share private capability URLs from the
surrounding tool error. No raw review payloads, header values, event names,
identifiers, prompts or credentials are added to logs or stored by this
diagnostic change. An old error without a marker cannot be classified
retroactively; a new attempt with the updated backend is needed. A failed
review still means the proposed command was not executed.

For an eventual Simulator command, use
`DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcrun simctl list devices available`.
`DEVELOPMENT_DIR` is a different variable and does not select Xcode for `xcrun`.
That typo matters only once approval succeeds and the command actually runs.

## LM Studio immediately rejects `output.encrypted_content`

`Invalid enum value. Expected 'reasoning.encrypted_content' |
'message.output_text.logprobs', received 'output.encrypted_content'` is an
LM Studio request-schema failure before inference. Newer Codex clients can ask
for native encrypted output-token replay; LM Studio does not implement that
include selector. This is independent of Keychain access, Simulator services
and command approvals.

The corrected adapter removes exactly `output.encrypted_content` alongside the
older unsupported encrypted-reasoning request. Other include selectors and all
native requests keep their existing behavior. Upgrade the app and installed
backend to 0.40.1 or newer, then fully quit and reopen
Codex and retry. Replacing the app alone does not update an older installed
backend. Matching model certifications and sealed compaction history remain
valid; no recertification, history deletion or replay-setting change is needed.

## LM Studio immediately reports invalid type for input

`Invalid type for 'input'` with code `invalid_union` can come from
the native `configuration_update` item Codex 0.171 sends when a picker model
advertises support for changing reasoning effort within the conversation
history. Older PickerMux catalogs can pass this flag from the native donor to
an LM Studio model. LM Studio 0.4.28+2 can reject the first turn at input
validation before any inference.

Fully quit Codex, apply the 0.41.2 or newer
[backend upgrade](TECHNICAL_GUIDE.md#installation-and-upgrades), and use
**Refresh picker** with Codex closed. Reopen Codex and retry the failed turn in
the same chat. With the corrected catalog, Codex filters these items from the
request and uses the selected effort directly. Existing matching model
certifications remain valid. If the error occurs after a tool call, also see
[the compaction-specific failure](#lm-studio-reports-invalid-type-for-input-after-a-tool-call).

## LM Studio reports `Channel Error` or a context-length failure

`Channel Error` can wrap different inference failures. Read the nested error
in LM Studio's diagnostics before changing configuration. For an LM Link
model, the detailed error may also be on the device running the model. Share
only the relevant redacted error, not the full request or log.

### `System message must be at the beginning`

An inner error such as `Engine protocol predict request returned 500` followed
by `Jinja Exception: System message must be at the beginning.` identifies a
prompt-template failure. Strict Qwen templates can reject a second system
message. PickerMux 0.6.0 merges system/developer input but still forwards
top-level `instructions` separately, so a request containing both can produce
two system messages in LM Studio. Multiple system/developer messages are also
covered by an [LM Studio error report](https://github.com/lmstudio-ai/lmstudio-bug-tracker/issues/2298).

This explains why a short question can work in LM Studio's chat UI while its
Codex Responses API request fails: the API request carries a different
instruction structure. With LM Link, `http://127.0.0.1:1234/v1` remains the
correct target for the local LM Studio server, which forwards inference to
the linked device. See [LM Studio's API guidance](https://lmstudio.ai/docs/developer/core/lmlink).
Increasing context or changing reasoning levels does not address this Jinja
error.

This is fixed in [PickerMux 0.6.1](../CHANGELOG.md#061---2026-09-13).
It incorporates top-level instructions into the existing leading system
message and removes the separate field only when merged; instructions-only
requests keep their existing shape. Fully quit Codex Desktop, follow the
[app and backend upgrade procedure](TECHNICAL_GUIDE.md#installation-and-upgrades), and verify that
`pickermux --version` reports 0.6.1 or later before reopening Codex. Editing
this source checkout does not update an installed runtime; do not patch the
managed runtime directly.

### Initial prompt exceeds the loaded context

If the nested error says that the initial prompt tokens
to keep exceed the context length, compare the active value reported by
`pickermux discover` with the model's load settings in LM Studio. Unload and
reload the model with a larger supported context, then fully quit Codex, run
`pickermux refresh`, and reopen Codex so it loads the updated catalog.

PickerMux 0.4.1 and later remove optional function-tool catalogs from
uncertified text-only requests. Version 0.4.0 could forward those schemas even
though the catalog disabled tool use, making a small active context fail before
ordinary chat text was processed. PickerMux 0.5.2 also replaces the donor
coding-agent profile with a latency-first text-only profile for uncertified LM
Studio models. It excludes verified app, cross-thread-memory, tool, and
agent-mode bootstrap only when the private annotation, role, exact shape, and
any per-kind envelope or placement rule match the Codex contract. Memory and
multi-agent wording is not pinned to one Desktop version. Generic developer
context is retained, but it no longer prevents later independently verified
bootstrap from being removed. Upgrade before diagnosing the remaining prompt
size; malformed envelopes or unknown structural context still stop compaction.

## LM Studio takes minutes before the first token

LM Studio's chat timing and a Codex turn are not directly comparable. The chat
UI can send only the visible question, while Codex also supplies its model
instructions and relevant conversation context. In the LM Studio server log,
long gaps during `Prompt processing progress` are model prefill time, not
PickerMux network latency.

If Codex disconnects during that phase, see
[stream timeouts during prompt processing](#stream-disconnects-during-prompt-processing).

After upgrading to PickerMux 0.5.2, fully quit Codex Desktop, run
`pickermux refresh`, and reopen Codex so the generated catalog is reloaded. An
uncertified LM Studio model should then report substantially fewer uncached
prompt tokens for a new short conversation. PickerMux preserves user messages,
attachments, conversation history, current environment facts, AGENTS/project
and managed instructions, and explicitly selected skill instructions. Those
can legitimately make a later or project-scoped turn larger.

The latency-first text-only route does not forward Codex's generated
cross-thread memory bootstrap or collaboration/multi-agent policy. Paste any
prior context needed for the answer into the conversation. A certified
tool-capable model deliberately receives the full coding-agent prompt and
context instead. In v0.6.0, an additionally Efficient Fidelity-certified LM
Studio model can reduce the deferred-tool schema portion of its first request,
but project instructions, history, selected skills, and the rest of the Codex
harness are intentionally retained.

After one text-only request, run `pickermux doctor`. Its `text-only-context`
check compares source and forwarded byte counts and reports omitted/retained
part counts plus a fixed stop reason. This data is held only in bridge memory;
it contains no prompt text, model/provider name, path, hash, or request and
conversation identifier. A high retained-byte count means required project,
environment, generic developer, selected-skill, or conversation context—not a
network delay. If LM Studio's uncached count remains much larger than the
reported forwarded input, capture only these counters and the PickerMux/LM
Studio versions when filing an issue.

Select an uncertified text-only model when low first-token latency matters more
than workspace tools and cross-thread memory. Do not post an unredacted request
log: Codex client metadata from older PickerMux versions can contain
installation, session, thread, window, and turn identifiers.

## A loaded LM Studio model is missing

1. Confirm that the LM Studio local server is running.
2. Confirm that the model is loaded as an LLM, not only downloaded.
3. Check that every loaded instance reports an active context length.
4. Run `pickermux discover`.
5. Fully quit Codex Desktop with `Command-Q`.
6. Wait a few seconds for synchronization, then run
   `pickermux refresh` if needed.
7. Reopen Codex Desktop.

PickerMux excludes embeddings, unloaded models, malformed IDs, and loaded
instances without a confirmed context size. It does not use a model's
theoretical maximum as if that were the active context.

## The catalog changed, but the picker did not

Codex loads `model_catalog_json` at process startup. Closing a project window is
not sufficient. Fully quit every Codex Desktop window and reopen the app.

If Codex was already closed, the normal background discovery interval can add a
short delay. Running `refresh` provides an explicit synchronized update.

## A native Codex model is missing

PickerMux cannot grant native model access. It preserves account-visible native
models from Codex's authenticated account snapshot. Confirm that the same
account can see the model without PickerMux, that the installed Codex client has
refreshed its account model cache, and that `status` does not report a client
compatibility problem. Do not add a native model slug to an external provider
configuration.

An old fetch timestamp is not itself an error. If `doctor` passes
`codex-account-cache` and its client version matches the installed Codex client,
ordinary `refresh` uses that snapshot without an age warning. When the account
really has gained or lost native model access, run the explicit interactive
recovery instead:

```bash
pickermux refresh --full
```

Read the confirmation carefully: the operation gracefully quits Codex twice,
so active Codex tasks can be interrupted. Run it through the receipt-active
installed CLI and type `FULL` exactly to proceed. It rejects `--json` and
`--config` and never forces the app to terminate.

## `update-required`

The installed runtime no longer matches the verified Codex client and bundled
catalog contract. PickerMux 0.5.2 also detects a Codex executable replacement
while the service is already running. It quarantines `/models` and Responses
traffic with HTTP 503 while keeping its capability-scoped health endpoint
available, so `status` and `doctor` can report `update-required` without a
LaunchAgent restart loop. If `managed-config` is also `modified`, follow
[modified-configuration recovery](#uninstall-refuses-modified-configuration)
before retrying setup; do not use `refresh --full`. Otherwise, use the
[reviewed app/backend upgrade](TECHNICAL_GUIDE.md#installation-and-upgrades).
Setup checks the Codex
account cache before staging the downloaded CLI, checks it again under the
lifecycle lock before committing CLI controls, and checks it once more
immediately before integration activation. A missing, malformed, or
version-mismatched cache stops without changing active CLI or runtime state. If
the installed configuration has only a receipt-recoverable missing provider end
marker, the initial preflight first restores that exact marker atomically under
the lifecycle lock. This lets an older installed CLI complete the instructed
uninstall instead of leaving setup and uninstall blocked on each other.

After a successful setup, run:

```bash
pickermux doctor
```

`doctor` reports `codex-account-cache` independently from the bridge runtime and
mixed catalog, so this check remains useful after an integration-only
uninstall. If setup or doctor reports that the account cache needs a refresh
and the receipt-active PickerMux CLI is v0.5.4 or newer with intact managed
configuration and receipt-owned runtime, use the managed recovery:

```bash
pickermux refresh --full
```

If PickerMux was already uninstalled or the active release predates this
command, follow setup's manual recovery: run `pickermux uninstall` first if the
older integration remains installed, open Codex Desktop while signed in, wait
for its native model picker to load, fully quit it with `Command-Q`, and install
PickerMux again. Reuse the same custom configuration path if one was used.
Never delete `models_cache.json` or `~/.codex/auth.json` as a workaround.

## Refresh reports an account-cache version mismatch after a Codex update

A cache from `0.159.0` cannot authorize a catalog for client `0.159.2`, even
though both are patch versions of the same release. Normal refresh stops before
external-provider discovery and leaves the installed catalog and account cache
unchanged. It reports the mismatch and the recovery command:

```bash
pickermux refresh --full
```

Run it from the installed CLI in a terminal and confirm with `FULL`. Starting
with 0.8.3, `--FULL` is also accepted as an option alias; earlier releases use
lowercase `--full`. Recovery can start while the bridge is
quarantined as `update-required`, provided the managed configuration and
receipt-owned runtime remain intact. It temporarily suspends PickerMux so
Codex can fetch its own exact-version account cache, then reactivates the
integration through the ordinary validation gates. No patch-version exception
or bundled-catalog substitution grants account access.

If the option is unknown, check `pickermux --version` and `pickermux help` to
identify the CLI being invoked; try the canonical lowercase `--full`. If that
command is also absent, use the manual uninstall/native-cache/reinstall
sequence above. If PickerMux has already been removed, open Codex natively
while signed in until its picker loads, fully quit it with `Command-Q`, and
run the [0.8.3 installer](RELEASE_NOTES_0.8.3.md#upgrade-and-verify).
If `doctor` reports modified managed configuration, follow
[the reviewed conflict recovery](#uninstall-refuses-modified-configuration).

## Connection failed after uninstall

Historical PickerMux chats can retain their saved `model_bridge` provider
after uninstall. The inert compatibility table preserves parsing but cannot
serve a new turn; sending through it can report “Connection failed: error
sending request” or repeatedly show “Reconnecting.” Restarting and selecting a
native model may both leave the saved provider unchanged. Follow
[native-provider recovery](#reconnecting-in-an-old-chat-after-deactivation-or-uninstall)
to continue the same chat.

If uninstall instead reports that managed blocks were edited, it refused
removal before stopping the service. The integration remains installed; inspect
`pickermux doctor` and follow
[modified-configuration recovery](#uninstall-refuses-modified-configuration).
`--force` is for choosing to remove those reviewed owned blocks. It does not
renew Codex's account cache or migrate historical chats to another provider.

## Reconnecting in an old chat after deactivation or uninstall

Use this recovery when PickerMux is off or removed, a native model is selected,
and an old PickerMux chat keeps showing “Reconnecting” or “Connection failed.”
First confirm that a new native chat works. If new chats fail too, investigate
native sign-in, connectivity, and account availability instead of changing an
old chat's provider.

Codex stores the provider separately from the selected model. A historical
chat can still be bound to `model_bridge` even though its picker shows a native
model and the root configuration is native. The retained compatibility alias
has no usable route. `pickermux repair-chats` restores that alias when it is
missing; it does not migrate the provider stored for a chat. Reinstalling or
refreshing the model catalog is not a provider migration either.

### Resume the same chat with an explicit native provider

The recovery uses Codex's own resume operation to checkpoint `openai` for the
existing chat. It does not require a follow-up message or a new chat. Finish or
interrupt active work first. If the affected chat has an active goal, pause it
through Codex before resuming; a resume can otherwise restart goal work.

1. Copy the affected chat's UUID from its `codex://threads/CHAT_UUID` link.
   Record the native model ID and reasoning effort you intend to retain.
   `Ultra` corresponds to `ultra`; use only an effort supported by that model.
   Use the UUID, rather than a title or `--last`, to target exactly this chat.
2. Open macOS Terminal outside Codex. Fully quit Codex Desktop with
   `Command-Q`. Exit other Codex terminal sessions and stop shared Codex
   background servers normally, so nothing writes chat state during backup.
   Keep Desktop closed until the recovery terminal session exits. An already
   loaded chat can ignore conflicting provider overrides.
3. Use the trusted Codex executable bundled with that Desktop version. For
   the current bundle layout:

   ```bash
   pickermux_codex="/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
   "$pickermux_codex" --version
   ```

   For the legacy layout, set `pickermux_codex` to
   `/Applications/ChatGPT.app/Contents/Resources/codex`. A `codex` on `PATH`
   must match the Desktop client and use the same Codex home. Use the normal
   Desktop environment, without a custom `CODEX_HOME`, `OPENAI_BASE_URL`, or
   `OPENAI_API_KEY` override.
4. Make a private backup of conversation history while all Codex clients are
   stopped. This procedure assumes the default `~/.codex` location and ordinary
   files/directories; do not use it with state redirected through symbolic
   links. These files contain private chat content; keep the backup local and
   do not attach it to an issue. It copies only `sessions`, leaving
   authentication and credential stores outside the backup:

   ```bash
   pickermux_backup="$(mktemp -d /private/tmp/pickermux-native-chat.XXXXXX)" &&
     chmod 700 "$pickermux_backup" &&
     cp -R "$HOME/.codex/sessions" "$pickermux_backup/sessions"
   ```

   Stop if any backup command fails. Codex owns the provider/state update;
   this copy preserves chat history, rather than a manually restorable SQLite
   snapshot. Temporary backups can be cleared by
   macOS; retain a private copy elsewhere if you need longer-term recovery.
5. Change to the chat's original project directory. Replace `CHAT_UUID`,
   `NATIVE_MODEL_ID`, and `SUPPORTED_EFFORT` below with the recorded values:

   ```bash
   "$pickermux_codex" resume CHAT_UUID --no-daemon \
     -c 'model_provider="openai"' \
     -m NATIVE_MODEL_ID \
     -c 'model_reasoning_effort="SUPPORTED_EFFORT"'
   ```

   `--no-daemon` starts an independent session rather than joining an existing
   background server. Keep the original project directory if Codex asks which
   directory to use. Wait for the existing transcript to load, check the
   native model and effort, then enter `/quit`. Do not append a prompt or use
   `codex exec resume`, which starts inference. Startup may initialize native
   sign-in, configured plugins, and other services.
6. Reopen Desktop and continue the same chat. If it still reconnects, stop and
   report the Codex version and a fixed error code through
   [support](../SUPPORT.md), without raw transcripts, databases, or logs.

The successful native-provider recovery was observed with Codex
`0.159.0-alpha.12.1` through `thread/resume`. The terminal procedure above was
verified against that client's source; it has not been separately exercised
as a live CLI repair. That client
[passes explicit model/provider overrides on resume](https://github.com/openai/codex/blob/180d8caaac22c656bfc6329f2f573ee1430cbe20/codex-rs/tui/src/app_server_session.rs#L2090-L2114)
and [persists effective settings even without a new turn](https://github.com/openai/codex/blob/180d8caaac22c656bfc6329f2f573ee1430cbe20/codex-rs/core/src/session/mod.rs#L1602-L1614).
The official [CLI reference](https://learn.chatgpt.com/docs/developer-commands)
describes interactive resume and configuration overrides. If your matching
client rejects an option or cannot resume the chat, stop rather than bypassing
its compatibility checks. Do not edit SQLite rows or rollout JSONL files,
delete `auth.json`, or make the inert alias into a live provider route.

Earlier rollout metadata can still name `model_bridge` after successful
recovery. Do not rewrite that history header; the resumed settings are what
the verified client checkpoints for subsequent sessions.

## Full account-cache refresh stops before completion

**Config → Full refresh…** and `refresh --full` use the same receipt-bound
helper with bounded waits and fail closed. The Config control remains visible;
it is enabled for a verified active installation and otherwise explains why it
is disabled. It can be enabled while Codex is running because the helper
performs both graceful quits after fresh confirmation; it cannot choose a
provider, model, executable, configuration path, or force option. If a valid
exact-version cache existed at the start, Codex must produce another valid snapshot with a
later `fetched_at`. If the original cache was missing or belonged to another
client version, Codex must produce a newly valid snapshot for the exact current
client. A slow network, expired sign-in, unchanged account response, refused
Apple event, or Codex process that does not settle can therefore stop the
operation safely.

If the graceful quit is refused or times out, return to Codex, save any work,
quit it normally with `Command-Q`, and rerun `pickermux refresh --full`. PickerMux
never escalates to a forced kill. If the native-cache wait expires, confirm that
Codex is signed in and can load its native picker, then follow the checkpoint's
reported recovery instruction and retry.

An interruption after temporary suspension or during reactivation leaves a
private checkpoint rather than claiming success. Run `pickermux status`; its
text output shows `full-refresh=<phase>` while recovery is pending or
`full-refresh=idle` otherwise, and `status --json` exposes
`fullRefresh.status` and `fullRefresh.phase`. Then run `pickermux doctor`, rerun
`pickermux refresh --full`, and type `FULL` again when the worker reports a
resumable phase. Do not delete the private checkpoint or diagnostic log, the
account cache, PickerMux receipts, or `~/.codex/auth.json`, and do not use
`uninstall --purge` to hide an incomplete transaction. A successful resume
finishes the receipt-validated reactivation and opens Codex with the mixed
catalog.

In 0.9.0, `managedConfig.status` can be `suspended` while the verified recovery
checkpoint is pending. The original ownership receipt and uninstall baseline
remain present. A `suspension-conflict` means the temporary native config or
receipt changed; preserve those files and review the conflict before retrying.
Configuration migration is unavailable during recovery. The companion's
**Config → Full refresh…** resumes through the same helper after renewed
confirmation; the capability replacement still invalidates earlier encrypted
compaction continuations.

## Only native models appear after the update

An upgrade intentionally reuses PickerMux's installed private service
configuration. If that configuration contains the valid explicit
`"providers": []` state, preserving it leaves PickerMux native-only. This is the
root cause of an otherwise healthy installation showing no external model: the
Codex model picker has no external route to list, and the PickerMux menu has no
provider usage to show. **Check status**, **Check installation**, Full refresh,
and token reset do not add a provider.

PickerMux 0.24.6 offers a bounded recovery for exactly this state:

1. Fully quit Codex with **Command-Q**.
2. Start the LM Studio server and load at least one LLM.
3. Open **Config → Enable LM Studio models…**.
4. Review **Enable LM Studio models?**, then choose **Enable LM Studio**.
5. Wait for transactional setup and certification to finish, reopen Codex, and
   select the namespaced LM Studio model in the Codex model picker.

The preview comes from the receipt-active installed release and retains bridge
settings, unrelated user settings, and historical chats. It accepts no custom
path/provider/model and never overwrites a configuration that already contains
an external provider. Cancellation or an activation failure leaves the prior
native-only state recoverable. For a custom provider, keep using the explicit
CLI configuration workflow instead of the bundled LM Studio action.

The compact PickerMux menu shows providers and completed-request usage, not the
individual model inventory. **LM Studio** usage appears only after a request
through that provider completes with valid usage. **Output speed** appears only
when a validated provider-specific measurement matches the latest request. The
reset control stays visible in Config when unavailable and shows the reason it
is disabled; resetting totals cannot create a provider or model.

## Reset accumulated counts is disabled although usage is visible

The 0.24.6 companion could classify an otherwise valid receipt-owned installed
distribution as unavailable when that distribution contained PickerMux's
reviewed optional `runtime/mlx` files. Status then came from the read-only
bundled fallback: validated durable counts could still be displayed, but that
source was intentionally not allowed to reset another installation's usage
store, so **Reset accumulated counts…** stayed disabled.

PickerMux 0.30.0 fixes the installed-launcher validation without granting the
fallback new authority. The exact four reviewed runtime files are accepted only
under private real directories, as private single-link regular files, and only
when their names and bytes match the receipt-bound distribution digest. Missing,
extra, modified, linked, or shared runtime state remains unsafe and cannot be
made resettable by the GUI.

With version 0.30.0 or newer installed, open **Config** and choose
**Check status**. When the receipt-owned backend and durable usage store are
valid, **Config → Token usage → Reset accumulated counts…** is enabled.
Confirming it clears only accumulated counts and retains the last model request.
If Config reports an older backend, fully quit Codex and use **Update installed
backend…** before retrying. If the reason names invalid installation or usage
state, keep the files unchanged for review; do not edit the receipt, runtime,
or usage JSON to bypass the check.

## Kolibri is absent from Token usage

This is intentional in PickerMux 0.24.5. The compact menu continues to show
general token analysis for visible providers; provider ID `lmstudio` appears as
**LM Studio**. Provider ID `kolibri` is filtered from every companion usage and
performance row. The backend still validates and retains its bounded private
Kolibri token telemetry, and still publishes volatile performance data when
available. The filter does not delete the durable ledger, stop measurement, or
change routing, certification, model availability, or lifecycle actions.

If every expected non-Kolibri provider is also absent, make a completed request
through PickerMux and use **Config → Check status**. Missing, interrupted, or
invalid upstream usage remains unavailable rather than being guessed as zero.

## LM Studio was stopped and local models disappeared


This is expected in `loaded` mode. A refused connection means the local server
is deliberately unavailable, so PickerMux publishes a native-only catalog. If
the selected model was local, the managed selection returns to the configured
native fallback.

Start LM Studio, load the desired models, run `refresh`, and fully restart Codex
Desktop.

Other failures such as timeouts, malformed responses, and temporary network
errors retain the last known good catalog instead of treating the provider as
cleanly offline.

## Installation completes but model certification does not

Setup and direct installation automatically check eligible models from
providers with automatic certification after activating the installation.
Ollama runs live probes through its explicit certification action. The live
tests can take several minutes per model, especially the long-context check.
Progress shows the model number, current check, and elapsed time. Keep the
configured provider and models available and Codex fully closed.

If a test or recovery step fails, the installer retains the activated CLI and
bridge but reports certification as incomplete and exits with status 1. A
missing or failed base certification does not grant tools. A model may remain
blocked behind the persistent recovery barrier, and later models may not yet
have been checked. Run:

```bash
~/.local/bin/pickermux doctor
~/.local/bin/pickermux certify --all
```

Use the reported fixed probe label and redacted failure code from the explicit
retry to diagnose failures. A successful base matrix is enough for Direct tools;
failure of only the Efficient Fidelity probe retains that working mode.
Restart Codex completely after success, start a chat in the local project, and
ask the model to list files and read an existing README to check actual workspace
access. Tool certification does not itself grant filesystem permissions.

## A model is text-only

That is the default for a newly discovered external model until its
certification passes. Fully quit Codex and keep the configured provider and
target model available before certifying.

```bash
pickermux certify --model lmstudio/OWNER/MODEL
pickermux certify --model 'ollama/MODEL:TAG'
```

Certification first places the target behind a persistent request-time
deactivation barrier, publishes a verified text-only catalog, and only then
removes the previous pass and opens the private probe transport. If a base gate
fails or that phase is interrupted, ordinary requests remain blocked or the
model remains text-only; stale authority is not revived. Rerun the same
`pickermux certify` command after correcting the underlying refresh or model
problem. A successful retry safely resumes from the persisted barrier. After a
full base pass, PickerMux records Direct fidelity before it probes Efficient
Fidelity; failure of only that additive probe retains the Direct fallback.
Context, provider, capability, reasoning, or Codex client changes also make an
old pass stale.

If an interrupted loaded-model target is no longer discovered, rerun its same
`certify --model` command, or use `certify --all` to recover every absent
pending target. PickerMux first refreshes the gated service and confirms that
the route is absent from both discovery and the live catalog; only then does it
remove that model's pending barrier without fabricating a receipt. The
`tool-certifications` doctor detail reports how many recovery operations remain
pending.

### Ollama tools are unavailable

Confirm the installed PickerMux backend is 0.51.0 or newer and the local
server is Ollama 0.40.18 or newer. The installed model must report tool
calling and pass Direct certification. Start that check explicitly from
**Certify models…** in the PickerMux menu or
`pickermux certify --model 'ollama/MODEL:TAG'`, then reopen Codex after a pass.

An Ollama update, replacement model digest, or change to the certified
settings requires a fresh check. Selecting a reasoning level in Codex applies
to the chat. Certification checks every level offered for the model.
If certification fails, keep the local model available, fully quit Codex, and
use the single-model CLI command above to see the failed check. Use its fixed
label and redacted error code when reporting it.
[Ollama tool certification](CONFIGURATION.md#ollama-tool-certification).

## LM Studio certification returns only reasoning or the wrong answer

A successful function-call probe establishes that the model emitted a
structured call. The tool-result probe separately checks that it continues
correctly after receiving the result. A sentence acknowledging a successful
call does not satisfy the exact marker requirement. A response containing
only reasoning also cannot pass a text or long-context probe.

The revised LM Studio probes establish the tool-result rule before the first
call, replay the full conversation with the matching function result, and
require a fresh marker supplied only in that result. Models whose discovered
options include supported reasoning and exclude both `off` and `none` receive
a fixed 2,048-token output budget for every base probe, replacing the 256-token
short/context budget. All completion, exact-output, tool-identity, stream, and
context checks still apply. There is no retry-until-pass loop or model-name
exception.

The revised long-context input uses numbered records marked as inert test data.
Repeating one token thousands of times could consume Flint's entire reasoning
budget before a visible answer. The varied input avoids that observed pattern;
the exact final answer and the same minimum provider-reported input-token count
remain required.

To use the revised probes, first upgrade the installed backend through the
normal reviewed update flow. A changed source checkout or an isolated passing
test does not update that installation or create a tool grant. The new LM
Studio probe revision makes earlier LM Studio receipts stale; the existing
version-1 store and pending recovery remain readable. With the exact model
loaded and Codex fully closed, request a new certification:

```bash
pickermux certify --model lmstudio/OWNER/MODEL
```

If the base matrix passes but optional deferred-tool checks are unreliable,
certify Direct fidelity explicitly instead:

```bash
pickermux certify --model lmstudio/OWNER/MODEL --direct-only
```

This runs every base gate and skips only the optional Efficient Fidelity
probes. Direct tools still let Codex read project files and execute commands;
Codex supplies complete tool schemas instead of deferred definitions. A new
successful Direct receipt replaces any prior Efficient Fidelity grant through
the normal transaction. The flag does not bypass failed base checks or their
recovery. Ordinary certification and setup still try the optional probes.

Reopen Codex after the complete base matrix passes and test a small project
file read followed by a sourced answer. Larger budgets and representative
replay do not guarantee that a model, including Flint, will pass or complete
long tasks reliably. If a gate still fails, retain only its fixed probe label
and redacted error code for diagnosis. Do not share raw provider logs or
force-enable catalog flags; the model remains conservative until the required
checks pass.

## Kolibri answers without using tools

A model name and a large context window do not establish tool access. A Kolibri
catalog entry with disabled shell and text-only instructions has no current
Direct grant. Earlier isolated test reports are not installed certification
receipts. Do not edit catalog flags or copy receipts from another profile.

The 0.24.0 and 0.24.1 installed bridge could lose MLX protocol metadata at startup,
causing the first certification probe to fail with HTTP 400 before reaching the
model. Upgrade the installed backend to 0.24.2 or later through normal setup,
keeping the exact configured MLX profile running. Setup repeats missing or stale
certification. An app-only update does not update the backend.

If certification is still incomplete, fully quit Codex with Command-Q and run
the installed CLI against the configured provider namespace, for example:

```bash
pickermux certify --model mlx/kolibri-1-mlx-4bit-262k
```

Wait for `PASS certification` and the published certified catalog. Direct grants
function/file/shell tools; passing the separate Efficient Fidelity gate grants
client tool search. A failed check retains conservative authority and actionable
recovery. Reopen Codex and start a new chat so it loads the corrected catalog.
Ask the model to research current statistics, cite the source dates and verify
arithmetic. Tool availability does not guarantee that every model answer uses
tools or that sources use comparable population definitions.

## Kolibri returns HTTP 502

From 0.24.3, the installed backend distinguishes recognized output failures on
a certified, reviewed MLX tool route. It accepts only a complete, uncompressed
JSON error body of at most 4 KiB with the pinned runtime's exact fixed schema and
failure vocabulary. The public message is generated locally. Unknown, malformed,
oversized or interrupted bodies retain `UPSTREAM_RESPONSE_ERROR`; no provider
error text, private prompts, model paths or unfinished tool calls are forwarded.

| Public code | Meaning |
| --- | --- |
| `MLX_UNADVERTISED_FUNCTION` | The model selected a function that was not offered. |
| `MLX_INCOMPLETE_FUNCTION_CALL` | The model did not finish a permitted function call. |
| `MLX_INVALID_FUNCTION_ARGUMENTS` | Function arguments failed strict JSON validation. |
| `MLX_INVALID_FUNCTION_ENVELOPE` | The call did not match the reviewed function envelope. |
| `MLX_UNSUPPORTED_CONTROL_OUTPUT` | The model emitted unsupported control output. |
| `MLX_UNSATISFIED_FUNCTION_CONTRACT` | A required function call was not supplied. |
| `MLX_INVALID_TOKEN_COUNTS` | The runtime returned inconsistent token accounting. |
| `MLX_INVALID_COMPLETION` | The completion was unsupported or incomplete. |
| `MLX_FUNCTION_ARGUMENT_LIMIT_EXCEEDED` | Function arguments exceeded the bound. |
| `MLX_OUTPUT_LIMIT_EXCEEDED` | Generated output exceeded the response bound. |

Upgrade through normal setup with the existing reviewed configuration and Codex
fully closed. Then reproduce the request once and report the public code. The
classification does not repair output, retry inference or enable extra tools;
the invalid call remains rejected. Native and other provider error handling is
unchanged. A larger context window does not resolve malformed model output.

HTTP 503 can instead mean that the model is already handling a request. Stop
overlapping requests in Codex and allow the buffered MLX generation to finish:
closing its client does not immediately cancel inference. The managed
`mlx-stop --model NAME` command refuses to stop a busy runtime; do not forcibly
release its shared model lock. These failures are separate from the tokenizer's
combined prompt/output context limit, which is rejected with HTTP 400.

## Efficient Fidelity is not active

Efficient Fidelity requires both a valid Direct receipt and the additive
model-bound tool-search gate. Run `pickermux doctor` first, then certify the
exact loaded LM Studio model and fully quit and reopen Codex so it loads the
new catalog:

```bash
pickermux certify --model lmstudio/OWNER/MODEL
```

The `tool-certifications` doctor check summarizes how many discovered models
are in Efficient Fidelity, Direct, or conservative text-only mode without
printing model identifiers or private prompt data.

If certification reports that conservative recovery is pending, do not edit
`certifications.json` or try to force-enable catalog flags. Keep LM Studio and
the exact target model available, run `pickermux doctor`, then rerun the same
certification command. The persistent barrier intentionally rejects ordinary
requests to that model until PickerMux can verify a safe catalog transition.

If the Direct matrix passes but the additional search probe cannot be verified,
PickerMux deliberately keeps Direct fidelity. The model still receives the
full Codex harness and can use tools, but LM Studio receives the complete tool
schemas instead of deferred delivery. The command reports the stable
`additive-probe-failed` reason without echoing provider response content; check
LM Studio's local server diagnostics before retrying. A failed Direct matrix
leaves the model text-only.

Efficient Fidelity optimizes deferred tool definitions, not ordinary context.
A large project instruction set, long conversation, attachment, explicit
skill, model load, or cold prompt cache can therefore still dominate time to
first output. Version 0.6.0 also sends a complete public replay for the search
round trip; it does not use `previous_response_id` for provider-side history
reuse.

If a previously active gate disappears, check whether LM Studio's endpoint,
loaded model ID, active context size, reasoning metadata, or Codex Desktop
version changed. Refresh, recertify the exact route, restart Codex, and retry.
Do not add an unsupported configuration flag or publish an unredacted Responses
request to force the feature.

## Web search is missing or fails

Standalone web search was added in 0.7.0 and is included in the prepared,
0.7.5 release.
For candidate testing, follow [the acceptance procedure](WEB_SEARCH_ACCEPTANCE.md).
After publication, upgrade first, fully quit Codex, run normal `pickermux refresh`, and
reopen Codex. The refresh must activate a bridge that reports the new search
contract; copying a source file into the installed runtime is not an upgrade.

Check the model's certification with `pickermux doctor`. Newly discovered or
stale models remain text-only. If necessary, run the normal `certify --model`
procedure only when the exact model is ready and no local-model task is active,
then restart Codex. Do not force-enable tool flags. Efficient Fidelity's
tool-inventory search is a different capability; a valid Direct-certified
model can use `web.run` without passing its optional deferred-tool probe.

If the model says it cannot open a link, check whether an actual web tool call
ran and whether it returned an error. LM Studio sees translated function names;
the reviewed web description identifies `web.run` and directs the model to its
advertised alias. `open` and `find` are operations of that one tool, not separate
tools. A direct URL is valid in `open.ref_id`, as is a previous result ID.
With Efficient Fidelity, a missing deferred tool must be found and loaded again
through tool discovery; a previous search or compacted summary is insufficient.
The discovery description explains that step while preserving Codex's original
description. Try an instruction that does not depend on the translated name:

> Use the available web tool to open this source URL and verify the requested
> figures from its text. If the tool is missing, discover and load it first.
> Report an actual tool error if retrieval fails; do not guess the figures.

Substitute the public source URL and requested figures in the message. A model's
statement that a tool is unavailable alone does not establish which schemas
were supplied or whether a retrieval failed.

An existing `features.standalone_web_search = false`, `web_search = "disabled"`,
or managed search restriction is respected. Check user-owned settings without
changing PickerMux's marked blocks. `WEB_SEARCH_CONFIG_CONFLICT` can indicate
duplicate or non-boolean feature definitions, or an inline `features` table
that needs an explicit `standalone_web_search` boolean. Resolve the reported
TOML conflict and rerun refresh.

| Error | Next step |
| --- | --- |
| `MODEL_NOT_CERTIFIED` | Certify the exact external model when it is ready. |
| `MODEL_CERTIFICATION_PENDING` | Complete the regular certification recovery; do not edit its receipt. |
| `SEARCH_MODEL_UNAVAILABLE` | Check that `bridge.webSearchModel`, or `bridge.defaultModel` when omitted, names an account-visible native model; apply configuration changes through refresh. |
| `SEARCH_SERVICE_ERROR` | The native search service rejected the request. Check native Codex sign-in, account availability, and runtime support; do not add an LM Studio API key. |
| `INVALID_WEB_SEARCH` or `UPSTREAM_RESPONSE_ERROR` | The request or reply does not match the reviewed protocol; update PickerMux and retain only the fixed error code for a report. |

Native `web.run` search and follow-up source opening passed live smoke checks.
Full external-model search acceptance remains pending. A source/fixture test
passing does not establish service availability in every installation, and a
404 may indicate missing endpoint support. PickerMux does not retry through
LM Studio or substitute an answer without sources. Do not share raw search
requests or upstream error bodies: they can contain conversation or account
context.

An available tool does not guarantee a correct answer. Ask the model to search
and cite current sources and inspect whether `web.run` actually ran. A model
that answers from memory can still invent facts. PickerMux does not add a
separate research agent for text-only models.

## Voice cannot start: `/v1/live` returns 404

`404 Not Found: Endpoint not found` at the private loopback `/v1/live`
endpoint usually means the running bridge does not handle that voice bootstrap.
Older PickerMux backends lack it. Selecting a native model alone still uses
the active bridge provider, and refreshing its model catalog cannot add a
missing HTTP endpoint. A source checkout change does not update the installed
backend; use the normal reviewed backend upgrade to 0.22.0 or later.

For an immediate reversible check, fully quit Codex with **Command-Q**, turn
**Use PickerMux in Codex** off in the menu-bar app, and reopen Codex. Start a
new native chat and try voice again. For an old PickerMux chat, follow
[native-provider recovery](#reconnecting-in-an-old-chat-after-deactivation-or-uninstall)
before continuing it; selecting a native model may leave its saved provider
unchanged.
If voice also fails with PickerMux off, check native sign-in, account access,
and Codex voice availability. Keep the private `/c/...` path out of reports.

The 0.22.0 backend adds experimental GPT-Live WebRTC bootstrap support.
OpenAI handles voice audio and conversation context; delegated tasks can remain
on a certified local model. This does not provide local voice inference or
new tool grants. Only the reviewed bootstrap shape is accepted; unknown
schemas stop safely. Bridge WebSocket upgrades remain unsupported. Validate
voice and local delegation manually on the target Mac with native account
access and a compatible client; use the
[voice acceptance procedure](TECHNICAL_GUIDE.md#gpt-live-voice-and-local-tasks)
and [official voice guide](https://learn.chatgpt.com/docs/features/voice).
Report only fixed error codes and tested versions, never raw requests, SDP,
transcripts, call identifiers, or upstream errors.

## LM Studio reports `Invalid type for 'input'` after a tool call

The error `invalid_union` alone does not identify a bad text field. In the
observed 0.7.2 failure, the selected model successfully issued a web call and
Codex's next request was remote compaction V2. Its final `compaction_trigger`
item is unsupported by LM Studio 0.4.24+1, even though that version accepts the
accompanying text-array tool output and reasoning content.

The prepared 0.7.4 adapter translates the compaction operation into one bounded
LM Studio summary and returns authenticated encrypted continuation state to
Codex. Upgrade through normal setup and restart Codex; a still-valid model
certification need not be repeated. Use a new task for the acceptance test and
require both actual web activity and a sourced final answer. Do not simply
delete the trigger: Codex expects a compaction result and would reject a normal
answer instead. [Compaction behavior and limits](CONFIGURATION.md#lm-studio-context-compaction).

| Adapter error | Next step |
| --- | --- |
| `INVALID_COMPACTION_REQUEST` | The control or transcript is unsupported, including nontext media. Start a text-only test task and report only the fixed code. |
| `COMPACTION_FAILED` | The model did not return a complete valid summary. Prior history remains; check the local server condition and context limits without repeated long retries. |
| `COMPACTION_UNAVAILABLE` | Update PickerMux with normal setup and its catalog. |
| `INVALID_COMPACTION_STATE` | Restore the original installation/model configuration or start a new task. Full refresh and reinstallation invalidate previous state. |
| `COMPACTION_STATE_ROUTE_MISMATCH` | Continue on the original external model or start a new task for the different provider. |

## Long Codex chat fails with HTTP 413

`Decoded request body is too large` on PickerMux's local Responses endpoint
means the bridge reached its decoded byte limit before selecting a model.
Fully quit Codex, apply the
[reviewed backend upgrade](TECHNICAL_GUIDE.md#installation-and-upgrades), then
reopen Codex and retry the turn in the same chat. The updated backend defaults
to at least 32 MiB for decoded Responses requests, including when it reuses an
existing configuration without an explicit decoded limit.

If the error persists, check
[`bridge.limits.decodedResponsesBodyBytes`](CONFIGURATION.md#bridge-fields).
Requests that exceed the configured limit still return HTTP 413. The wire
body and any request rebuilt for a provider have a separate size limit.
Providers can also enforce their own body and context limits. For a smaller
request, continue in a new chat with a brief handoff and references to
existing project files.

## LM Studio context compaction fails with HTTP 502

`COMPACTION_FAILED` means the selected model did not produce a complete valid
summary. PickerMux preserves the prior history instead of replacing it with a
partial answer or empty state. A model may complete ordinary tool calls and
still fail this separate operation; tool certification does not test compaction
or continuation from its encrypted summary.

For mandatory-reasoning models such as Flint, the former 2,048-token summary
budget could be consumed by reasoning before any visible summary appeared,
even when the provider reported the response as completed. The corrected
adapter allows up to 32,768 output tokens only when the exact route advertises
known positive reasoning efforts without an optional or unknown mode. The
budget includes reasoning and visible summary text and retains the existing
loaded-context bound. Other profiles keep the previous ceiling; an advertised
`none` mode is still used only for summarization.

[Flint's model card](https://huggingface.co/RecursiveSI/flint#recommended-generation-settings)
recommends at least 32,768 output tokens including reasoning for hard problems.
This motivates more summary headroom, but the loaded-context fraction can
reserve less and generation may take longer. The existing deadline and response
size bounds still apply; a larger allowance is not a guarantee of success.

Apply the corrected backend through the normal reviewed upgrade flow and
restart Codex. This budget fix does not require recertification when the model
configuration and its existing receipt still match. The adapter still makes
one bounded summary request with no tools. Empty, reasoning-only, incomplete,
tool-calling, or oversized responses remain rejected; no automatic retries or
partial-history replacement are added.

A structurally valid summary can still omit the active request or the required
answer format. The corrected prompt explicitly asks the model to retain both.
It requests a continuation summary without fulfilling the transcript's last
user request, whether that request is a question or a command.
It repeats only the fixed summary instruction after the complete quoted JSON
transcript, so long fixture or tool data does not become the final operation
the model sees. The transcript stays data; no model-supplied text is promoted
into instructions. This improves continuation guidance without guaranteeing
semantic completeness.

Validate compaction separately with a small synthetic text conversation and a
same-model continuation that retains the active task and required answer
format. If it still fails, report the fixed error code and
safe output-type/token counters, without raw prompts, summaries, or capability
URLs. More reasoning headroom cannot guarantee a valid summary or make an
oversized retained prompt fit the selected context window.

## Only a sentence fragment appears after automatic compaction

Version 0.7.3 restored the compacted context as an assistant message. If that
message ended the request, LM Studio continued its text as response prefill
instead of starting a new answer. The observed live search and summary both
contained the correct fact and official source; only 14 new tokens followed.
This was a response-boundary bug, not a missing search result or timeout.

The prepared 0.7.4 build adds one short fixed user-role instruction after an
authenticated terminal summary. The dynamic summary remains assistant context.
Upgrade through normal setup, retain the valid certification, and restart
Codex. The v1 state format is compatible; do not use full refresh or modify
encrypted history. Require a complete sourced answer in the next new-task test.

In this run, the three prompt evaluations processed 26,195, 19,556, and 26,268
tokens in approximately 13 minutes 43 seconds combined. Codex reintroduced its
system context, tools, and retained messages after compaction. A successful
summary therefore did not make the next ordinary prompt smaller. The boundary
fix adds no inference and does not claim to remove this prefill cost. Do not
increase timeouts, repeat certification, or run long retries to diagnose this
specific fragment symptom.

## A correct web answer takes many minutes

Separate initial prompt processing from repeated tool/compaction cycles. The
successful 0.7.4 run took 16 minutes 56 seconds, including three summaries
totalling roughly 10 minutes 50 seconds. Ordinary continuation requests already
reused more than 26,000 cached input tokens. This does not support disabling the
cache, increasing parallel slots, or raising timeouts as a solution.

The 0.7.5 build omits separately supplied current base instructions
from V2 summaries, while retaining all conversation input and the ordinary
Codex harness. An offline reconstruction reduced the first summary's JSON body
by 29.6%; that is not a measured token or latency reduction. It also asks the
model to preserve completed tool work and avoid repeating completed lookups
unless evidence or existing instructions require another check. The tools
remain available and model adherence is not guaranteed.

Use normal setup and keep the certified model configuration unchanged. In one
new task, repeat the short venue search and record elapsed time, search count,
compaction count, and numeric cached/input token counts if available. Require
the same correct sourced answer. Do not reload the model just to run the test;
compare cold and cached runs separately. A large initial Codex prompt still
costs minutes on this setup. See the [acceptance procedure](WEB_SEARCH_ACCEPTANCE.md).

## Certification reports `fetch failed`

Version 0.7.1 replaces certification's default Node `fetch`
with bounded local HTTP transport. Its existing ten-minute probe deadline
covers receipt of both headers and the response body. Undici has separate
five-minute header and body-inactivity defaults, so a longer abort deadline
alone does not remove those limits. This is a possible explanation for a slow
0.7.0 probe ending with generic `fetch failed`; it has not been established as
the cause of the reported LM Link failure. See
[Undici's client timeout options](https://github.com/nodejs/undici/blob/840b4e774851f19b52ecee1f75bd3a7776e8416d/docs/docs/api/Client.md).

With LM Link, `http://127.0.0.1:1234/v1` remains the local API target even when
the model runs on a linked Windows computer. LM Studio forwards the request;
see [its LM Link API documentation](https://lmstudio.ai/docs/developer/core/lmlink).
A short bridge-to-LM-Link request succeeded during investigation, but it used
reasoning `none` and does not establish that the complete certification matrix
passes with the configured reasoning level. The fix does not change reasoning
defaults, probe budgets, or capability gates.

Follow the [current candidate procedure](WEB_SEARCH_ACCEPTANCE.md) to upgrade an
installed 0.7.0 package through normal setup. Do not replace immutable runtime
files or bypass same-version checksum checks. With Codex fully quit and the
exact model loaded, resume the same certification command after upgrade.
Record only its fixed probe label and transport code if it fails again:

| Diagnostic | Meaning and next step |
| --- | --- |
| `CERTIFICATION_TIMEOUT` | The probe's deadline expired; inspect model loading and processing progress before retrying. |
| `CERTIFICATION_CONNECTION_FAILED` | Check the local LM Studio server and linked-device connection. |
| `CERTIFICATION_BODY_FAILED` | The response body was interrupted or could not be read; inspect local server diagnostics. |
| Other `CERTIFICATION_*` code | Retain the fixed code and probe label for a report; do not share raw request or error bodies. |
| `MODEL_CERTIFICATION_PENDING` | Ordinary inference is blocked while certification is pending or unavailable; complete regular certification recovery. |
| `PROVIDER_CREDENTIAL_UNAVAILABLE` | Ordinary inference could not resolve the selected provider's credential; inspect its configured credential reference. |

A failed or interrupted certification keeps its recovery barrier. Do not edit
receipts, force-enable shell or tool capabilities, or repeatedly launch long
probes to hide the failure. A full live retry with 0.7.1 passed the eight base
gates and additive tool-search gate on the tested LM Link model. Preserve a
still-valid pass when upgrading; a later task timeout does not by itself
require recertification.

## Stream disconnects during prompt processing

A stream or decoding error in Codex does not by itself identify an encoding
failure. In the investigated case, LM Studio was still processing the prompt:
progress reached 29% after roughly eight minutes, and the connection ended at
ten minutes, matching the configured `streamIdleTimeoutMs` of 600,000 ms.
Certification had already passed. This establishes the idle-timeout boundary;
it does not explain why prefill was slow or prove a Windows GPU problem.

The prepared 0.7.2 candidate delays transformed external response headers until
validated output is ready. A failure before that point can return its actual
structured HTTP error. If transformed external SSE output has already started,
PickerMux reports an upstream or validation failure with a minimal
`response.failed` event while the client remains connected, then ends the
response so Codex can display the fixed code and message. A client-side
disconnect cannot receive that event and remains a network failure. The
upstream request is stopped. Timeout diagnostics distinguish these conditions:

| Error | Meaning |
| --- | --- |
| `UPSTREAM_HEADERS_TIMEOUT` | The provider did not return response headers within the configured limit. |
| `UPSTREAM_IDLE_TIMEOUT` | No response bytes arrived within the configured idle limit, including while the model was processing its prompt. |
| `UPSTREAM_TOTAL_TIMEOUT` | The entire upstream request exceeded its configured duration. |

The fix does not increase timeouts, fabricate completion, or make model
processing faster. Lower reasoning can reduce generated reasoning work after
prefill; it does not make the same input prompt process faster. Inspect the
model's actual processing progress and hardware utilization before choosing
load-setting changes. Model weights, KV cache, and working buffers all need
memory; an enabled GPU option alone does not prove the entire workload fits in
VRAM. Measure GPU memory and utilization on the machine running the model.
Batch size and parallelism affect memory demand, so compare one deliberate
load-setting change at a time. PickerMux does not automatically change GPU
placement, batch size, parallelism, or retained context.

Upgrade through the [candidate procedure](WEB_SEARCH_ACCEPTANCE.md) and keep an
existing valid certification. Record only the fixed error code, elapsed time,
and numeric progress for diagnosis. Live timeout-reporting acceptance and
external-model web search are still pending.

## Live checks are slow

`doctor --live` and `certify` perform real inference. Large prompts, long
context, model loading, quantization, and local hardware dominate latency; the
loopback bridge is normally not the expensive part.

Do not run certification in parallel with an active local-model task. Watch LM
Studio's model status and resource usage if a request appears idle.

## Uninstall refuses modified configuration

PickerMux uses ownership markers and compare-and-swap checks to avoid
overwriting manual changes. Inspect `~/.codex/config.toml` and the managed state
before deciding what should win.

Status `installed-marker-recovered` is healthy and specific: only the managed
provider end marker is absent, and virtually reinserting that exact line at one
unique safe boundary before the next TOML table or end of file reproduces the
private installation receipt's digest. Blank and comment-only tail lines are
preserved. Inspection leaves the file byte-for-byte unchanged while allowing
refresh, picker selection changes, and uninstall. If the old provider needs the
standalone-search migration, refresh materializes the same verified marker
within that transaction. Any provider-scoped edit, second marker, missing
begin/root boundary, ambiguous candidate, or hash
mismatch remains `inconsistent` and requires manual review.

Use `uninstall --force` only when you have reviewed the conflict and explicitly
want PickerMux to remove its owned block. The command still targets managed
artifacts; it does not delete provider Keychain items or backup directories.

When this state occurs together with `update-required` after a Codex Desktop
upgrade, normal setup and `refresh --full` intentionally remain blocked: neither
operation is allowed to bless edited managed bytes as a new baseline. Use this
manual recovery sequence instead:

1. Fully quit Codex Desktop with `Command-Q`.
2. Run the installed `pickermux doctor`. Version 0.8.0 may report only
   `managed-config: modified`; that is enough to follow this recovery. Version
   0.8.1 names only known affected receipt-owned areas, such as `provider` or
   `provider-scope-tail`, without printing their contents.
3. Review `~/.codex/config.toml` and decide whether the edit must be preserved.
   Keep a private copy of intentional changes, including edits inside PickerMux's
   marked blocks, before forced uninstall removes them. After reinstalling,
   reapply desired settings through supported configuration rather than copying
   old managed blocks back wholesale.
4. If PickerMux's recorded configuration should win, run
   `pickermux uninstall --force`. Do not use `--purge`, delete
   `models_cache.json`, or edit PickerMux's private receipt.
5. Open Codex without PickerMux while signed in and wait for its native model
   picker to load. Fully quit it again.
6. Rerun the latest PickerMux installer, reusing the same custom PickerMux
   configuration if applicable, and then run `pickermux doctor`.

This uninstall/reinstall path also creates a new private bridge capability. If
a diagnostic was shared without redacting the `/c/...` URL, complete this
recovery rather than attempting to reuse the old bridge runtime, and remove the
unredacted diagnostic wherever possible. A browser opening the Responses URL
uses `GET`; `METHOD_NOT_ALLOWED` is expected because inference accepts only its
validated request method and is not evidence that the bridge is healthy.

## A legacy release installer stops before setup

Starting with 0.10.0, the public distribution is a DMG. Use the app
[installation and upgrade procedure](TECHNICAL_GUIDE.md#installation-and-upgrades).
The following applies to immutable earlier CLI installer releases.

The installer fails before mutation when macOS, the CPU architecture, Node.js,
the archive digest, or the archive layout is unsupported. It also refuses root
execution and will not replace an existing unrecognized
`~/.local/bin/pickermux` entry.

Read the first reported preflight failure and correct that condition. Do not
work around it with `sudo`, a disabled checksum, a hand-extracted archive, or
`uninstall --force`. A digest failure can indicate a damaged or incorrectly
published release asset and should be reported without executing that asset.

If setup says Codex Desktop is running, use `Command-Q` and retry only after the
application has fully exited. If model discovery is empty, start the LM Studio
server and load at least one LLM.

## `pickermux` is not found after installation

The managed launcher is `~/.local/bin/pickermux`. PickerMux does not edit shell
startup files. Run it by absolute path, or add the directory to your own shell
configuration and start a new terminal:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

Do not create another system-wide launcher with `sudo`; that file would be
outside the receipt-owned installation and would not be removed safely.

## Upgrade or downgrade is refused

Reviewed app/backend setup, and legacy version-pinned installers, upgrade
only a healthy managed installation. Modified, orphaned, or partially installed state fails closed;
run `pickermux status` and `pickermux doctor` before deciding how to recover.

An implicit downgrade is deliberately refused. If an older version is needed
for diagnosis, do not overwrite the active installation. Capture diagnostics
and open an issue describing the compatibility problem instead.

## Complete CLI removal is refused

For full removal with native Codex defaults, use **Remove PickerMux completely…**
in companion Config, or `pickermux uninstall --purge --restore-native` after
fully quitting Codex. Unlike default uninstall, this explicit mode does not
reactivate a gateway/catalog that preceded PickerMux. A fresh removal preview
and ownership checks remain required; foreign configuration is never deleted
to make restoration appear successful.

If the companion asks for a matching CLI, removal is unavailable through an
older or unverified backend. Update explicitly or use that CLI's documented
manual uninstall. The bundled setup backend cannot purge another installed
source. A login-startup failure stops removal before purge. If backend removal
has succeeded but app cleanup needs retrying, use the cleanup-only retry; it
does not rerun purge or reinstall PickerMux. The final screen directs you to
quit and remove PickerMux.app in Finder.

The toggle remains reversible deactivation. After successfully switching off,
fully quit and reopen Codex to load the native catalog. The catalog retained on
disk is inactive, and the historical provider alias adds no model entries.
If external models remain after a full restart, inspect ownership/status rather
than deleting Codex's account cache or configuration broadly.

`pickermux uninstall --remove-cli` removes distribution files only when their
paths and launcher match the private installation receipt. If that ownership
check fails, integration uninstall can still restore Codex safely, but the
unrecognized CLI files are left untouched for manual review. Backups and
Keychain items remain in either case.

If removal reports a private quarantine-cleanup warning, the integration and
active CLI have still been removed consistently, and a new installation is not
blocked. Inspect only the exact quarantine path printed by PickerMux before
removing that residual directory; never delete its parent directory broadly.

`pickermux uninstall --purge` is the separate full-removal mode. It additionally
removes only validated backup files and exact provider Keychain items recorded
in PickerMux's private, secret-free registry. A modified or foreign LaunchAgent,
invalid receipt, unsafe permission, symbolic link, unexpected backup entry, or
provider-registry change stops the purge. `--force` does not override those
ownership checks.

Every current CLI uninstall mode for the canonical `model_bridge` integration
leaves one intentionally unusable compatibility table in `config.toml` so
historical chats can open. It has no credentials, uses
`http://127.0.0.1:0/v1`, and retries zero times. Continuing an old chat may
require [native-provider recovery](#reconnecting-in-an-old-chat-after-deactivation-or-uninstall),
even with a native model selected. A later PickerMux setup removes only the exact
marker-bounded table. If setup reports a provider-table conflict, do not delete
or edit the table broadly: it was modified or is not PickerMux-owned and needs
manual review. The marker records only whether the restored config must remain
a file; it stores no user content.

All uninstall modes compare `runtime-app` byte-for-byte with the invoking
PickerMux version before changing Codex configuration. A modified or additional
runtime entry, special file, symbolic link, or leftover
`runtime-app.previous-*` package stops removal. Review or repair only the exact
reported state; never remove `~/.codex/model-bridge` recursively.

Fully quit Codex Desktop with `Command-Q` before every uninstall mode. PickerMux
rechecks that condition under the lifecycle lock before changing managed state.

A runtime, backup, or provider-registry cleanup-pending error means the
uninstall or purge failed and the receipt-owned CLI remains available or is
restored for recovery. Do not assume full removal completed. Review only the
exact private quarantine path from the error, then rerun the same uninstall
mode after that state is resolved.

If full purge reports `PICKERMUX_CREDENTIAL_PURGE_INCOMPLETE`, one or more exact
PickerMux provider credentials may already be absent, but the integration,
receipt-owned CLI, provider registry, and backups remain available. Resolve the
reported Keychain error and rerun `pickermux uninstall --purge`; already-absent
registered items count as complete. If it reports
`PICKERMUX_PURGE_COMMIT_INCOMPLETE`, the Keychain phase completed before
integration removal failed. Do not recreate registry files or delete native
Codex state manually; fix the reported integration problem and retry the same
command. PickerMux never reads credential values to manufacture a rollback.

## Safe diagnostic sharing

Before posting output, remove:

- bearer tokens, cookies, and API keys;
- account, organization, and workspace identifiers;
- the random `/c/...` capability path;
- private prompts and model responses;
- local usernames and unrelated absolute paths;
- private hostnames, IP addresses, and model names when they reveal internal
  infrastructure.

Use `credential-status`, not direct Keychain inspection, when showing whether a
provider credential is configured. Suspected vulnerabilities belong in a
private report under [SECURITY.md](../SECURITY.md).
