# PickerMux technical guide

This guide collects the operational and technical detail behind the macOS app.
For the short installation walkthrough and DMG download, see the
[README](../README.md). For implementation contracts, see
[Architecture](ARCHITECTURE.md) and [Security](../SECURITY.md).

PickerMux is an unofficial community project. It is not affiliated with,
endorsed by, or supported by OpenAI, Codex, or LM Studio.

## Providers and requirements

Codex Desktop uses the Responses API to connect to PickerMux. Native account
models and external models share the picker, with separate routing and
credentials. Dedicated adapters translate supported provider APIs.

| Provider kind | Model discovery | Capabilities |
| --- | --- | --- |
| `lmstudio-responses` | Loaded LLMs with measured metadata, or an explicit allowlist. | Responses routing, model-bound tools, and LM Studio-specific adapters. |
| `openai-responses` | Explicit allowlist verified against the provider's `/models` response. | Responses routing and model-bound tools for compatible local or remote providers. |
| `ollama-chat` | Allowlisted local model tags verified through Ollama’s native API. | Text and certified Direct tools over `/api/chat`, model-reported reasoning choices, token counts, and measured output speed. |
| `mlx-chat-completions` | Explicit immutable profiles on Apple-silicon loopback. | Experimental text and reviewed model-bound function tools; no reasoning, media, or compaction. |

Responses providers must implement the required Responses contract, including applicable
streaming and tool roundtrips. Supporting `/v1/chat/completions` alone is not
sufficient. Loaded-model discovery, Efficient Fidelity, and the local
context-compaction adapter are specific to LM Studio.

