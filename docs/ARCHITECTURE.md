# PickerMux Architecture

This guide explains what PickerMux runs on your Mac.

## Design goals

PickerMux is designed around five invariants:

1. Native Codex models and external models share a picker, not a trust domain.
2. A model slug must resolve to exactly one immutable route.
3. Native credentials and metadata must never reach an external provider.
4. External capabilities must be measured rather than assumed.
5. Installation and refresh must either complete fully or restore the previous
   working state.

## Components

```mermaid
flowchart TB
    subgraph Codex[Codex Desktop process]
        UI[Model picker]
        Client[Responses client]
    end

    subgraph Local[Private per-user PickerMux runtime]
        Catalog[Mixed model catalog]
        Bridge[Loopback bridge]
        Registry[Immutable route registry]
        Sync[Catalog synchronizer]
        Receipts[Certification receipts]
        Compat[Compatibility manifest]
    end

    subgraph Providers[Upstream providers]
        Native[Native Codex backend]
        LM[LM Studio]
        Ollama[Local Ollama]
        Other[Optional Responses-compatible provider]
        Kolibri[Managed MLX server]
    end

    UI --> Catalog
    Client --> Bridge
    Bridge --> Registry
    Registry --> Native
    Registry --> LM
    Registry --> Ollama
    Registry --> Other
    Registry --> Kolibri
    Sync --> Catalog
    Receipts --> Catalog
    Compat --> Bridge
```

The service is installed as a user LaunchAgent. Its runtime copy lives outside
the source checkout so macOS privacy protection on folders such as Documents
does not break login-time startup.

Configured external providers have four supported kinds. `lmstudio-responses`
adds LM Studio-specific metadata discovery and request adapters.
`openai-responses` supports explicitly configured local or remote Responses
providers with a model allowlist verified through `/models`. Both route model
requests through the Responses API and require exact model-bound certification
before tool access. `ollama-chat` adapts the native Ollama chat API for
local text, certified image attachments, and certified Direct tools.
`mlx-chat-completions` is a separate experimental adapter
for immutable local HF model profiles and reviewed Kolibri tools. LM Studio
provides automatic discovery of loaded models. Local V2 context compaction
is available for LM Studio and Direct-certified Ollama routes. Reviewed MLX
tools can also certify Efficient Fidelity.
The companion's integration switch defaults to LM Studio on first install.
A separate Config action reviews the local LM Studio and Ollama presets.
Custom provider configurations use the CLI.

### Ollama text, image attachments, and Direct tools

The `ollama-chat` adapter uses a literal IPv4 loopback HTTP origin and an
explicit list of tagged model IDs. Discovery verifies the installed tag
with `/api/tags` and confirms local text completion and model context limits
with `/api/show`. The route uses Ollama’s local-only model selector and sends
the configured context window as `num_ctx`. Ollama models enter the catalog
without tools. Starting with Ollama 0.40.18, a model that advertises tools
and has a verified digest is eligible for explicit Direct certification.
PickerMux discovers the full digest through `/api/tags` and checks model
details through `/api/show`.

The Direct receipt binds the exact digest, Ollama version, endpoint, context,
reasoning profile, and Codex version. For tool traffic the bridge checks the
server version and uses `sha256:<full digest>:local` for `/api/chat`.
This keeps tool authority on the tested artifact if the local tag changes.
If that digest cannot be reached, the tool request fails. Setup and provider
switching leave Ollama certification to an explicit action.

For a certified request, the adapter flattens Codex function and namespace
declarations to request-local native Ollama function names. It projects
validated tool calls and their matching history back to the Responses
contract.