The companion’s first-install default is LM Studio at
`http://127.0.0.1:1234/v1`. The Config window can set up or switch the LM
Studio and Ollama presets. Use the CLI for custom, credentialed, and
multi-provider configurations. Subsequent app actions reuse the installed
configuration. [Local provider presets](CONFIGURATION.md#local-provider-presets),
[authenticated Responses providers](CONFIGURATION.md#authenticated-responses-compatible-provider).

For a first custom-provider setup after copying the app, invoke its bundled
CLI with a reviewed configuration file. Keep Codex fully quit. Setup may
send certification prompts to eligible models.

```bash
node /Applications/PickerMux.app/Contents/Resources/Backend/bin/pickermux.mjs setup --config /path/to/provider-config.json
```

Ollama serves the same local HTTP API from its desktop app or `ollama serve`.
For CLI setup, use the
[custom Ollama configuration example](CONFIGURATION.md#custom-ollama-configuration).

With LM Link, retain the local LM Studio endpoint: LM Studio forwards inference
to the linked device internally. See
[LM Link API documentation](https://lmstudio.ai/docs/developer/core/lmlink).

The app requires macOS 13+, Apple silicon or Intel, and Node.js 22.15.0 or newer
with native Zstandard support. It validates Node at `/opt/homebrew/bin/node`,
`/usr/local/bin/node`, or `/usr/bin/node`; an interactive-shell-only runtime is
insufficient. It bundles the PickerMux backend, not Node.js. Check the runtime
with `node --version`; reopen the terminal after installing Node.js if necessary.

Codex must have been opened while signed in to create an account model cache
matching its installed client version. Cache age alone does not invalidate a
matching snapshot. Native models appear only if the signed-in account is
entitled to them. Fully quit Codex before changing its integration or catalog.

## Installation and upgrades

The end-user distribution is a universal DMG. Open it, drag **PickerMux.app** to
Applications, eject the image, then run the copied app. The image contains the
app and an Applications shortcut. Copying it does not install the integration,
modify Codex configuration, or send provider requests. Turn on **Use PickerMux
in Codex** with Codex fully closed to authorize setup.

Setup uses a fresh configuration preview, verified backup, lifecycle lock, and
rollback. It preserves unrelated user settings and rejects concurrent edits.
It can replace a recognized Ollama gateway; an unknown gateway or modified
managed state requires review. PickerMux retains an explicit provider to keep
the qualified HTTP/SSE transport and zero-retry settings.

An upgrade also preserves an explicit native-only `providers: []` service
configuration. That behavior is intentional, but it means there is no external
provider to discover: only native models appear in the Codex model picker and
the menu has no provider usage to show. PickerMux 0.24.6 detects that exact
state and offers **Config → Enable LM Studio models…**. It obtains a redacted
preview from the receipt-active installed release and asks **Enable LM Studio
models?** before the explicit **Enable LM Studio** confirmation. Keep Codex
fully closed and LM Studio running with at least one loaded model. The fixed
target preserves the installed bridge settings, unrelated user settings and
historical chats. It is unavailable for any configuration that already has an
external provider, accepts no caller-selected provider/model/path, and uses the
same setup transaction and rollback as installation.

Setup certifies discovered models without a valid base tool receipt after the
installation transaction. This sends live test prompts and can take several
minutes per model. Existing valid certifications are retained. If certification
fails, installation may be retained with certification incomplete; models
without valid evidence remain text-only or blocked pending recovery. Keep the
configured models available, run `pickermux doctor`, then use
`pickermux certify --all` to retry. See
[certification recovery](TROUBLESHOOTING.md#installation-completes-but-model-certification-does-not).

The installed CLI is exposed as `~/.local/bin/pickermux`; managed versioned
distribution files live under `~/Library/Application Support/PickerMux`.
The source checkout is separate from the installed runtime. Setup runs as the
current user, without `sudo` or automatic shell-profile edits. Use the absolute
CLI path if `~/.local/bin` is absent from `PATH`.

For an app upgrade, quit PickerMux before replacing its bundle from the new DMG.
App and installed CLI/runtime versions are distinct: copying the bundle alone
does not activate a new installed backend. In the 0.22.1 app, choose
**Settings → Update installed backend…** while Codex is fully closed to review
an upgrade from the verified bundled payload. It reuses the installed provider
configuration. The current app calls that window **Config**, so use **Config →
Update installed backend…**. Review and authorize the proposed change.
PickerMux does not update silently. Valid certifications are preserved; failed
installation activation restores the previous state. A retained installation
with incomplete certification is reported separately.

Since 0.22.2, the companion presents this review automatically after a
successful status check finds an active, validated integration with an older
backend, Codex fully closed, ready cache and compatibility checks, no pending
recovery, and no other operation or confirmation in progress. Confirming the
review once authorizes the same pinned preview/apply transaction; the offer itself
does not change the installation or quit Codex. It appears once per app/backend
version pair in the current app process. Cancellation or failure leaves the
manual Config action available for a deliberate retry. While Codex runs,
Config shows the version difference and reviewed update action, and the
automatic offer waits. The compact menu has no **Complete PickerMux setup** or
**Complete Codex setup…** prompt. Inactive or unsafe integrations are not
automatically activated.

Update checks in Config identify the public DMG release and open its download.
App replacement happens through the DMG; no separately published CLI archive is
required. See [the companion guide](MACOS_COMPANION.md) for the exact action
labels and supported states.

Earlier CLI-only releases offered an archive, release manifest, checksums, and
`install.sh`. Their pinned assets remain useful for historical recovery; do not
expect `releases/latest/download/install.sh` in a DMG-only release. Do not
substitute source files into a receipt-owned runtime or bypass an immutable
package checksum mismatch. See [Releasing](RELEASING.md) for provenance,
Developer ID signing, notarization, and Gatekeeper checks.

Reopen Codex after setup or refresh. Its catalog loads at process startup:
closing a window does not suffice; use **Codex → Quit Codex** or **Command-Q**.

### Verify the installation

```bash
~/.local/bin/pickermux --version
~/.local/bin/pickermux status
~/.local/bin/pickermux doctor
~/.local/bin/pickermux discover
```

Compare the CLI version with the app version in Config. `status` checks
managed configuration, catalog, compatibility, bridge, and recovery phase.
`status --json` exposes `fullRefresh.status` and `fullRefresh.phase`. `discover`
lists models under the installed discovery policy.

`doctor` is deterministic and sends no model prompt. Its independent
`codex-account-cache` check can inspect the signed-in cache even when the bridge
or mixed catalog is absent. `doctor --live` adds a real provider inference check
and should be used intentionally. See
[CLI and Node troubleshooting](TROUBLESHOOTING.md#companion-cannot-find-or-validate-the-cli-or-nodejs).

## Daily use and discovery

Make your provider models available, fully quit Codex, refresh the picker,
then reopen Codex and select a namespaced external model in the Codex model
picker. The compact PickerMux menu reports providers and their usage; it is not
a second list of individual models. The app offers **Refresh picker** and **Open
Codex**; the equivalent refresh is:

```bash
pickermux refresh
```

Ordinary refresh does not send certification prompts, quit Codex, or perform
full account-cache recovery. Models discovered after setup need explicit
certification before tool access.

LM Studio's default `loaded` mode reads `/api/v1/models` metadata and publishes
only loaded LLMs with a confirmed context size. It excludes embeddings, unloaded
models, invalid identifiers, and foreign namespaces. Multiple instances of one
model use the smallest reported context. Models below 32,768 tokens show a
picker warning; their real context value is preserved.

Provider discovery pauses while Codex runs. When synchronization is permitted,
an intentionally stopped LM Studio server produces a native-only catalog; a
disappearing selected model returns to the configured native fallback. Transient
errors retain the last known good catalog. A Codex version mismatch stops
refresh before provider discovery or credential lookup and retains existing
catalog and account-cache files.

The compact menu keeps token usage, **Refresh picker**, and **Open Codex**
visible. Usage cards visualize the input and output proportions for each
provider’s latest request and its accumulated counts. Config contains **Check
status**, **Check installation**, **Installation details**, and **Full
refresh…**, as well as login startup, notifications, refresh after Codex fully
closes, token reset, and update checks. Full refresh and token reset remain
visible when unavailable and explain why they are disabled. One divider appears
above the Config/Help/Quit footer group; those three rows have no dividers
between them. Setup and installed-backend update recovery also stay in Config;
the compact menu does not duplicate them as completion prompts. **Output
speed** and **Request rate** use validated measurements of the same provider’s
latest request. Automatic refresh and
notifications are off by default. Automatic refresh never repairs
mismatches, certifies models, updates software, or quits Codex. A status check
inspects installation state; it does not retry setup or prove the model server
is reachable. [Full companion guide](MACOS_COMPANION.md).

PickerMux 0.30.0 restores the token-reset action for a valid receipt-owned
distribution containing the optional reviewed `runtime/mlx` payload. The
installed launcher accepts only the complete four-file runtime, private real
directories, single-link regular files, bounded contents, and the exact
receipt-bound distribution digest. Missing, added, modified, linked, or shared
runtime state remains unsafe. The app's bundled fallback does not inherit reset
authority; only the validated installed backend can clear durable accumulated
counts while retaining the last request.

## Tool certification

New external models start without tools or shell access. Base live certification
checks text, streaming, direct functions, parameterless functions, namespaced
JSON/streamed functions, tool results, and long-context behavior. A base pass
grants Direct fidelity, bound to the exact provider, model, context, capability
metadata, and Codex client version.

The revised LM Studio tool-result probe supplies the complete conversation,
including the validated function call and its matching result, as Codex does.
It establishes the continuation rule before requesting the function call and
requires an exact fresh marker supplied only in the tool result. An ordinary
acknowledgement, extra text, or another tool invocation fails the gate. The
probe does not interpret textual `<tool_call>` tags as executable calls.

When LM Studio's discovered metadata offers reasoning but no `off` or `none`
option, every base probe has a fixed 2,048-token output budget, including text,
streaming, and long context. Other models retain their existing budgets. This
allows room for mandatory reasoning; it changes neither the configured
reasoning mode nor the success criteria, and adds no retries.

The LM Studio long-context probe uses numbered records marked as inert test
data instead of repeating one token thousands of times. It still requires the
exact final marker and provider-reported input-token usage at or above the same
model-derived minimum. This avoids turning the check into an analysis of
pathological repetition without reducing its measured context requirement.

This LM Studio probe revision participates in certification fingerprints.
After upgrading to a backend containing the revision, earlier LM Studio passes
become stale and require fresh certification. The receipt-store schema stays
at version 1, preserving pending recovery state. Generic Responses and MLX
probe contracts and fingerprints are unchanged. Editing this source checkout
does not update the installed backend; use the normal reviewed backend upgrade
before retesting.

For LM Studio, an additional tool-search probe can grant Efficient Fidelity.
If that additive evidence fails or becomes stale while the base receipt remains
valid, the model retains Direct fidelity. Missing or stale base evidence means
text-only operation or quarantine pending recovery. No provider-wide switch
bypasses certification.

Setup certifies eligible models with automatic certification and missing or
stale base receipts. Ollama begins its Direct probes through **Certify
models…** or the CLI command below, after fully quitting Codex. It requires
Ollama 0.40.18 or newer and an eligible locally installed model.
[Ollama certification setup](CONFIGURATION.md#ollama-tool-certification).

Use **Certify models…** in the app or run the CLI for a specific target.

```bash
pickermux certify --model lmstudio/example-model
pickermux certify --model 'ollama/MODEL:TAG'
pickermux certify --all
```

If a model passes the base matrix but its optional deferred-tool checks are
unreliable, request Direct fidelity explicitly:

```bash
pickermux certify --model lmstudio/OWNER/MODEL --direct-only
```

`--direct-only` is supported only by `certify`, with either `--model` or
`--all`. It runs every base gate through the same transaction and skips only
the optional Efficient Fidelity probes. After a successful base pass, Codex
can use the model's Direct file and command tools with complete tool schemas;
deferred tool search is disabled. An existing Efficient Fidelity receipt is
replaced by the new Direct receipt through normal recertification. Failure
still recovers conservatively. Ordinary `certify` and automatic setup retain
their existing optional-probe behavior.

Use the exact discovered public slug. Do not certify alongside an active
provider-model turn. Certification blocks new ordinary requests to the target
and publishes a conservative catalog before enabling the private probe transport.
An already admitted request may finish. An interrupted transition leaves the
model quarantined; correct the reported problem and rerun the same certification.
Receipts store outcomes and fingerprints, never prompts, responses, or credentials.

### Efficient Fidelity and text-only performance

An Efficient Fidelity-certified LM Studio model keeps Codex's complete agent
instructions and conversation. Codex searches its deferred tool inventory and
supplies selected public schemas for the next inference. Non-deferred functions
remain available. PickerMux translates the roundtrip; it does not choose or
execute tools, approve actions, or run a separate agent. The current path uses
full replay rather than provider-side `previous_response_id` state.
Its discovery description explicitly explains how to find and load a missing
tool while retaining Codex's original description and tool inventory. Tool
schemas are reconstructed from each request; an earlier lookup or a compacted
summary alone does not keep a deferred tool loaded.
See [Efficient Fidelity architecture](ARCHITECTURE.md#efficient-fidelity).

Uncertified text-only LM Studio routes instead use a compact assistant profile
and omit only generated bootstrap fragments whose provenance and shape are
verified. User messages, attachments, history, project instructions, current
environment facts, and selected skill instructions are retained. Unknown or
malformed fragments remain untouched. Certified models receive the full coding
harness. Privacy-safe byte/part counters in `doctor` contain no prompt text,
model/provider identities, paths, or request identifiers.

These optimizations reduce input-prefill work, not token-generation time.
Hardware, quantization, loaded context, project instructions, and history still
affect latency. Compare uncached prompt tokens and time to first output in the
provider log using a new short conversation. See
[slow first-token troubleshooting](TROUBLESHOOTING.md#lm-studio-takes-minutes-before-the-first-token)
and the [Fast Agent feasibility report](FAST_AGENT_FEASIBILITY.md).

## Web search and context compaction

Tool-certified external models can use Codex's client-executed `web.run`.
Codex performs the search through its native service, returns source text, and
lets the selected external model write the answer. Search uses native credentials
only on the native route; it requires no extra provider key. PickerMux makes no
additional external inference call to execute a search and does not cache or
truncate search results.

LM Studio receives translated function names. For the reviewed `web.run`
description, PickerMux explicitly identifies the canonical tool and tells the
model to call its currently advertised function alias. `open` and `find` are
operations within that tool. `open.ref_id` accepts a direct source URL or a
previous result ID, so opening a user-supplied link needs no preceding search.
Unknown or edited web descriptions remain unchanged. This guidance changes no
tool parameters, certification grants, or native request behavior and does not
guarantee correct facts or a successful source retrieval.

Search requires native search access and an exact valid tool certification.
`bridge.webSearchModel`, or `bridge.defaultModel` when omitted, identifies the
native service request parameter; it does not change the answer model or prove
the backend's internal model or billing. Existing disabled search settings
remain respected. Ask for a sourced lookup and confirm an actual tool execution;
an answer containing a link alone is insufficient. See
[search configuration](CONFIGURATION.md#shared-web-search),
[search acceptance](WEB_SEARCH_ACCEPTANCE.md), and
[search troubleshooting](TROUBLESHOOTING.md#web-search-is-missing-or-fails).

LM Studio's context-compaction adapter translates Codex's supported contract
into a bounded text summary request. It retains conversation messages, tool
results, and URLs while omitting separately supplied current base instructions
that Codex resends on ordinary turns. The summary has no tool authority. Output
is validated and encrypted with installation-, provider-, model-, and
context-bound state before Codex receives a compaction item.

Ordinary requests add no summary call. Summaries are lossy, and models are not
guaranteed to interpret history correctly. Normal refresh and upgrades retain
the installation key; full recovery or reinstallation replaces it, invalidating
earlier encrypted continuations. Other providers do not inherit this adapter.
See [compaction configuration](CONFIGURATION.md#lm-studio-context-compaction)
and [compaction architecture](ARCHITECTURE.md#lm-studio-context-compaction).

## GPT-Live voice and local tasks

The 0.22.0 backend supports the reviewed GPT-Live WebRTC bootstrap.
Start voice in Codex with an available native account and voice feature. The
voice model is separate from the selected task model: GPT-Live handles speech
through OpenAI and delegates work back to the existing Codex chat. A selected
local model continues receiving those tasks through its ordinary Responses
route. Its tools still require exact model certification; voice grants no
additional tools or local audio capability.

Voice audio, initial conversation context, and context supplied during the
voice session go to OpenAI even when the task model is local. This feature
does not provide an entirely local voice session. Account access, native sign-in,
and Codex's voice availability remain prerequisites. See the official
[voice feature guide](https://learn.chatgpt.com/docs/features/voice) and
[Live delegation guide](https://developers.openai.com/api/docs/guides/live-delegation).

PickerMux adapts only the exact capability-scoped `POST /v1/live` bootstrap
to the native service. Codex handles WebRTC media and its direct native
sideband connection. Bridge WebSocket upgrades remain unsupported; unknown
request or response shapes fail closed. The implementation follows the
[reviewed public client](https://github.com/openai/codex/blob/d61c7a824f951abfb2133ed8aebefaed651156d4/codex-rs/codex-api/src/endpoint/realtime_call.rs)
and [separate realtime model selection](https://github.com/openai/codex/blob/d61c7a824f951abfb2133ed8aebefaed651156d4/codex-rs/core/src/realtime_conversation.rs#L1552).

This support is experimental. Voice and local delegation require manual
target-Mac validation with native account access and a compatible client.
A source checkout change does not update an installed backend. Manual acceptance
requires an explicitly authorized target Mac and the normal reviewed backend
installation or upgrade while Codex is fully closed:

1. Record the tested PickerMux backend and Codex versions without private
   configuration, credentials, account identifiers, or capability URLs.
2. Select a native model, start voice, speak a short nonsensitive request,
   confirm an audible reply, then end voice normally.
3. Select an available, certified local model and start voice again. Ask it to
   inspect a small test project's files and explain the result. Confirm the
   delegated task stays on the namespaced local model, the local provider
   performs inference, and the spoken answer reflects that result.
4. End and restart voice, then confirm ordinary local text/tool requests still
   work. Record failures using fixed error codes rather than raw voice requests,
   SDP, upstream error bodies, or transcripts.
5. Run the offline `live-wire` and `live-proxy` suites to verify unsupported
   shapes, oversized input/replies, upstream failures, and native credential
   isolation with synthetic data. These checks do not establish account or
   voice service availability.

## Codex update recovery

After an update, inspect **Config → Check status**, **Config → Check
installation**, or:

```bash
pickermux status
pickermux doctor
```

For modified managed configuration, review the edit through
[configuration recovery](TROUBLESHOOTING.md#uninstall-refuses-modified-configuration)
before retrying setup. Do not use full refresh to overwrite edited state.

For an intact installation with outdated account visibility, use **Config →
Full refresh…** or run the receipt-active installed CLI:

```bash
pickermux refresh --full
```

This opt-in operation explains two graceful Codex quits and possible task
interruption, then requires the exact confirmation `FULL` in the CLI. `--FULL`
is an alias, but `--json` and `--config` cannot accompany full refresh. The GUI
uses the same receipt-bound scheduler after native confirmation, even if Codex
is currently running; it cannot select a provider, model, executable,
configuration path, or force option. Its Config button remains visible when the
current verified state cannot authorize the operation and shows the disabled
reason instead of disappearing.
An independent helper suspends PickerMux, opens Codex natively, waits for a
newly valid account cache, quits Codex again, transactionally reactivates
PickerMux, and reopens Codex. Installed settings, receipts, backups, and provider
credentials are retained; earlier encrypted compaction continuations expire.

The helper never forces a refused or timed-out quit. A private checkpoint allows
an interrupted recovery to resume after fresh confirmation. Edits to temporary
native configuration block reactivation. A bridge quarantined after a client
update can schedule recovery if its ownership proofs remain intact. See
[full-refresh troubleshooting](TROUBLESHOOTING.md#full-account-cache-refresh-stops-before-completion).

If integration is absent, first open Codex while signed in until its native
picker loads, fully quit, then set up PickerMux with the intended configuration.
Do not delete Codex authentication or account model caches as a workaround.

## Deactivation and removal

Turning **Use PickerMux in Codex** off stops the bridge and removes active
integration references, while retaining CLI, runtime, provider settings,
certifications, and backups. The mixed catalog retained on disk is inactive.
Fully quit and reopen Codex to load the native picker. Reactivation checks the
retained ownership and configuration before restoring the integration.

For complete removal, fully quit Codex and use **Config → Remove PickerMux
completely…**. Its fresh preview and explicit confirmation authorize native
Codex restoration, owned runtime/CLI removal, verified backup deletion, and
deletion of registered PickerMux provider credentials. Login startup must first
be verified disabled. Native sign-in, model caches, projects, chats, and unrelated
settings remain. The equivalent command is:

```bash
pickermux uninstall --purge --restore-native
```

Native restoration omits only receipt-recorded root model, provider, catalog,
reasoning, and gateway overrides. It does not reactivate an earlier Ollama
gateway. Foreign, edited, ambiguous, or concurrently changed routing state blocks
this mode; it cannot be combined with `--force`. Complete app removal requires
the receipt-validated installed CLI's native-removal capability (0.9.5+), rather
than a fallback purge from the bundled setup backend.

After success, quit PickerMux, move its app from Applications to the Trash in
Finder, and reopen Codex. If the app reports that integration and CLI are already
absent, only its bundle remains. Partial or unknown state is reported separately.
The app does not recursively delete its own bundle.

| CLI mode | Scope |
| --- | --- |
| `uninstall` | Restore previous Codex configuration; remove integration, LaunchAgent, and runtime. |
| `uninstall --remove-cli` | Also remove the receipt-owned launcher and CLI distribution. |
| `uninstall --purge` | Also delete verified backups and registered provider credentials. |
| `uninstall --purge --restore-native` | Full owned removal with native defaults instead of the previous gateway. |

The first three modes restore the previous configuration, which may contain an
older Ollama integration. The first two retain backups and credentials. Every
mode rejects unrecognized deletion targets. Purge inventories exact paths,
hashes, ownership, and device/inode identity; it never recursively deletes an
untrusted directory. Keychain deletions cannot be rolled back: a partial failure
retains recovery state and reports incomplete removal. See
[the purge security boundary](../SECURITY.md#uninstall-and-purge-boundary).

Canonical installations retain an inert `model_bridge` provider table so older
chats can open. It has no credentials, catalog models, or usable provider route.
Changing the selected model may leave a historical chat's saved provider on
`model_bridge`. To continue that chat natively, follow
[native-provider recovery](TROUBLESHOOTING.md#reconnecting-in-an-old-chat-after-deactivation-or-uninstall).
A later installation removes only the exact unchanged compatibility table.

### Repair historical chats

If an older uninstall broke chats with “Model provider `model_bridge` not found,”
fully quit Codex and use `pickermux repair-chats`. It restores only the inert
table, without setup, inference, or a current account cache. A trusted source
checkout can run `node bin/pickermux.mjs repair-chats` from its repository root.

The historical 0.8.3 release provides a pinned repair-only installer:

```bash
/usr/bin/curl --proto '=https' --proto-redir '=https' --tlsv1.2 -fsSL https://github.com/patrickschiller/pickermux/releases/download/v0.8.3/install.sh | /bin/sh -s -- --repair-chats
```

This legacy installer verifies its payload and does not run setup. Download and
inspect the script first if required by your threat model; its bootstrap trusts
HTTPS, GitHub, and the release publisher. This repair restores parsing
compatibility only; it does not migrate a chat's saved provider. See
[historical chat recovery](TROUBLESHOOTING.md#historical-chats-cannot-load-model_bridge)
and [native-provider recovery](TROUBLESHOOTING.md#reconnecting-in-an-old-chat-after-deactivation-or-uninstall).

## Routing and security

```mermaid
flowchart LR
    C[Codex Desktop] --> B[Private loopback bridge]
    B -->|exact native slug| N[Native Codex backend]
    B -->|namespaced external slug| E[Configured external provider]
    D[Measured metadata and certification] --> K[Mixed catalog]
    K -. loaded at startup .-> C
```

The bridge listens only on `127.0.0.1` behind a random private capability path.
Each public slug resolves to one immutable route; unknown, ambiguous, or prefix
matches fail before provider I/O. Native requests preserve qualified request
and response bytes. External requests use narrow body/header allowlists and
only the selected provider's credentials.

PickerMux never reads `~/.codex/auth.json`. Native tokens, cookies, account
identifiers, attestation values, and Codex metadata never reach an external
provider. Persistent provider credentials can use provider-specific Keychain
items; secrets stay out of configuration, receipts, and status. Inline secrets,
URL credentials, wildcard model lists, unapproved private-network targets,
unsafe ownership, and malformed input fail closed.

Managed files remain private. Lifecycle changes use locks, ownership receipts,
compare-and-swap checks, staging, and rollback. Compatibility mismatches
quarantine model traffic while preserving privacy-safe status and diagnosis.
The app uses fixed protocol actions, validated executables, narrow environments,
bounded output, and fixed GUI text. It never edits Codex TOML or private lifecycle
files directly.

Read [SECURITY.md](../SECURITY.md) before sharing diagnostics or reporting a
vulnerability. Remove credentials, account identifiers, usernames, private model
data, capability paths, and unredacted logs from reports and screenshots.

## CLI reference

Run `pickermux help` or `pickermux --help` for the compact reference.
`bin/lmstudio-picker.mjs` remains a compatibility alias. From a development clone,
replace `pickermux` with `./bin/pickermux.mjs`.

| Command | Purpose |
| --- | --- |
| `--version` | Report the exact CLI version. |
| `setup [--config PATH] [--json]` | Install/upgrade and certify models missing a valid base receipt. |
| `discover` | List models under the configured discovery policy. |
| `build` | Build and validate a catalog without installation. |
| `install` | Install integration/service, then certify missing base receipts. |
| `refresh` | Rediscover models and transactionally refresh catalog/runtime. |
| `refresh --full` | Confirm native account-cache recovery and reactivation. |
| `status [--json]` | Inspect managed state and compatibility. |
| `doctor` / `doctor --live` | Deterministic checks / additional real inference. |
| `certify --model SLUG` / `certify --all` with optional `--direct-only` | Live model-bound certification; `--direct-only` skips only optional Efficient Fidelity probes. |
| `repair-chats [--json]` | Restore an inert historical-chat provider table. |
| `credential-set PROVIDER` | Store an interactively entered credential in Keychain. |
| `credential-status PROVIDER` | Report credential availability without its value. |
| `credential-delete PROVIDER` | Delete the named provider's Keychain item. |
| `uninstall [--remove-cli \| --purge] [--restore-native]` | Owned removal; native mode requires purge. |
| `companion status` / `companion run` | Secret-free GUI snapshots / bounded stdin requests. |

## Limits and development

- macOS only; the companion requires macOS 13+.
- Catalog changes require a full Codex restart, with no supported live reload.
- Provider compatibility follows the contract of its
  [configured adapter](CONFIGURATION.md#supported-provider-kinds).
- Quality, tool decisions, and latency depend on model, context, quantization,
  hardware, and provider configuration; certification does not guarantee every
  task outcome.
- Setup, live diagnosis, and certification can send real inference requests.
- Full refresh changes application and service state, requiring target-Mac
  acceptance beyond isolated state-machine tests.
- Native model visibility and search depend on account access.
- Efficient Fidelity optimizes deferred schemas, not the rest of the harness
  or conversation; compaction has separate model-bound recovery limits.

For development, clone the repository and run the offline checks:

```bash
git clone https://github.com/patrickschiller/pickermux.git
cd pickermux
npm run verify
```

The runtime has no third-party npm dependencies. CI checks supported Node.js
versions on macOS. The companion adds Swift protocol, process, ownership,
login/removal, and lifecycle tests plus a universal build. Signing, notarization,
Gatekeeper, and real Codex/provider acceptance are separate checks.
See [Contributing](../CONTRIBUTING.md),
[companion development](MACOS_COMPANION.md#development-and-distribution),
[Releasing](RELEASING.md), and [Troubleshooting](TROUBLESHOOTING.md).