For [eligible short text turns](CONFIGURATION.md#ollama-tool-certification)
the adapter validates the full request and byte limit before deriving a
tool-free first pass on the same pinned model. It preserves the conversation
and instructions and appends fixed guidance. With no response tool codec,
the first pass cannot produce a callable function. PickerMux buffers up to
256 UTF-8 bytes while the text could be the exact `PICKERMUX_NEEDS_TOOLS`
signal after trimming whitespace. Only a completed stop and clean EOF
can trigger a second generation. It uses the original validated bytes,
never content from the signal, after checking the receipt, runtime and
receipt again. All attempts share the same deadline. Streaming text is
released as soon as the signal can be ruled out.

Only calls authorized for the current request can be emitted to
Codex. When a live certified request includes tools, PickerMux instructs
the model to emit at most one call and wait for its result. For ordinary
certified requests where a call is optional, it can validate up to eight
consecutively numbered Ollama calls in the same response. It exposes only
index zero after a successful completion and clean EOF. Later calls and
any accompanying text that could imply they ran are omitted from replay.
Malformed or unadvertised calls anywhere in the response prevent tool
output. Before sending a response to Codex for an ordinary request with
optional tools, PickerMux can discard a response that selected an
unadvertised function and retry generation once with fixed guidance.
On the first retryable stream, PickerMux stages up to 64 KiB of provisional
UTF-8 answer text. It publishes the text after a validated completion and
clean EOF. If the text exceeds the bound, PickerMux starts streaming the
answer and gives up the retry for that response. Thinking, empty frames and
withheld tool calls leave the retry available, and local activity remains live.
The retry uses the same pinned model, reasoning level and tool inventory
within the original total upstream deadline. PickerMux rechecks the
certified server version and validates the new response from scratch.
Required calls, forced selections and certification probes retain their
strict checks. Codex runs tools and owns approval.
Ollama’s Direct mode covers function tools and matching tool results. For an
explicitly closed empty argument schema, the adapter advertises one fixed
boolean field to Ollama. Only that exact value decodes to an empty argument
object for Codex. Replay encodes the same field only from a validated empty
argument object.
[Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling).

When `/api/show` advertises usable thinking controls, PickerMux publishes
the mapped reasoning selections for that exact local route. Supported named
levels use their Ollama values. Boolean thinking uses **None** for `false`
and **High** for `true`, labelled **Thinking on (Ollama)**. Codex supplies
the selection as the request’s `reasoning.effort`, and the adapter sends the
matching `think` value. Missing or unrecognized thinking metadata leaves
the route with its conservative `none` profile.
[Ollama thinking controls](https://docs.ollama.com/capabilities/thinking).

The adapter projects text instructions and full message history into
`POST /api/chat`. It translates bounded UTF-8 NDJSON or JSON responses
into the Responses format. Provider-visible data is limited to the local
model selector, text messages, certified image attachments, generation
controls, streaming preference, and the function schemas and matching history
authorized by Direct certification.
The adapter validates the terminal Ollama frame before publishing usage.
Its output timing comes from `eval_duration` and is associated with the same
request as `prompt_eval_count` and `eval_count`.

The catalog advertises image input after a separate certification passes the
synthetic image check at every published reasoning effort. Discovery checks
the vision capability on the tag and on the immutable local digest. The image
receipt binds that digest, Ollama version, endpoint, context, thinking profile,
and Codex version. Each image request checks the receipt and Ollama version
and uses the pinned local selector. The adapter accepts canonical inline
PNG, JPEG, and WebP data in user messages and maps it to Ollama’s per-message
`images` array. The reviewed Codex attachment label loses its local path.
The adapter rejects remote URLs, file IDs, and image-bearing tool results.
Ollama V2 compaction rejects transcripts containing images.
[Ollama Vision API](https://docs.ollama.com/capabilities/vision).

On follow-up turns, Codex Desktop can represent open and selected Page
context as standalone `function_call_output` records. For Ollama, PickerMux
removes only the reviewed Page record shapes with namespace `agent` and no
call ID, before checking for tool history. Page bodies stay outside the Ollama
request. Actual tool history and forced tool choices require a current Direct
receipt and valid request schemas. Unrecognized output records are rejected.

Codex Desktop also delivers tasks from another chat as standalone
`codex_app/send_message_to_thread` results. Before replay, the Ollama
adapter validates that record and extracts the task text as attributed
assistant context at the original position. A terminal handoff in ordinary
inference receives a fixed continuation instruction. Chat and item IDs stay
inside PickerMux. Paired tool results follow the existing replay rules.

For Codex V2 context compaction, the adapter accepts a bare trailing
`compaction_trigger` on full replay for an Ollama route with a matching
Direct receipt and verified server identity. PickerMux sends a bounded,
nonstreaming summary request to the pinned model on loopback. The validated
transcript is quoted as data with tool names and result text. The request
omits tool schemas, credentials, replay IDs, and message annotations. The
summary uses the lowest advertised thinking setting from the certified
profile. When thinking can be disabled, the initial output ceiling is
4,096 tokens, subject to the existing context-based cap. A validated
terminal response with `done_reason: "length"` permits one retry with a
more concise instruction and a higher ceiling of 8,192 tokens, subject
to the same context cap. PickerMux rechecks the exact Direct receipt and
Ollama version and keeps the original transcript and total upstream
deadline. Routes with mandatory thinking retain their existing ceiling.

A valid summary becomes an encrypted compaction item authenticated to the
installation and exact source route. Only that route can restore the item
for inference or a later compaction. Malformed input, a failed summary, or a
checkpoint from another route fails closed. Native Guardian projection of
local checkpoints retains its separate LM Studio requirements.
[Ollama compaction behavior and limits](CONFIGURATION.md#ollama-context-compaction).

### MLX model and tool boundary

`mlx-chat-completions` uses one explicitly allowlisted model on IPv4 loopback,
reasoning `none`, and an enforced 1,024–262,144-token context within the verified
model and tokenizer limits. The default remains 8,192 tokens. Managed HF models
must carry `mlxProfileDigest`; discovery matches the alias, context and digest.
The digest binds resolved repository revision, file hashes, runtime pins, alias,
context and output reservation. Legacy Kolibri aliases remain usable without a
managed profile, conservatively unless their reviewed tool protocol is present.

The canonical runtime is packaged under `runtime/mlx`. `mlx-prepare` stages a
public HF download, resolves a commit and verifies every file; `mlx-load` also
starts an attested detached loopback process. Private state lives separately
under `~/Library/Application Support/PickerMuxMLX`. No implicit HF token is used.
Generic models may use only built-in MLX architectures; repository Python,
`auto_map`, model-file overrides and `trust_remote_code` are rejected. The exact
pinned Kolibri custom architecture is the reviewed exception. An explicit
`--model-dir` can import that verified existing snapshot without copying weights.
Alias reuse for a different profile fails. Download retries resume the immutable
staging plan; a failed load preserves prior profiles and runtime state. Stop
uses a private instance capability and never signals a recorded PID blindly.

Tools require both a known `pickermux-mlx-tools-v1` declaration and all Direct
certification gates. The declaration binds model files and the exact parser/runtime
hashes; it cannot grant tools by itself. Efficient Fidelity adds its independent
tool-search roundtrip gate. Legacy or unknown declarations remain text-only.
The catalog uses bounded instructions for certified MLX tools to fit the actual
local context. Codex owns execution, approvals and native web-search transport.
Native credentials never enter MLX requests.

Installed-service startup discovers only configured MLX providers before building
the initial registry, validates their exact aliases/context/profile digests, and
resolves current receipts against the live runtime identities. Other provider
startup routes retain their existing behavior. A missing, stale or pending receipt
removes MLX tool/search authority from the in-memory route even if an old catalog
still advertises it. Reviewed protocol metadata remains available for separately
authorized certification probes. An unavailable or mismatched configured MLX
server stops startup safely instead of using cached capability claims.

The Responses adapter normalizes request-local function/namespace schemas and
restores public tool identities in JSON/SSE. MLX receives one function call at a
time; required/named choices must produce a validated permitted call. Full
history replay correlates every call and result; stored response IDs, media,
encrypted reasoning and compaction remain unsupported. The strict Python parser
buffers generation and rejects malformed or duplicate JSON, unknown functions,
extra calls and structural reasoning markers instead of repairing them. The
reviewed Kolibri runtime stops generation at the first complete, strictly valid
function envelope so the client can supply its result before another call.
It validates the entire received buffer; a suffix or second call in the same
chunk remains an error. The rendered prompt plus output reservation must fit
the configured context. The Python server separately bounds request bodies to
8 MiB. Changing context creates a new profile and invalidates prior certification;
it never mutates an existing alias. The ordinary Direct long-context gate is a
bounded compatibility probe; acceptance near a larger configured limit requires
separate measured inference against that exact profile.

Validated usage drives token totals. Optional `pickermux_metrics` carries only a
bounded final generation duration derived from MLX's output generation rate;
it is stripped from Responses output. The bridge publishes `token-performance-v1`
after clean finalization. The companion labels **Output speed** only when a
finite provider-specific measurement matches that provider's latest output
count. It computes output tokens/s excluding prefill/network time; missing,
stale, generic, or cross-provider timing produces no presentation row. Timing
is volatile; the private usage ledger format remains unchanged.
The companion filters exactly provider ID `kolibri` from visible usage and
performance rows while leaving these backend fields intact. Errors/logs contain
no prompts, output, paths or control capabilities.

## Catalog construction

PickerMux builds the catalog in the following order:

1. Read the bundled catalog from the installed Codex client as a schema donor.
2. Read the authenticated account snapshot from `models_cache.json`.
3. Require the account snapshot to match the installed Codex client version for
   `install` and `refresh`.
4. Discover external provider models under the configured policy.
5. Build conservative catalog records from the donor schema and measured
   provider metadata.
6. Apply valid model-specific base and additive certification receipts.
7. Validate the default selection and every expected catalog slug through the
   Codex client.
8. Atomically publish the catalog and compatibility manifest.

The account snapshot is the source of truth for native model visibility. The
bundled catalog is not used to invent account access. The preview-only `build`
command can use the bundle as a diagnostic fallback, but persistent installation
cannot. Once the snapshot is structurally valid and matches the exact installed
Codex client version, elapsed time alone does not make it stale. Its
`fetched_at` value and derived age are diagnostic metadata; missing, malformed,
unsafe, future-dated, or version-mismatched snapshots still fail closed.
Persistent catalog construction completes that account-cache check before
external discovery or provider credential resolution. Cache failure leaves the
published catalog unchanged and names the confirmed full-refresh recovery.

External slugs must begin with their provider namespace, such as
`lmstudio/qwen/qwen3.8-27b`. An unknown, differently cased, or prefix-only slug
fails before an upstream request is opened.

LM Studio and Ollama catalog entries set `supports_reasoning_effort_updates` to false,
independently of tool certification. Codex uses the selected reasoning effort
on the request and filters `configuration_update` items from the outgoing
copy of saved history. The adapters receive the selected effort without a
native reasoning control in the message history. See the [Codex request builder](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/core/src/client.rs#L1143-L1147)
and [effort selection](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/core/src/session/reasoning_effort.rs#L89-L105).

## Routing boundary

The bridge binds to IPv4 loopback only. Its URL contains a high-entropy random
capability segment stored in private runtime files. Host, Origin, method, path,
query, and protocol-upgrade checks fail closed.

### Native route

For an exact native slug, PickerMux forwards only the explicitly approved
authentication, routing, tracing, content, and compression headers needed by
the native Codex request. Request bodies and server-sent events remain byte
preserving on this route.

### External route

For an exact namespaced external slug, PickerMux discards the caller's header
set and constructs a new provider request. ChatGPT bearer tokens, cookies,
account identifiers, attestation values, and Codex metadata are not eligible for
the external header set. The external JSON body also excludes Codex
`client_metadata` and internal content annotations. Ordinary provider API
`metadata` remains part of the caller's request contract. Native request bodies
remain byte preserving.

Provider credentials are resolved only for the selected route. Persistent
providers can use a provider-scoped macOS Keychain item. Successful lookups are
coalesced and held in memory for no more than 30 seconds; values are not written
to logs, status output, configuration, or certification records.

### Standalone web search

The capability-scoped `POST /v1/alpha/search` endpoint implements Codex's
client-executed `web.run` contract. It resolves the exact selected model before
opening an upstream connection. A native selection preserves the accepted
request bytes and response body. An external selection requires its tool grant,
current Direct receipt, any claimed Efficient Fidelity receipt, and the same
persistent pending-state gate used by inference.

After external-model authorization, the configured `bridge.webSearchModel`, or
`bridge.defaultModel` when omitted, must resolve to a native registry entry.
Only the search request's `model` is replaced with that explicit native
selection. Its session ID, supplied input, commands, reasoning, settings,
filters, and budgets remain intact. The independent `/responses` route still
uses the selected external model. The search parameter does not establish
which internal models the native backend uses or how it bills requests.

Search always targets the fixed native `/alpha/search` destination. Incoming
native credentials pass through the native header policy, never through an
external provider connection or credential resolver. No authentication file is
read. Codex chooses and executes search calls; PickerMux does not create a
research agent, generate queries, or make another LM Studio inference call.

The request boundary accepts only the reviewed public request shape and uses
the existing body, decompression, header, and timeout bounds. External-model
search responses are buffered within the response limit and must have the
reviewed `output`/optional `results`/optional `encrypted_output` envelope;
upstream errors are replaced by fixed redacted errors. Structured result
variants remain opaque to match the client contract. Codex returns only
`output` to the selected model; the separate result array serves the UI. The
bridge does not cache, summarize, truncate, or duplicate search output.

One public `web.run` description is compacted only when namespace, name, text
length, and SHA-256 match the reviewed fixture. The replacement preserves all
search obligations, citation rules, source limits, and exceptions while
reducing 7,507 UTF-8 bytes to 3,733. It identifies Codex's `web.run` while
directing the model to call its advertised function alias, explains that
operations such as `open` and `find` are parameters, and includes a direct-URL
opening example. Unknown or edited text remains unchanged; tool parameters
and loading policy are never inferred from this match.

The protocol is experimental. Native search/open smoke checks, full model
certification, and external-model search with a correct sourced answer have
passed. See the [acceptance record and procedure](WEB_SEARCH_ACCEPTANCE.md). Public client
source and offline fixtures prove
the implemented request/response contract, not backend availability or the
meaning of internal search-model selection. See the
[official guidance](https://learn.chatgpt.com/docs/web-search?surface=app#app-search-with-a-custom-model-provider)
and [public Codex search client](https://github.com/openai/codex/blob/36f0dbe796d9bb1a18a0fc0640ed08b3e1d54564/codex-rs/codex-api/src/endpoint/search.rs).

### GPT-Live WebRTC bootstrap

The capability-scoped `POST /v1/live` route adapts the reviewed Codex
Frameless Bidi WebRTC call bootstrap. Codex selects the realtime model
independently of the task model; its V3 default is `gpt-live-1-codex`.
The session uses client delegation, so spoken task handoffs reenter the same
Codex session and retain its selected native or external Responses route.
Voice does not add local audio support or grant tools to an external model.

The client chooses its HTTP shape from the provider base URL. PickerMux's
loopback URL produces multipart input with the fixed
`codex-realtime-call-boundary`, one SDP part, and one JSON session part.
The native ChatGPT route instead expects JSON `{sdp, session}` at the fixed
`/realtime/calls?intent=quicksilver&architecture=avas` destination. The adapter
validates the exact reviewed shape before converting that framing. Unknown
fields, malformed model identifiers, unsupported multipart shapes, or unsafe
input fail closed.

Only the native voice header policy forwards the additional `openai-alpha`
and `x-session-id` headers. Incoming native authentication, account, and
attestation headers remain confined to the native destination; no external
provider credential is resolved. The normal compatibility gate and bounded
body/transport checks apply before a successful reply is returned.

Successful bootstrap replies contain validated UTF-8 SDP and a validated call
ID extracted from `Location`. PickerMux synthesizes a relative
`/v1/live/{call_id}` Location rather than exposing upstream topology. Codex
uses the ID to join its direct native WebRTC sideband, normally
`wss://api.openai.com/v1/live/{call_id}`. WebRTC media and sideband traffic
remain client-managed; bridge WebSocket upgrades are still rejected.

Voice audio and conversation context go to OpenAI even for local task models.
The bootstrap never changes `/responses` routing, external header isolation,
or certification authority. Source and offline tests establish this boundary;
voice and local delegation require manual target-Mac validation. See the
[manual acceptance procedure](TECHNICAL_GUIDE.md#gpt-live-voice-and-local-tasks),
[official Live delegation guide](https://developers.openai.com/api/docs/guides/live-delegation),
and the pinned public Codex
[call client](https://github.com/openai/codex/blob/d61c7a824f951abfb2133ed8aebefaed651156d4/codex-rs/codex-api/src/endpoint/realtime_call.rs),
[sideband URL builder](https://github.com/openai/codex/blob/d61c7a824f951abfb2133ed8aebefaed651156d4/codex-rs/codex-api/src/endpoint/realtime_websocket/methods.rs#L831),
and [task handoff](https://github.com/openai/codex/blob/d61c7a824f951abfb2133ed8aebefaed651156d4/codex-rs/core/src/session/turn_input.rs#L640).

## LM Studio context compaction

Codex's remote compaction V2 uses the normal Responses endpoint with one bare
`compaction_trigger` at the end of full replay. It expects exactly one completed
`compaction` output item, not an ordinary assistant answer. The shared OpenAI
provider classification selects that protocol for external models too. See the
[reviewed request builder](https://github.com/openai/codex/blob/36f0dbe796d9bb1a18a0fc0640ed08b3e1d54564/codex-rs/core/src/compact_remote_v2_attempt.rs#L79)
and [response collector](https://github.com/openai/codex/blob/36f0dbe796d9bb1a18a0fc0640ed08b3e1d54564/codex-rs/core/src/compact_remote_v2.rs#L425).

`lmstudio-compaction.mjs` validates this control and prepares one nonstreaming
summary request after normal external request sanitization and tool-history
validation. On this V2 path only, `externalBody` validates then omits the raw
top-level `instructions` before merging messages. Codex stores those current
base instructions outside compacted history and resends them for every ordinary
request; see [session state](https://github.com/openai/codex/blob/36f0dbe796d9bb1a18a0fc0640ed08b3e1d54564/codex-rs/core/src/session/mod.rs#L1401)
and [request construction](https://github.com/openai/codex/blob/36f0dbe796d9bb1a18a0fc0640ed08b3e1d54564/codex-rs/core/src/client.rs#L837).
The adapter preserves all historical system/developer/user input, even if its
text equals the omitted field. A role-wide filter or text subtraction would
lose that provenance boundary. Ordinary and legacy-compact requests retain
their instructions. The summary includes supported text history as JSON data
under a fixed summary instruction, preserving public function identities,
results, and URLs. The complete quoted JSON remains the first user content
part; a second part repeats only the fixed summary instruction after the long
transcript. That instruction explicitly asks the model to retain the active
user request and exact response-format constraints for the next assistant.
It asks for a continuation summary without fulfilling the transcript's last
user request, including requests phrased as commands rather than questions.
This keeps the operation's purpose recent without promoting transcript or
provider text into instructions. It remains model guidance rather than a
guarantee that every summary retains all task details.
Tool definitions are omitted; the summary has no tool authority. Its output
budget includes reasoning and visible summary text. A route declaring only
known positive reasoning efforts has a 32,768-token ceiling; other routes keep
the 2,048-token ceiling. The existing loaded-context fraction and minimum bound
still apply, and an advertised `none` reasoning option is used only for this
summary operation. Unknown reasoning profiles never receive an invented
setting or the larger ceiling. Existing transport deadlines, credential
isolation, and response bounds remain active; no retries are added.
The larger allowance can increase latency and is not proof that a particular
model can produce a valid summary within the loaded context or deadline.

The response is buffered and validated before any successful caller output.
Only a complete, nonempty text summary can produce one compaction item and a
completed response. Provider usage is projected from actual numeric counts.
Calls, refusals, incomplete output, invalid UTF-8, and oversized responses fail
without installing compacted history. Ordinary inference adds no summary call.
Tool certification does not exercise this summary-and-continuation operation;
it requires separate acceptance. The summary-budget adjustment leaves existing
matching tool certifications valid and does not change the compaction envelope.

`compaction-envelope.mjs` encrypts the summary with AES-256-GCM and a
purpose-separated HKDF key derived from the private installation capability.
Version, installation key, exact provider/model/context, and catalog model hash
bind the state. A fresh nonce and authenticated padding maintain the reviewed
Codex opaque-item size estimate conservatively. No plaintext summary database or
credential-derived key is created. On replay, authenticated state becomes an
assistant message at the same position. Native or unknown compaction state and
noncanonical aliases are rejected before LM Studio or credential lookup.

For ordinary `/responses` inference ending in a restored compaction item, the
adapter appends one fixed user-role instruction to resume the current task.
LM Studio's prompt builder interprets a final assistant message as prefill
(`continue_final_message=true`, `add_generation_prompt=false`), irrespective of
message status. The resume boundary prevents continuation of the summary text.
It does not promote model text, add tool authority, or trigger another inference.
Later conversation input and a new compaction do not receive this instruction.

Ordinary native and other provider routes refuse the entire PickerMux envelope
family, including retyped input items, so model switching cannot forward private
bridge state into another trust domain. The specific native Guardian-review
exception is described below. All other native request bytes stay unchanged.
Restart, ordinary refresh, and normal upgrades retain the key; full refresh and
reinstallation replace it. These limits and the lossy nature of model summaries
are documented in [configuration](CONFIGURATION.md#lm-studio-context-compaction).
The legacy compact endpoint and non-LM provider protocols retain their existing
behavior. The summary prompt distinguishes completed tool work from pending
actions, and the resume instruction asks for repeat lookups only when needed.
Neither instruction grants tool authority or enforces a model decision. Search
and final-answer acceptance passed on 0.7.5. The user reported about eight
minutes for the first question and a faster follow-up; this is an individual
observation rather than a controlled performance benchmark.

## Native Guardian review of compacted local history

Version 0.40.0 handles Codex's separate automatic reviewer without weakening
ordinary model-switch rejection. The reviewed Codex contract uses matching
`x-openai-subagent: guardian` markers in the transport header and
`client_metadata`. The optional `x-codex-guardian` header must be exactly
`reviewer`; unknown modes, including classifier requests, are not inferred.
See the pinned [client transport](https://github.com/openai/codex/blob/4d3ed3f3b47d39f8fe0b60df74a20f528b6fc618/codex-rs/core/src/client.rs)
and [Guardian request tests](https://github.com/openai/codex/blob/4d3ed3f3b47d39f8fe0b60df74a20f528b6fc618/codex-rs/core/tests/suite/guardian_review.rs).
The [parent-checkpoint policy](https://github.com/openai/codex/blob/4d3ed3f3b47d39f8fe0b60df74a20f528b6fc618/codex-rs/core/src/guardian/review_session_context.rs)
explains why a native reviewer can receive the local task's encrypted state.

Only a native `/v1/responses` request with those markers and one bridge
checkpoint enters `native-review.mjs`. Authentication tries at most 256 current
external descriptors. It must find exactly one tool-enabled LM Studio or
Ollama route using the original route's complete compaction binding. Ollama
requires the exact pinned local model and current Direct receipt fingerprint.
The source must pass its persistent certification gate and remain current
during admission. Missing, stale, tampered, ambiguous and mixed checkpoints
fail before upstream I/O. No external credential resolver is used.

The authenticated summary becomes an explicitly untrusted assistant message
at the checkpoint's position. The native model, review policy, action, other
input and client metadata remain semantically unchanged. There is no LM Studio
resume instruction and no bridge-generated approval. The JSON request is bounded
and its length and compression headers are corrected. The native response is
relayed unchanged on success, including a deny result or streaming output.
Projected replies are buffered within the existing 32 MiB response limit until
validation completes. HTTP failures, JSON error envelopes and failed/incomplete
SSE terminals use fixed `REVIEW_SERVICE_ERROR` messages. Unknown content types,
malformed replies and missing successful terminals are rejected. Successful
JSON and SSE bytes stay intact, including the native completion form that
provides response ID and usage without repeating output/status. This prevents
native error bodies or account headers from reaching the external parent's
tool error; the internal review receives its output after full validation. No review
payload or summary is logged, cached or persisted by this feature.

Classified projected-review response errors also carry a fixed diagnostic marker in the public
message, so the category survives clients that omit the JSON error code.
The finite `REVIEW_*` vocabulary distinguishes HTTP rejection, content type or
encoding, size bounds, UTF-8/JSON validity, SSE framing/order, completion shape,
reported native errors and stream transport failures. Markers describe the
failed check; they never contain received header values, event names, response
identifiers, payload text or exception messages. Unknown diagnostic values
cannot supply public text. No additional review data is logged or persisted.
This classification leaves the accepted protocol, buffering, response bounds,
routing, credentials and Codex approval policy unchanged. It does not diagnose
an earlier generic HTTP 502 retroactively or establish a live compatibility fix.
For a stream read failure or abort, the existing complete validator may inspect
the already bounded buffer once to select an `_AFTER_COMPLETION` marker. This
records that the received bytes passed validation before the transport failure;
the response remains rejected. The original public error-code class is retained.
General request, connection and timeout failures retain their existing separate
public codes and messages.

The buffered SSE validator also accepts exactly `codex.response.metadata`,
`codex.rate_limits` and `responsesapi.websocket_timing` as opaque native transport
metadata before or after the completed response. The
[official client parser](https://github.com/openai/codex/blob/33d306d457a4632b22bebf214e0c25d91f90f6e8/codex-rs/codex-api/src/sse/responses.rs)
and [native transport fixtures](https://github.com/openai/codex/blob/33d306d457a4632b22bebf214e0c25d91f90f6e8/codex-rs/core/tests/suite/client_websockets.rs)
establish these side events. They carry no approval authority and cannot replace
one successful completion, hide an error or permit an unknown event family.
Duplicate terminal events and data after the optional final DONE sentinel remain
invalid. Earlier 0.40.0/0.40.1 validation rejected these native event names and
could turn an otherwise successful review into a fixed HTTP 502.

Native Guardian traffic without a bridge checkpoint retains its original bytes.
Normal native model switching and all other provider routes retain the original
envelope-family rejection. Existing envelopes, model hashes and matching
certification fingerprints remain valid across the backend upgrade.

Automatic review sends context to OpenAI even for a local task model. It
requires native account access and Codex's enabled review policy. This adapter
does not enable that policy, grant execution rights or guarantee approval.

## LM Studio adaptation

Codex and local models do not always expose identical Responses API behavior.
The LM Studio adapter therefore performs bounded, explicit normalization:

- rewrites the public namespaced slug to the upstream LM Studio model ID;
- gives uncertified text-only models a compact assistant prompt instead of the
  donor Codex coding-agent prompt;
- builds that text-only model-message profile from an allowlist, so optional
  agent fields added to a future donor cannot silently re-enable bootstrap
  context;
- maps supported reasoning levels and omits only known synthetic defaults;
- removes unsupported cache fields and exactly the native encrypted-state
  `include` selectors `reasoning.encrypted_content` and
  `output.encrypted_content`. The latter is requested by Codex's
  [output-token replay](https://github.com/openai/codex/blob/aa854dabf54e1dd6c2bda80653944b4f2c0672d7/codex-rs/core/src/client.rs),
  which LM Studio's include enum does not support. Other selectors remain
  intact, including logprobs and unknown future values, so unsupported schemas
  still fail at the provider boundary. Native and generic Responses routes
  retain their include values;
- for an uncertified LM Studio route, removes allowlisted generated
  cross-thread-memory, skill-catalog, permission, app/plugin/environment usage,
  collaboration/multi-agent, deferred-tool, and plugin-recommendation bootstrap
  before the first conversation item. Each removal requires its private Codex
  annotation, expected incoming role, exact message/content shape, and any
  per-kind placement or complete-envelope constraint. Memory and multi-agent
  kinds use their private semantic provenance instead of release-specific
  wording hashes. Generic developer/app/thread context is always retained, but
  does not stop later independently verified generated fragments from being
  removed. Unknown kinds, wrong roles, malformed envelopes, and mixed
  annotations retain the item and stop further compaction. Unknown structural
  fields are rejected before forwarding instead of being guessed or silently
  discarded;
- preserves user messages, images and audio, current environment facts,
  AGENTS/project and managed instructions, selected skill instructions, and
  conversation history. The latency-first text-only route deliberately omits
  Codex cross-thread memory and agent-mode policy; certified LM Studio routes
  retain the full context;
- combines system and developer messages into one leading system block while
  preserving chronological content;
- removes unsupported optional built-in tools;
- removes every optional function schema for an uncertified model and rejects
  forced choices or tool-call history on that text-only route;
- rejects a required tool choice when normalization would make it impossible;
- maps arbitrary Codex tool namespaces to collision-resistant function names;
- restores public namespace names in JSON and streaming responses;
- normalizes empty function parameter schemas.

Since v0.6.1, when a request contains both top-level
`instructions` and system/developer input, the LM Studio adapter places the
instructions first in the single leading system message, followed by the
merged system/developer content in its existing order. It removes the separate
`instructions` field only after incorporating that content. Instructions-only
requests keep their existing shape. This prevents LM Studio from creating a
second system message that strict prompt templates reject with
`System message must be at the beginning.` The normalization applies only to
LM Studio routes; other provider contracts and native request bytes remain
unchanged.

For an Efficient Fidelity-authorized LM Studio route, the adapter also
projects a canonical client-executed `tool_search` into one bounded temporary
function, withholds only functions explicitly marked for deferred loading, and
maps the completed search call back to Codex's public response item. On the
next full replay, it validates the matching `tool_search_output` and exposes
only its selected deferred public functions to LM Studio. Functions that were
not marked for deferred loading remain advertised on both requests. The
ordinary namespace mapper continues to handle the selected function call and
result.

Codex remote compaction has no `tool_choice` field and may trim the schemas
from older search outputs while retaining their later function-call history.
On the exact `/responses/compact` path, PickerMux therefore treats the missing
choice as Codex's canonical automatic mode and deterministically maps an
otherwise unknown historical namespace name without adding a tool definition.
This keeps the transcript compactable but cannot make the historical tool
callable or grant a new capability. The compact response has zero call
authority: any new invocation emitted by the provider is rejected.

Certified external catalog entries append fixed sandbox-recovery guidance to
both the canonical instruction template and legacy base instructions. Existing
donor policies and template variables remain intact; reviewed MLX tool profiles
retain their compact prompt before the same suffix. Native and text-only
entries receive no suffix. Unknown non-text certified instruction fields stop
catalog construction rather than discarding donor policy.

The hint treats CoreSimulator connection failures as a possible sandbox symptom
and directs a model to request the same narrowly scoped command through Codex's
approval mechanism only when the supplied tool schema and current policy allow
it. Denied or unavailable escalation remains binding; a retry with possible side
effects must first be safe. PickerMux does not execute the retry or grant rights.
Certification fingerprints and compacted-history identity are unchanged:
refreshed instructions do not change the routed model contract.

Successful tool certification restores the full donor coding-agent prompt and
preserves its annotated context because those models can use the corresponding
Codex tool surface. Certification traffic itself receives the same treatment.

Request decompression supports gzip, deflate, Brotli, and Zstandard. Both
Responses endpoints enforce the wire budget first and a separate decoded
budget before parsing JSON or resolving the model. The decoded budget applies
to each decompression step and to uncompressed bodies. Native passthrough
still forwards the original bytes. Rebuilt provider requests and decoded
web search and voice requests use the `requestBodyBytes` budget.

Response header size, header wait, stream idle time, and total upstream
duration are all bounded. The 0.7.2 candidate defers transformed
external response headers until it has validated output to send, preserving a
structured error response when validation or a timeout fails first. Native
response handling remains byte preserving. Once transformed external SSE
output has begun, upstream or validation failures use a minimal
`response.failed` event while the client remains connected. It contains only
failed status, the fixed code, and its fixed message, followed by normal HTTP
end-of-response. PickerMux stops the upstream request and never fabricates
completion or tool results. Native late-failure handling remains unchanged.
This changes error reporting, not processing speed, timeout limits, or the
number of model requests. The failure envelope follows the reviewed
[public Codex SSE handler](https://github.com/openai/codex/blob/6f39a47bb3b04de4c804187bfbf55edc56939aab/codex-rs/codex-api/src/sse/responses.rs#L417-L471);
display in the installed client remains a live acceptance check. PickerMux adds
no retries, and the managed provider keeps `stream_max_retries = 0`.

For each compacted text-only request, the service keeps only an in-memory
telemetry snapshot and saturating aggregate counters. The schema consists of
fixed status enums, booleans, and byte/part counts; it cannot contain prompt
text, raw annotation kinds, model or provider names, IDs, hashes, URLs, or
paths. The capability-scoped health endpoint lets `doctor` report how much
context was omitted or retained without parsing request logs.

## Provider token usage

`token-usage.mjs` observes already admitted external inference in the upstream
relay. A request-local observer parses bounded UTF-8 JSON or SSE separately
from response forwarding, retains only validated numeric usage, and records
one outcome when the relay finishes. The observer is absent from native,
standalone-search, and recognized certification paths. LM Studio's summary
request is counted from its original provider response, once, before its
compaction envelope is generated. Ollama’s terminal `prompt_eval_count` and
`eval_count` become standard Responses usage. When present, validated Ollama
`eval_duration` in nanoseconds supplies the transient generation measurement
for `token-performance-v1`, using that protocol’s millisecond precision. For
LM Studio, the bridge measures the upstream exchange from start to clean EOF
with a monotonic clock. This duration includes prompt processing and transport.
The bounded status record associates either measurement with the usage from
that same request. Generic Responses providers retain their existing
byte-preserving passthrough contract.

A separate in-memory tracker projects the latest active Ollama request,
its phase and elapsed time. The live estimate uses one token per four UTF-8
bytes of streamed answer and thinking text and averages the rate across
observed stream samples. The companion polls the dedicated capability-scoped
endpoint while the menu or the separate thinking window is open. The
installed CLI checks the runtime identity before returning a progress payload.
A short, renewed display
lease allows a bounded tail of Ollama’s thinking text to reach the local
companion. Closing the thinking window revokes the lease, and expiry clears
it if the companion stops polling. The tracker is independent of the exact
terminal counts and generation timing, which continue through the existing
numeric health and usage projections.
[Ollama streaming and thinking fields](https://docs.ollama.com/capabilities/thinking#stream-the-reasoning-trace).

Only non-negative safe integer input/output counts are accepted. Total is
their checked sum; a supplied provider total must agree. Cached input and
reasoning output are subsets and are not added again. Streaming counts are
held until clean EOF so a subsequent malformed frame, duplicate terminal, or
relay failure cannot publish a successful observation. Missing, malformed,
interrupted, compressed, or unsupported observations produce unavailable
counts and never change forwarding behavior. Observer/sink failures have no
routing authority, and no new decompression, retry, provider-history, or
inference call is introduced.
JSON observation is capped at 32 MiB; each observed SSE frame is capped at
1 MiB so a large passthrough frame cannot monopolize the event loop while
collecting optional counters. Exceeding either observation bound leaves
forwarding under its existing contract and marks usage unavailable.

The bridge keeps per-provider request counts, unavailable-request counts, the
most recently finalized observation, and cumulative reported counts. Private
local usage storage retains this validated aggregate state across bridge
restarts, refreshes, and backend upgrades. The bounded snapshot contains
canonical configured provider IDs and
numeric/fixed availability fields; raw provider metadata, model IDs, endpoints,
capability values, and request/response content or identifiers are excluded.
Unknown-count requests leave known totals unchanged and are disclosed as a
partial sum. Safe-integer overflow makes cumulative totals unavailable. The
snapshot is capped at 128 providers; exceeding that capacity marks the whole
snapshot unavailable rather than silently omitting a provider. The
capability-scoped health endpoint publishes `tokenUsage` schema 2, with a
canonical UTC reset time or `null` and empty
providers before any recorded usage. The explicit Config reset clears
accumulated counts while retaining the most recently finalized observation.
This storage records no per-request history and grants no routing authority.

The usage store is `~/Library/Application Support/PickerMux/usage/token-usage.json`,
outside the replaceable bridge runtime. Its directory/file modes are `0700`/
`0600`; private generation metadata binds storage updates. Writes are queued
and atomic, and graceful shutdown flushes the queue. A forced termination may
lose uncommitted observations. Unsafe, invalid, corrupt or concurrently changed
state remains preserved and makes telemetry unavailable without changing
inference. Ordinary uninstall and CLI removal retain the store; complete purge
removes only verified owned usage state.

## Efficient Fidelity

Efficient Fidelity reduces the tool-definition portion of LM Studio prompt
prefill without reducing the Codex harness. It does not replace Codex with a
PickerMux agent, broker, planner, or tool executor. Codex remains responsible
for its complete instruction stack and conversation, deferred-tool search,
sandbox and approval policy, tool execution, and result delivery.

The synthetic search function prepends a fixed tool-discovery explanation to
the caller's validated description, which remains intact. It tells the model
to find and load a missing tool and call the advertised function name. The
function alias is still derived from the original validated definition; this
guidance changes neither selected schemas nor execution authority. The input
description and final outbound request keep their existing size bounds.

```mermaid
sequenceDiagram
    participant C as Codex
    participant P as PickerMux
    participant L as LM Studio
    C->>P: full harness + client tool_search + deferred functions
    P->>L: full harness + one bounded search function
    L-->>P: search function call
    P-->>C: tool_search_call
    Note over C: Codex searches its local deferred inventory
    C->>P: full replay + tool_search_output with selected functions
    P->>L: full replay + selected function schemas
    L-->>P: selected function call
    P-->>C: public namespaced function call
    Note over C: Codex applies approval, sandbox, and execution policy
```

The managed publisher makes the efficient projection eligible only when all of
these conditions hold:

- the immutable route is an exact LM Studio model route;
- its base Direct receipt is valid for the current model configuration and
  Codex client;
- the same receipt carries the additive `toolSearch` gate;
- the current catalog entry belongs to the v0.6 bridge contract and advertises
  client tool search;
- the request contains the canonical client-executed search definition and an
  automatic tool choice.

Unknown search variants, server-executed search, custom loaded-tool types,
duplicate or mismatched call IDs, invalid search arguments, excessive selected
tools or schema size, secondary `additional_tools` inventories, and incomplete
or unterminated streams fail closed. They are never treated as ordinary
provider functions. Repeated searches may return the same canonically
equivalent tool definition; PickerMux counts the original input against its
limits, deduplicates the exposed schema, and rejects identity-preserving schema
drift. The v0.6 flow requires the complete public request replay and rejects
`previous_response_id`; it does not maintain private continuation state or
infer missing history.
Streaming function completion items are held until a matching
`response.completed` terminal commits the response. A failed, incomplete,
mismatched, or missing terminal cannot trigger Codex's local tool-search
dispatcher before the stream is rejected.

If the additive gate is absent or stale, a base-certified model uses the
existing Direct fidelity path with its full Codex harness and tool definitions.
If the base receipt is also invalid, the existing text-only boundary applies.
Native routing never enters this adapter and remains byte preserving.

## Discovery and synchronization

The default LM Studio provider uses `loaded` discovery. It prefers
`/api/v1/models`, which reports loaded instances and active context sizes. A
fallback to `/v1/models` is accepted only when model type and context metadata
are explicit.

The persistent service observes Codex Desktop through LaunchServices:

- while Codex is running, endpoint discovery is paused and only local process
  state is checked;
- after Codex fully quits, synchronization begins promptly;
- while Codex remains closed, provider discovery is rate limited;
- a deliberate LM Studio connection refusal is treated as an empty loaded set;
- malformed data, timeouts, HTTP failures, and other transient errors retain the
  last known good state.

Catalog and route-registry publication is staged. The running compatibility
gate is checked before selection reconciliation, catalog publication, and
route-registry replacement. If compatibility changes or any publication step
fails, PickerMux rolls back the affected selection/catalog state and does not
expose the new registry.

## Tool certification

New external models are published with `tool_mode = null` and shell access
disabled. Base certification runs seven serial Responses requests covering
eight required gates:

- `text`;
- `stream`;
- `function`;
- `parameterless`;
- `namespaceJson`;
- `namespaceStream`;
- `toolResult`;
- `longContext`.

Ollama's parameterless probes supply a closed empty-object schema and verify
that the adapter returns zero arguments. At each additional reasoning effort,
PickerMux replays the terminal streamed call with its validated visible
assistant text and matching tool result. Each continuation must return the
exact fresh marker from its tool result without requesting another call.
The new wire format changes the Ollama fingerprint domain and requires a
fresh certification. The receipt store retains its existing schema.

LM Studio's tool-result gate replays the complete validated conversation,
including reasoning and the matching function result, as Codex does. The
continuation rule is supplied before the function request; only a fresh random
marker carried in the result can satisfy the exact, invocation-free answer
check. Mandatory reasoning discovered without an `off` or `none` option gives
every base probe a fixed 2,048-token output budget. Other provider probes and
their existing output limits are unchanged; no probe is retried automatically.
The LM Studio long-context probe uses numbered records explicitly marked as
inert data instead of repeating a single token. Its exact final marker and
minimum provider-reported input-token usage remain authoritative.

This LM Studio probe revision changes its fingerprint domain, so prior LM Studio
receipts become stale and require a new pass. The version-1 store schema and
pending recovery records remain readable. Generic Responses and MLX
fingerprints retain their existing domains.

Version 0.7.1 introduced bounded Node HTTP transport for these local bridge
requests instead of global `fetch`. Its probe deadline remains authoritative
without Undici's separate default header/body timers shortening it. Failure
diagnostics expose a fixed probe label and redacted transport code; raw URLs,
request bodies, and nested transport messages are not returned. The transport
change does not alter reasoning defaults, probes, required gates, or receipt
authority. The full eight-gate base matrix and additive tool-search probe have since
passed live on the tested LM Link model. This does not establish that a larger
Codex task will finish prompt processing within its stream idle limit.

Before base probing, PickerMux first refreshes the service and requires its
health response to prove support for the pending-request gate. It then persists
a pending-deactivation barrier for the target model. The running service checks
that private store before credential resolution or upstream I/O on every new
external request, so new ordinary admissions are blocked even if the process
still holds an older tool-enabled registry. An already admitted request may
finish, so certification is not a concurrent-turn operation. Private
certification traffic is blocked too until a second transactional refresh has
published and verified a conservative text-only catalog. Only then does one
atomic store commit remove the previous receipt and authorize the
instance-bound probe
transport while retaining the barrier for ordinary traffic. The marker is
removed by the external header allowlist.

The request-time gate also requires the target model ID to retain a Direct
receipt whenever the immutable route claims Direct authority, plus the
additive `toolSearch` gate whenever it claims Efficient Fidelity. A missing
store therefore blocks stale in-memory tool routes while leaving genuinely
text-only routes usable. Exact subject/fingerprint evaluation remains at the
managed catalog-publication boundary, where the complete discovery and Codex
client metadata are available.

The barrier remains persisted until the exact model subjects have been
revalidated, their new receipts have been written, and the certified catalog is
ready to be published. An interruption before conservative publication leaves
the target quarantined for a later `certify` retry; a failure after publication
recovers through the conservative catalog rather than reviving stale authority.
A successful base receipt grants Direct fidelity and is bound to the provider
kind and ID, base URL, public and upstream model IDs, active context size,
reasoning metadata, capability metadata, and Codex client version. The subject
is rebuilt from the route discovered by the conservative refresh, not from the
pre-refresh snapshot, and is revalidated before and after probes, before each
receipt, and before final publication. Pending state also blocks loaded-model
synchronization from replacing that route during the probe matrix.

On retry, an already-pending route follows the same gated refresh before its
probe authorization is reset and reissued. If a pending loaded model has
disappeared, recovery clears only that model's barrier after the refreshed
service and catalog both confirm its absence. A retained last-known-good
receipt remains dormant while the route is absent and is usable only if the
identical bound route returns; a receipt removed before interruption remains
missing.

For an LM Studio route, PickerMux records that base receipt before starting a
separate two-leg live search probe. The probe verifies a canonical
client-executed search call, a matching full-replay `tool_search_output`, and a
call to the selected function. It deliberately does not use
`previous_response_id`. A pass appends the `toolSearch` gate to the same
model-bound evidence. A search-probe failure retains the newly valid Direct
receipt as the safe fallback; it does not silently claim Efficient Fidelity or
demote a model that just passed the full base matrix.

Explicit `certify --direct-only` runs the complete base matrix and omits only
the optional Efficient Fidelity probes. It uses the same deactivation,
revalidation, receipt, publication, and recovery transaction. A successful new
base receipt replaces an existing additive grant with Direct fidelity: Codex
receives complete tool definitions rather than deferred tool search. Ordinary
certification and setup continue to attempt the optional probes.

Receipts contain only the fingerprint, timestamp, and gate outcome. They do not
contain prompts, responses, or credentials.

## Installation and rollback

The integration installer owns only marked Codex configuration fields and
explicit files under `~/.codex/model-bridge`, plus its named LaunchAgent. It
creates a verified backup before changing Codex configuration.

The 0.22.0 root-ownership fix recognizes one unowned `service_tier`
assignment inserted inside the marked root block. The assignment must be an
unambiguous, nonempty simple string at global TOML scope. Inspection virtually
excludes only that line, then requires the receipt's exact managed-block digest
under the existing model/reasoning selection normalization. It never updates
the receipt to bless unrelated edits. Selection and layout changes retain the
original line in place; deactivation, full-refresh suspension,
and ordinary or native-restoring uninstall retain its raw bytes as user-owned
configuration. Malformed, duplicate, or dotted `service_tier` assignments,
changed routing fields, and other receipt mismatches remain blocked.
Read-only status makes no configuration write. See the
[installed-release workaround](TROUBLESHOOTING.md#integration-needs-review-after-an-unrelated-codex-setting-change).

The ownership receipt also permits one narrow, write-free recovery: if only the
managed provider end marker is missing, PickerMux tests the safe line boundaries
between the provider table and the next TOML table or end of file. It virtually
reinserts the exact marker only when one unique candidate reproduces the
receipt's SHA-256 block digest and every preserved tail line is blank or a
comment. Status exposes `installed-marker-recovered`; refresh, selection changes,
and uninstall remain recoverable. Read-only inspection retains the original
bytes. When an old provider requires the standalone-search migration, refresh
materializes that same uniquely verified end marker as part of the owned
provider replacement. One narrow setup-recovery exception materializes the
exact marker when this state coincides with a failed initial account-cache
preflight: the downloaded payload
uses the lifecycle lock, revalidates configuration ownership and status, and
atomically inserts only the receipt-proven line so an older installed CLI can
uninstall. Missing begin/root markers, duplicate boundaries, provider-scoped
content changes, and every ambiguous candidate remain inconsistent.

Install and refresh stage the runtime, catalog, compatibility manifest, service
configuration, and selection update. The previous runtime package remains
available until catalog validation, bridge restart, Codex schema checks, and
the doctor all pass. A failure restores the previous files and service state.

Standalone-search migration joins this transaction. The managed provider opts
in, and an absent `features.standalone_web_search` receives a separately marked,
receipt-hashed feature setting. An existing explicit feature value and the
user's search mode remain unchanged. Compare-and-swap checks protect both TOML
and ownership state; activation requires health `webSearchContractVersion = 1`
and failure restores the prior state. Uninstall removes the additional feature
block only when PickerMux owns it, preserving pre-existing feature settings.

### Configuration mode and gateway switching

The supported layout remains the explicit provider. Its HTTP/SSE, WebSocket
exclusion, zero request/stream retries, and timeout controls are part of the
transport contract. A root-only built-in-provider mode inherits different retry
defaults and does not qualify the required transport controls. The qualification
report records that block without granting search, tools, context, or compaction
authority. Model-bound certification remains unchanged.

`previewConfigIntegration` scans only the exact configuration and private
ownership state, returns a fixed classification and proposed change enums, and
binds confirmation to a digest token. It recognizes the supported local Ollama
gateway/catalog structure conservatively; unknown gateway owners remain
foreign. No GUI request supplies a path, provider, credential, or executable.

An explicitly confirmed switch receives an in-process ownership receipt and
is revalidated before configuration commit. The original verified backup and
prior root assignments remain the uninstall baseline. Concurrent state/config
changes stop activation and enter the existing rollback boundary. Managed
layout migration canonicalizes only receipt-proven provider bytes, preserves
user-owned bytes and line endings, and maintains historical provider aliases.
Unknown or modified state is not automatically reformatted.

Version 0.24.6 adds one narrower provider-configuration transition. Earlier
setup correctly accepted and later upgrades correctly preserved an explicit
`providers: []` service configuration. That left the installed integration
native-only by design: there was no external route to publish in the Codex model
picker and no provider usage for the companion to present. A bounded status
probe now projects only `native-only` or `external`, never provider identities,
endpoints, models, or configuration bytes.

For the exact native-only state, `lmstudio-default-preview` reads the private
installed service configuration and the fixed bundled LM Studio default from
the receipt-active source. Its digest token binds the installed bytes, a target
that retains the installed schema/bridge settings and adds only that default,
and the current integration preview token. The response exposes only a fixed
change list and the token. `lmstudio-default-apply` accepts exactly
`enableBundledLmStudio: true`, rechecks the digest before mutation and again as
the setup transaction's configuration preflight, and rejects caller-selected
paths, providers, models, endpoints, or credentials. Any nonempty provider list,
running Codex, stale preview, changed state, non-receipt-active source, or
unavailable loaded LM Studio model fails closed. Existing setup locks, backup,
activation, certification, and rollback semantics remain authoritative;
unrelated user settings and historical-chat compatibility are preserved.

### Full account-cache refresh

`refresh --full` is a separate, explicitly confirmed recovery transaction. It
is not an age-triggered variant of ordinary `refresh`, and it rejects structured
`--json` execution because the confirmation and application handoff are part of
its safety contract.
`--FULL` is an alias with the same confirmation and option restrictions. A
runtime quarantined by a client update does not prevent scheduling recovery:
the admission checks prove configuration and runtime ownership rather than
requiring the outdated bridge to serve model traffic. Modified owned blocks
still fail closed.

Before Codex is asked to quit, PickerMux creates a private checkpoint with
operation metadata and the initial phase while holding the same lifecycle lock
used by the receipt-bound one-time helper. The helper waits for that bounded
lock handoff before continuing outside the Desktop process. Its cache-related
fields are limited to the expected client version and `fetched_at` timestamps;
it stores neither catalog contents nor account identity. The helper:

1. requests a normal Apple-event quit and waits for stable LaunchServices
   confirmation that Codex is stopped;
2. suspends the managed PickerMux integration without purging the installed
   configuration, certification receipts, verified backups, distribution, or
   provider credentials;
3. opens Codex by bundle identifier with a narrow macOS session environment and
   waits for a structurally valid account cache whose client version is exact;
   if a valid baseline existed, the new fetch timestamp must be later;
4. requests and verifies a second graceful quit before any integration write;
5. reactivates the preserved configuration through the normal transactional
   refresh gates, then opens Codex so the new mixed catalog is loaded.

In 0.9.0, suspension is a configuration transaction rather than an uninstall.
It removes the owned active blocks into a neutral native configuration and
retains the private ownership receipt with a `full-refresh-v1` suspension digest.
The original backup, prior assignments, and later uninstall baseline survive
reactivation. A previous Ollama or foreign gateway is therefore not reinstated
during the native account-cache fetch. An unchanged receipt-bound suspension
reports `suspended`; edited bytes or state report `suspension-conflict` and block
reactivation. Legacy checkpoint state remains subject to the existing ownership
and helper admission checks.

All application-state and lock-handoff waits are bounded. A rejected or
timed-out quit is never converted into `SIGKILL` or another forced termination.
After suspension begins, the helper preserves a private checkpoint through
receipt-bound artifact cleanup so an interrupted run can resume from its last
recorded phase while each lifecycle callback revalidates live Codex,
distribution, configuration, and service state. Concurrent lifecycle commands
cannot reuse the checkpoint, plist, or log paths during that cleanup. An
indeterminate `launchctl` result or unreadable checkpoint fails closed and
retains recovery state. A failed reactivation is never reported as a completed
full refresh.

Release setup validates the account-scoped Codex cache before staging a new
distribution, repeats the same read-only preflight under the lifecycle lock
before changing active CLI controls, and performs it once more immediately
before integration activation. A missing, malformed, or client-version-
mismatched cache therefore stops without changing active PickerMux distribution
or runtime state and cannot silently fall back to the bundled catalog. If the
sole existing integration defect is a receipt-recovered provider end marker,
the first preflight may restore that marker without activating the downloaded
CLI or runtime; the reported recovery instructions can then be completed by an
older CLI. The account-cache reader
opens only the exact `models_cache.json` inode and rejects symbolic or multiple
hard links before reading its payload, so it cannot be redirected to native
Codex authentication state.

Uninstall restores the verified prior Codex values and removes managed runtime
artifacts. It intentionally leaves backup directories and provider Keychain
items alone.

The release installer adds a separate, receipt-governed distribution layer.
Versioned CLI payloads live below
`~/Library/Application Support/PickerMux/versions`, an atomically replaced
`current` link selects the active payload, and `~/.local/bin/pickermux` is the
user-facing launcher. Setup never overwrites an entry or directory that cannot
be proven to belong to its private receipt.

Release activation reuses the same integration transaction: a fresh setup runs
install, while a healthy existing setup runs refresh using its installed
provider configuration. The distribution pointer is restored if activation
fails, and download, digest, or archive-validation failures occur before any
persistent mutation. Concurrent setup and removal are serialized by a private
installation lock.

After activation commits, setup retains the same installation lock while
certifying discovered models without a valid base receipt. Direct installation
uses the same certification step. Receipt evaluation binds the current model
configuration and Codex client; valid Direct and Efficient Fidelity receipts
are reused, while pending models still enter recovery. Missing or stale models
use the existing certification transaction and all its deactivation, probe,
subject-revalidation, and publication gates. Certification refreshes explicitly
use the activated immutable distribution, not the bootstrap's temporary source.

This step has a separate recovery boundary: certification failure must not
restore just an older CLI pointer after a new runtime has committed. The
installation remains active and the command reports incomplete certification
with a nonzero exit status and retry guidance. A base failure stops the matrix;
subsequent models may remain untested. The pending barrier and conservative
recovery remain authoritative. No install path synthesizes a passing receipt.
Progress observers receive only fixed phases/probe kinds and ordinal counts;
stderr reports the current check and elapsed-time heartbeats without provider
responses, paths, model IDs, or credentials. Observer errors do not affect
certification authority. Timers are cleaned up on completion and failure, and
JSON stdout is kept separate from progress output.

Integration uninstall and distribution removal are intentionally distinct.
`uninstall` restores Codex and removes the bridge runtime; the explicit
`--remove-cli` option additionally removes only receipt-owned launcher and
version directories. Owned CLI paths are first moved into a private quarantine;
only then is the integration removed. A partial quarantine-cleanup failure
in this distribution layer cannot recreate or fragment the active installation
and does not block a later setup. After integration removal, the staged receipt,
launcher, pointer, versions, SHA-256 digests, and device/inode identities are
revalidated. Cleanup unlinks only that exact inventory and removes empty
directories without recursive deletion. Neither mode purges backups or
Keychain credentials.

Before any uninstall mutation, `runtime-app` is inventoried and compared
byte-for-byte with the invoking source distribution. Symlinks, special files,
modified or additional entries, and residual `runtime-app.previous-*` packages
fail closed. The accepted tree is renamed, revalidated by content digest and
filesystem identity, and removed one exact file and empty directory at a time;
runtime cleanup never uses recursive deletion.

The explicit `uninstall --purge` mode implies receipt-validated CLI removal and
also removes only validated PickerMux backup files and provider Keychain items
listed in the private, secret-free credential registry. Backup and registry
state is inventoried, quarantined, and revalidated before exact cleanup. It
rejects foreign or modified LaunchAgents, unexpected backup contents, unsafe
paths, and invalid ownership state. Native Codex credentials and unrecognized
files are always outside its scope; `~/.codex/auth.json` is never read,
modified, or removed.

The opt-in `uninstall --purge --restore-native` mode uses the same full-removal
transaction but does not restore recorded prior picker overrides. This avoids
reactivating an original Ollama gateway/catalog. Its native candidate removes
only current receipt-owned integration blocks and omits the five recorded root
assignments for model, provider, catalog, reasoning and gateway. Other current
user bytes and historical chat parsing remain intact. A read-only plan binds
the native candidate to configuration/state/verified backup before Keychain
deletion, and the commit revalidates that binding. Unknown root/profile routing
and concurrent changes fail closed. The default uninstall baseline is unchanged.

All current CLI uninstall modes for the canonical `model_bridge` integration
atomically retain its marker-bounded historical compatibility provider table.
The temporary suspension during `refresh --full` is a separate lifecycle path
and omits this table until reactivation. The table is credential-free,
loopback-only at port zero, and has no retries, so it
satisfies Codex's provider lookup for old chats without reviving a route. During
a later installation, PickerMux removes only the byte-exact table at the end of
the config before taking the new backup; any changed or foreign table remains a
provider-table conflict. The marker carries only a config-file retention bit.
It stores no user content. The `repair-chats` command restores only this inert
table after an older uninstall, and only when no active integration or
ambiguous provider definition is present. It uses the lifecycle lock, requires
Codex to be fully quit, and does not start the bridge. The release installer's
`--repair-chats` mode verifies the pinned payload before invoking that command
without running setup; a stale account cache or old installed CLI therefore
does not block this narrow recovery.

Runtime, backup, and registry quarantines are separate from the distribution
quarantine. If one of their exact cleanups remains pending, purge fails and the
receipt-owned CLI is retained or restored for recovery instead of reporting a
successful full removal.

Credential mutation, install, refresh, certification, and purge serialize
registry updates through the same private lifecycle lock. Successful install
and refresh register configured Keychain provider IDs so upgrades from a
pre-registry release retain exact, secret-free deletion ownership. Registry
entries use the configuration's canonical provider-ID grammar and
127-character maximum.

Because macOS Keychain cannot atomically delete several items, the credential
phase begins only after CLI, registry, backup, runtime, and configuration
ownership has been staged or revalidated. Credential values are never read for
rollback. A partial credential failure leaves the integration active and
restores reversible state for an idempotent retry, while exact entries already
deleted remain absent. An integration failure after the credential phase also
retains the CLI and ownership receipts and is reported as an incomplete commit.

Receipts, hashes, inode identity, private random quarantines, and the lifecycle
lock protect against stale state and drift observed by cooperating PickerMux
commands. The final file removal primitive remains pathname based; a malicious
process already running as the same macOS user can race that last syscall. This
same-user boundary is explicit in `SECURITY.md`, and no purge path broadens into
recursive deletion.

## Compatibility contract

PickerMux 0.7.6 selects the executable inside
`codex-cli/CodexCLI.app/Contents/MacOS` in current app bundles, with the older
bundle location retained as a fallback. Catalog reads and version checks use
the same resolver. Tracking the actual executable instead of the
`codex-cli/bin/codex` shell wrapper ensures that replacing the executable is
visible even when the wrapper bytes remain unchanged. The full
[discovery order](CONFIGURATION.md#codex-executable-discovery) preserves explicit
overrides.

The installed `compatibility.json` binds the bridge contract to the Codex client
version and a canonical fingerprint of the bundled catalog. `status`, `doctor`,
bridge startup, and the running service validate this contract. The service
checks the Codex executable identity cheaply before model requests and on a
short background interval; an identity change triggers an atomic full version
and bundled-catalog recheck. An unknown, changed, or temporarily unverifiable
contract quarantines model and catalog publication traffic with a stable 503.
The private health endpoint remains available with fixed safe status/reason
enums so the LaunchAgent does not enter a restart loop and diagnostics can
direct the user to refresh.

Versions 0.6.0 through 0.22.2 use bridge contract
`codex-responses-bridge/p6-v1`.
The managed publisher emits the search claim only from valid model-bound
evidence, and the runtime accepts it only on entries generated under that exact
contract. Older or non-p6 catalog claims cannot grant the route capability.

`doctor` also runs the account-cache inspection as an independent check. It can
therefore report whether the signed-in account cache matches the current Codex
client even when the bridge runtime or generated mixed catalog is absent.

## macOS companion and control boundary

```mermaid
flowchart TB
    App[SwiftUI native menu controls and settings]
    Installed[Validated active CLI]
    Bundled[Manifest-verified bundled backend]
    Control[Versioned stdin control protocol]
    Lifecycle[Existing locks and lifecycle transactions]
    Helper[Independent recovery helper]
    App --> Installed
    App -->|Read-only checks and confirmed setup| Bundled
    Installed --> Control
    Bundled --> Control
    Control --> Lifecycle
    Lifecycle --> Helper
```

The `MenuBarExtra` app targets macOS 13+ on Apple silicon and Intel. Swift owns
display, explicit dialogs, optional `SMAppService` login startup, notifications,
and an opt-in refresh after a fully observed Codex close. Swift never edits
TOML, certification files, receipts, or LaunchAgents. Node.js 22.15+ remains an
external prerequisite.

The Codex integration toggle reads its value from verified configuration
ownership. Turning it on obtains a fresh preview and sends the exact token.
Turning it off supplies the separate deactivation consent field and invokes
the installed lifecycle under the existing lock. It retains the private
configuration receipt, provider settings, runtime, certifications, CLI and
original backup, and stops the service. A receipt-bound `integration-toggle-v1`
suspension contains native root configuration plus the exact inert historical
provider alias.

If native settings change while the toggle is off, `deactivated-changed`
identifies an edited configuration eligible for review. The exact alias and
unambiguous native routing still have to validate. Preview verifies the
original backup and identifies any native picker settings that activation
will manage again. The companion requires a separate confirmation for this
preview, and setup requires the exact current token. The transaction
preserves unrelated settings, the retained runtime and the original
eventual-uninstall baseline. Changed ownership evidence, a stale preview or
a concurrent edit prevents activation. A full-refresh suspension remains
bound to its original exact configuration and checkpoint.

The companion can open a manual backend upgrade review when a verified older
backend reports the legacy suspended configuration conflict. The newer
manifest-pinned bundled backend must independently recognize the eligible
state before it can offer the fresh preview.

When status proves an exact native-only installed configuration, the Config UI
offers **Enable LM Studio models…**. It displays the fixed redacted preview in
**Enable LM Studio models?** and sends the receipt-bound token only after the
user chooses **Enable LM Studio**. The action requires Codex fully closed and a
loaded LM Studio model. It is not a provider editor and cannot replace an
external-provider configuration. Resulting external models appear in the Codex
model picker; the compact PickerMux menu presents providers and usage, not model
inventory.

The separate `local-provider-setup-v1` capability covers first setup from
native Codex settings and eligible active installations. It exposes finite
settings, preview, and apply actions for the two IPv4 loopback presets. Ollama
settings contain exact tags and bounded context sizes. The apply action
revalidates the reviewed profile, installation state and private service
configuration before using the lifecycle transaction. It requires Codex
fully closed. Only the chosen preset enters the active external-provider
list. The private service configuration retains both presets for later use.
The periodic status snapshot carries only a finite provider classification.

Config exposes an explicit `full-refresh` action for a verified active, ready
installation, including while Codex is running. It requires the same three
native consent booleans as mismatch-driven `recover`, then delegates directly
to the receipt-bound scheduler that performs two graceful quits, checkpointed
native-cache refresh, and transactional reactivation. It accepts no provider,
model, executable, configuration path, or force parameter. A stale UI snapshot
cannot bypass a newly pending recovery, changed ownership, compatibility/cache
requirements, or distribution validation.

A separate Config removal action uses finite `uninstall-preview` and
`uninstall` protocol actions. The preview token binds the native restoration
intent; removal requires four exact consent fields and the receipt-owned
installed backend. Status can offer removal for both active and correctly
deactivated installations without requiring current provider availability or a
healthy account cache. The GUI verifies login startup is disabled before purge:
an explicit unregistered state skips the call; otherwise it awaits unregister
completion and accepts only success or the exact documented ServiceManagement
already-absent error. A final lookup failure alone never proves absence, and
unknown or persistently registered states block removal. The GUI then
verifies a specific completed-removal result before clearing app-owned defaults
and notifications. Activity generations prevent queued polls or auto-refresh
from invoking the backend after removal. Local cleanup retries never rerun a
successful purge. The final screen keeps Quit available and directs app-bundle
removal through Finder.

`companion status` collects independent read-only probes and projects only
bounded status enums, booleans, safe issues, a version, allowed next actions,
and a recovery phase/UUID. The additive `token-usage-v2` capability includes a
reconstructed usage projection from an instance-attested running bridge or
the verified installed backend's private durable store. Invalid state yields
unavailable usage without changing
lifecycle actions. The reset time and counts are validated independently of
model/request metadata. `token-usage-reset-v1` exposes only the explicit
`usage-reset` action with `resetAccumulatedUsage: true`; it resets cumulative
counts and retains the last request. Swift accepts both the previous finite
status contracts, including memory-only v1 usage, and the new capability/field
pair, validates all counts and provider IDs, and preserves usage while filtering
actions. Optional performance values remain a bounded volatile projection
outside the durable ledger. The presentation layer shows proportions alongside
exact input and output counts for the latest request and accumulated totals.
It labels a matching generation-duration measurement **Output speed**, or a
matching whole-request measurement **Request rate**. Provider IDs `lmstudio`
and `ollama` appear as **LM Studio** and **Ollama**. The `kolibri` ID is
filtered from the panel. Usage
counters do not participate in
notification transition identity. Failed probes produce partial results rather than
raw errors. The app samples on a five-second polling cycle; backend deadlines
and execution time can lengthen that cycle. A serial operation queue orders
polling, manual status checks and actions, so a manual request waits instead
of disappearing and older observations cannot replace newer results.
Manual checks expose completion time; actions expose a busy indicator and
elapsed time. Config and Help use persistent native windows, and destructive
recovery/update confirmations use asynchronous windows rather than a nested
modal event loop in the transient menu panel. Account-cache age alone does not
grant recovery authority.

The compact 320-point menu places integration state and vertically stacked
visible-provider usage blocks before full-width Refresh picker and Open Codex
rows. Exactly one divider separates that content from the Config, Help, and Quit
footer group; no dividers separate those three rows. The compact surface has no
**Complete PickerMux setup** row and no **Complete Codex setup…** guidance.
Config owns Check status, Check installation, Installation details, first-
setup/backend-update recovery, Full refresh, preferences, updates, token reset,
and removal. Full refresh and usage reset remain present when unavailable,
disabled with a bounded reason derived from verified status. Offered actions
obey the validated backend permissions. Native menu presentation does not grant
lifecycle authority.

`companion run` accepts one UTF-8 request capped at 4,096 bytes and a bounded
input wait. Version 1 accepts only the fixed action set. Unknown or duplicate
keys, extra requests, arbitrary paths/providers/executables, and force flags
are rejected. Both `full-refresh` and mismatch-driven `recover` require three
explicit true consent fields; a gateway
switch requires explicit replacement consent and its current preview token.
The native-only LM Studio transition requires its separate receipt-bound
preview token and exact `enableBundledLmStudio` confirmation. It is unavailable
for external-provider configurations and cannot accept a path/provider/model.
The dispatcher reads fresh status and validates the active installed source
before ordinary mutations. GUI confirmation cannot bypass ownership checks,
locks, provider validation, certification, or rollback.

Invocation uses argument arrays with a narrow environment and drains bounded
stdout/stderr concurrently. There is no shell interpolation or HTTP control
listener. Installed launcher receipts, ownership, symlinks, and digests are
checked. Version 0.30.0 recognizes the optional `runtime/mlx` subtree of a
receipt-owned installed distribution only as the exact reviewed four-file set.
Its private directories and regular files, ownership, modes, single-link state,
size bounds, names, and bytes are included in the receipt-bound distribution
digest. Missing, extra, changed, linked, or shared runtime state fails closed.
This lets a valid installation remain the authority for `usage-reset`; it does
not broaden reset authority. The bundled backend's manifest hash is pinned into
the app binary; its optional runtime is likewise accepted only as the complete
four-file `runtime/mlx` set listed by that manifest. Per-file size/digest,
parent-directory, and complete inventory checks precede Node execution. It can
inspect and explicitly set up an
absent/older installation, but cannot reset another distribution's durable
usage, control that installed source's service, or arm its recovery helper. The
app never retries a possibly committed action via a different backend.

Progress is an observational versioned stderr stream containing only fixed
phases, safe counters, and an optional operation UUID. The app shows a busy
indicator and samples recovery checkpoints. Failed envelopes contain fixed
codes and prose. Paths, capability state, account/model identities, prompts,
native authentication, raw exception messages, and provider output do not cross
this control boundary. `auth.json` is never read.

The app checks releases through its pinned bundled backend. DMG releases
require exactly one stable-named asset at an exact version-pinned URL and a
single canonical release-body record binding version, name, SHA-256 and
production signing status. The GUI derives the download URL locally and
never opens a response-supplied URL. `update` refuses DMGs with
`DOWNLOAD_REQUIRED` before asset download or activation. Replacing the app
does not modify the installed backend.

A separate reviewed setup client verifies that its pinned backend exactly
matches the app and is canonically newer than the validated installed source.
It permits only preview/apply and preserves the installed provider configuration
through the existing setup transaction. Ordinary service, removal and toggle-off
actions remain bound to the installed source; version differences alone do not
switch their authority. No possibly committed mutation is retried via another
backend.

Since 0.22.2, a successful companion status observation can present the
existing backend upgrade review automatically. Eligibility requires a
validated installed source older than the app, an active integration, Codex
fully closed, ready cache and compatibility state, no pending recovery, and an
idle operation and confirmation queue. Version mismatch alone grants no
mutation authority. Config retains the mismatch and recovery guidance while
Codex runs; the compact menu has no setup-completion prompt. A blocked
observation does not consume the future offer.

The app records presented app/backend version pairs in memory for its current
process. Cancellation or failure suppresses another automatic review for that
pair, while the manual Config review can retry explicitly. The automatic
path never activates an inactive, foreign, or unsafe installation or quits
Codex. User confirmation enters the same pinned preview/apply client described
above, with fresh backend validation and the existing ownership, configuration,
certification, lock, and rollback boundaries. This changes review presentation
and consent; it does not change the finite backend protocol or setup transaction.

The historical CLI updater checks a fixed GitHub repository and exact versioned assets,
restricts HTTPS redirects, and bounds downloaded/expanded data. Archive and
manifest checksums, embedded-manifest equality, every file's mode/size/digest,
allowlisted names, and package/runtime correspondence are verified before any
downloaded entry point runs. Private extraction precedes the existing setup
transaction; original activation rollback and retained incomplete-certification
semantics remain authoritative. CLI updates and app replacement are separate.

The universal builder embeds the verified backend and produces an unsigned
development app, archive, and drag-to-install DMG by default. The DMG contains
the app and an Applications shortcut; copying the app grants no configuration
or CLI installation authority. Its explicit release mode requires Developer ID,
hardened runtime, accepted notarization, stapling, and Gatekeeper assessment
for the app, then signs, notarizes, staples, and verifies the disk image. The
distribution manifest and checksums bind both archive and DMG. A protected
signing job retains reviewed artifacts. The tag workflow runs the protected
production signing path and publishes only the stable-named DMG, with its hash
and version record in the release body. Build configuration alone does not
establish signing or live macOS acceptance; see
[the companion guide](MACOS_COMPANION.md).

The universal app includes an `AppIcon.icns` resource declared by
`CFBundleIconFile`. Native `sips` and `iconutil` compile the versioned RGBA
master into standard macOS icon sizes. Missing or malformed artwork fails the
build before packaging; app and disk-image validation include the icon file.
The separate monochrome `MenuBarIcon.icns` is rendered from native vector
paths and displayed as an 18-point template image. macOS applies its current
appearance tint. Transparent geometry, source and packaged hashes are checked
before packaging, including all resized PNG representations.

## Private local data

The managed data directory is `~/.codex/model-bridge` unless `CODEX_HOME` is
overridden.

| Artifact | Purpose | Expected mode |
| --- | --- | --- |
| `models.json` | Generated mixed model catalog | Private file |
| `state.json` | Managed Codex configuration ownership state | Private file |
| `runtime.json` | Capability and runtime coordinates | Private file |
| `service-config.json` | Installed secret-free provider configuration | Private file |
| `certifications.json` | Model-bound tool certification receipts | Private file |
| `compatibility.json` | Installed client and catalog contract | Private file |
| `keychain-state.json` | Secret-free registry of PickerMux provider credential IDs | Private file |
| `runtime-app/` | Self-contained service runtime | Private directory |
| `backups/` | Verified configuration backups | Private directory |

The LaunchAgent is stored at
`~/Library/LaunchAgents/com.local.codex-model-bridge.plist`.

Release-distribution metadata is stored separately below
`~/Library/Application Support/PickerMux` so CLI version management cannot be
confused with Codex configuration ownership. The bounded full-refresh helper,
its private checkpoint, and its diagnostic log live in the dedicated
`full-refresh/` subdirectory rather than in Codex authentication state. The
subdirectory is removed after success and retained for an explicitly resumable
failure.
