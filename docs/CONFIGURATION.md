# Configuration

PickerMux reads `lmstudio-picker.config.json` from the project root by default.
Pass `--config PATH` to use another file for commands that load project
configuration. The managed release launcher points ordinary operational
commands at the installed service configuration, so it continues using the
configuration that was activated rather than silently replacing it during an
upgrade.

The schema is intentionally narrow. Unknown keys, inline secrets, ambiguous
credential sources, wildcard model entries, and configurable native Codex
destinations are rejected.

## Native-only configuration

An explicit empty `providers` array keeps the bridge and native model picker
available without an external model server. Setup accepts this intentional
configuration, and the doctor requires its discovery results to contain no
external models or providers. It does not enable tools or certify any external
model. A configured external provider that returns no allowlisted models still
fails the normal availability check.

Before removing the currently selected external route, select a native model
in Codex. Then, with Codex fully closed,
apply the native-only configuration through normal setup. Credentials, chats,
other historical certification receipts and unrelated settings are preserved.

Because upgrades reuse the private installed service configuration, that empty
provider array also remains empty after replacing the app or updating its
backend. This is the root cause when an otherwise healthy upgraded installation
shows only native models: there is no external provider to discover, so no
external model can appear in the Codex model picker and the menu has no provider
usage to show.

PickerMux 0.24.6 handles only this exact state with **Config → Enable LM Studio
models…**. The companion obtains a redacted preview from the receipt-active
installed release, shows the fixed changes, and requires the explicit **Enable
LM Studio** confirmation. Codex must be fully closed; the local LM Studio server
must be running with at least one loaded LLM for setup and certification. The
target retains the installed bridge block and adds the release's fixed bundled
LM Studio provider. It preserves unrelated Codex settings and historical chats,
accepts no provider, endpoint, model, credential, or configuration path from the
GUI, and cannot run when any external provider is already configured. The normal
setup transaction and rollback remain authoritative, so an activation failure
restores the previous native-only state rather than leaving a partial
configuration. Post-activation certification retains its existing explicit
incomplete-certification recovery state.

## Supported provider kinds

Codex Desktop connects to PickerMux through the Responses API. The default
provider is LM Studio. Dedicated adapters support Ollama’s native chat API and
the experimental managed HF MLX server.

| Kind | Discovery | Required model information |
| --- | --- | --- |
| `lmstudio-responses` | Automatic loaded-model metadata or an explicit allowlist. | Loaded LM Studio instances supply metadata; configured entries may provide overrides. |
| `openai-responses` | Explicit allowlist verified against `<baseUrl>/models`. | Each model must specify `type: "llm"` and a positive `contextWindow`. |
| `ollama-chat` | Exact local model tags verified through `/api/tags` and `/api/show`. | `type: "llm"` and a bounded `contextWindow` within the installed model’s reported limit. |
| `mlx-chat-completions` | One explicit managed alias verified against `/models`. | `type: "llm"`, matching enforced `contextWindow`, reasoning `none`, and managed `mlxProfileDigest` (legacy Kolibri alias excepted). |

A generic provider's model list must have the OpenAI-compatible
`{"data": [{"id": "example-model"}]}` shape, and inference must implement
`<baseUrl>/responses`. Chat Completions compatibility alone does not satisfy
this contract. The explicit Kolibri kind is a separate, bounded
exception and does not accept arbitrary Chat Completions providers. Provider
credentials remain scoped to the configured provider;
native Codex credentials are never reused for an external endpoint. Tool
access requires the model-bound live certification matrix to pass.
Reviewed Kolibri tool protocols require the same complete model-bound certification as other tool-capable providers.

Automatic loaded-model discovery and PickerMux’s local context-compaction
adapter are specific to LM Studio. Reviewed MLX tools can also certify
Efficient Fidelity. Configure private-network access explicitly when the
endpoint is local or on a trusted private network. The bridge itself always
remains loopback-only.

The companion’s first installation uses the bundled LM Studio default when
you turn on its integration switch. Open **Config → Local provider** to start
with a different local preset or to switch an eligible installation.
Activate custom and multi-provider configurations through the CLI.

For a first installation from a compatible app bundle, pass the path to its
bundled CLI.

```bash
node /Applications/PickerMux.app/Contents/Resources/Backend/bin/pickermux.mjs setup --config /absolute/path/to/pickermux.config.json
```

The `setup` command validates the custom file and requires its external
provider to expose at least one LLM before creating the managed distribution.
It copies the activated contents to PickerMux's private service configuration.
Later upgrades reuse that copy.

`setup` and `install` automatically run live tool certification for eligible
external models with missing, stale, or pending base receipts. This uses the
activated provider configuration, including any explicitly configured remote
provider. Valid Direct or Efficient Fidelity receipts are reused. Keep Codex
closed and configured models available; allow several minutes per model.
Progress and waiting updates go to stderr, including when `--json` is selected; stdout then contains
one JSON result with a `certification.status` of `complete` or `incomplete`.
An incomplete certification exits with status 1 while retaining the activated
installation and the existing certification recovery boundary. Ordinary
`refresh` does not submit certification prompts. Ollama starts certification
through the explicit [Ollama tool certification](#ollama-tool-certification) action.
Legacy MLX servers and generic HF profiles without a reviewed tool protocol
are text-only.

## Local provider presets

The **Local provider** section in Config can set up or switch between LM
Studio and Ollama. It is available for a first installation with a native
Codex configuration, or an active installation with an eligible single local
provider or no external providers. With the 0.50.0 or newer app and an older
active PickerMux backend, reviewing and confirming a local preset upgrades
the backend and switches the provider together. Keep the target server
available during the switch.

If PickerMux is paused, re-enable it before switching unless the 0.50.1 app
offers a recovery review under **Local provider**. That review can restore an
eligible retained setup and activate the selected preset in one operation.
[Paused local-provider setup recovery](TROUBLESHOOTING.md#restore-a-paused-local-provider-setup).

Keep the selected provider’s server running and fully quit Codex with
**Command-Q**. Select a provider and verify its **Loopback port**.

| Preset | Default endpoint | Model settings |
| --- | --- | --- |
| **LM Studio** | `http://127.0.0.1:1234/v1/responses` | Load your desired models in LM Studio. |
| **Ollama** | `http://127.0.0.1:11434/api/chat` | Add up to 16 model rows with the exact **Model tag** and supported **Context tokens**. |

Choose **Review & use LM Studio…** or **Review & use Ollama…** and confirm.
To edit the active preset, choose **Review changes…**. Reopen Codex and select
a model from the new picker. PickerMux retains the settings for both local
presets and publishes the chosen preset’s models alongside native Codex
models. For credentialed, remote, or multi-provider setups, apply a
[custom configuration](#provider-configuration-changes).

<a name="ollama-desktop"></a>

## Ollama

Use Ollama 0.18.1 or newer. Start the local server with Ollama Desktop or
from the terminal. The API is at `http://127.0.0.1:11434` by default.
PickerMux also supports a custom port at that IPv4 loopback address.
[Ollama local API](https://docs.ollama.com/api/introduction),
[Ollama Desktop for macOS](https://docs.ollama.com/macos).

For a terminal-only setup, install the Ollama CLI. On a Mac supported by the
Homebrew formula, you can install it with `brew install ollama`.
[Homebrew Ollama formula](https://formulae.brew.sh/formula/ollama).

With Ollama Desktop closed, start the server in one terminal and leave it
running.

```bash
OLLAMA_HOST=127.0.0.1:11434 ollama serve
```

In another terminal, pull a local model and find its exact tag.

```bash
ollama pull gemma3:4b
ollama list
```

You can use the same `ollama list` command with Ollama Desktop’s built-in
server. If you enabled Ollama’s direct ChatGPT integration, turn off
**ChatGPT (Desktop)** under **Apps** in Ollama before setting up PickerMux.
[Ollama CLI reference](https://docs.ollama.com/cli),
[Ollama’s disconnect instructions](https://docs.ollama.com/integrations/chatgpt#disconnect-chatgpt).

### Ollama reasoning settings

PickerMux 0.50.2 reads each installed model’s supported thinking settings
from Ollama’s `/api/show` when it builds or refreshes the picker. Choose an
available setting in the Codex model picker. PickerMux forwards supported
named levels such as `low`, `medium`, and `high` to Ollama by their exact
names.

For an on/off model, **High** is labelled **Thinking on (Ollama)** and turns
thinking on. **None** turns thinking off when supported. PickerMux uses the
model’s default when it can map it to a Codex setting. A model without usable
thinking metadata retains the conservative **None** setting. After updating
Ollama or its models, fully quit Codex, refresh the PickerMux picker, and
reopen Codex to load the available settings.
[Ollama thinking controls](https://docs.ollama.com/capabilities/thinking).

### Ollama tool certification

Direct tools require PickerMux 0.51.0, Ollama 0.40.18 or newer, and an installed
local model that reports tool calling and passes PickerMux’s live checks.
Use Ollama 0.18.1 or newer for text chat.

Keep Ollama running and fully quit Codex with **Command-Q**. Choose
**Certify models…** directly in the PickerMux menu to test eligible models.
To test just one, run `pickermux certify --model 'ollama/MODEL:TAG'` with its
exact picker slug. After a pass, reopen Codex and select that model.

Certification runs the full matrix at the model’s default reasoning effort.
The parameterless tool checks require an empty argument object in the response
returned to Codex. Ollama receives a fixed compatibility field for these tools.
At each other effort offered in the picker, PickerMux checks a streamed tool
call and replays its validated assistant text, the call, and its result.
The model must return the exact fresh value from the result. All checks must
pass before the model gains tools.

The receipt binds the model digest, endpoint, Ollama version, configured
context and reasoning profile, and Codex client version. Repeat certification
after any bound value changes. A failed or interrupted probe can leave the
model in text-only mode or behind the recovery barrier until you retry.
Run Ollama Direct certification again after upgrading the backend to 0.52.2.
Setup and provider switching leave Ollama certification to this explicit
action.

Direct mode supplies the function schemas available to Codex for the task.
Starting with 0.56.0, PickerMux first tries a text answer when the optional
Ollama tool list is at least 128 KiB after conversion and the final user
message is at most 2,048 UTF-8 bytes. This automatic step requires a text
conversation with no tool history, images or authenticated checkpoint,
and an output budget of at least 64 tokens if specified. Required calls,
certification probes and compaction skip this step.

The model decides whether it needs tools. It can ask for the original
request with all its tools by returning a fixed signal. PickerMux checks
the current receipt and Ollama version again before sending that request.
Both steps and any optional retry share the original timeout. The usage
panel counts the published answer only. If the model answers from memory
when you wanted a tool, ask explicitly for the operation and its result.

Codex receives at most one tool call per response. If Ollama sends several
optional calls, PickerMux validates the entire response before passing on
the first call. The model must request any subsequent tool after it receives
the first result. Codex controls execution, sandbox rules, and approvals.
Deferred Tool Search stays outside this Ollama mode.
[Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling),
[PickerMux certification](TECHNICAL_GUIDE.md#tool-certification).

Use [Local provider presets](#local-provider-presets) for menu setup. Use the
example below for a custom or multi-provider configuration.

### Ollama image attachments

Use Ollama 0.40.18 or newer and an installed local model that reports vision
support. With Ollama running, fully quit Codex and choose **Certify models…**
in PickerMux. You can also target the exact picker slug with
`pickermux certify --model 'ollama/MODEL:TAG'`. PickerMux sends a synthetic
image and verifies the answer at each offered reasoning setting. The image
check is independent of Direct tool certification.

After the image check passes, reopen Codex and attach a PNG, JPEG, or WebP in
the composer. The bridge sends the embedded image to the certified local model
and omits Codex’s attachment path label. The configured request size limit
also covers the image data and the conversation replay. Image URLs and file
references are unsupported. Automatic Ollama compaction requires text-only
history, so long conversations that contain images may require a new chat.
[Ollama Vision API](https://docs.ollama.com/capabilities/vision).

### Ollama context compaction

When Codex asks to compact a long chat with a Direct-certified Ollama model,
PickerMux sends a bounded summary request to the same pinned local model.
The supported Codex V2 request carries replayed text and validated tool
history as data. The summary request has no tool definitions or execution
authority. PickerMux uses the lowest thinking setting in the certified
model's profile for the summary. If Ollama reaches the output limit and
PickerMux can increase the summary budget within the configured context,
PickerMux rechecks certification and retries once within the same request
deadline. A complete, nonempty summary becomes an authenticated, encrypted
checkpoint that Codex can replay on the same PickerMux installation and
model configuration. If the summary fails, Codex retains the previous history.

Existing matching Direct receipts can be reused. Tool certification and
context compaction test different operations. Summaries can omit details
even when the request succeeds. Compaction requires the supported V2 request
format and a matching Direct receipt. Chats with checkpoints from other
models need a fresh handoff or the original model and configuration.
[Compaction errors](TROUBLESHOOTING.md#an-ollama-chat-fails-during-context-compaction).

PickerMux 0.54.2 supports the task context that Codex Desktop passes from
another chat to the current Ollama chat, including after a checkpoint.
The model receives the task text. Codex still controls tool execution and
approvals for the current chat.

### Custom Ollama configuration

Save the following as a custom PickerMux configuration, substituting your
local tag, picker slug, and display name. If you already use PickerMux,
retain the `bridge` object from your current configuration and keep any
providers you still use. The bridge’s native fallback model and reasoning
level must be available to your Codex account.

```json
{
  "schemaVersion": 2,
  "bridge": {
    "host": "127.0.0.1",
    "port": 4210,
    "providerId": "model_bridge",
    "defaultModel": "gpt-5.6-sol",
    "reasoningEffort": "ultra"
  },
  "providers": [
    {
      "id": "ollama",
      "kind": "ollama-chat",
      "baseUrl": "http://127.0.0.1:11434",
      "allowPrivateNetwork": true,
      "models": [
        {
          "id": "gemma3:4b",
          "slug": "ollama/gemma3:4b",
          "displayName": "Gemma 3 4B – Ollama",
          "type": "llm",
          "contextWindow": 4096
        }
      ]
    }
  ]
}
```

The `id` is the exact installed tag, including the part after the colon.
PickerMux verifies the model supports text completion and checks
`contextWindow` against the model’s declared limit. Choose between 1,024
and 262,144 tokens within that limit. PickerMux sends the configured value as
Ollama’s `num_ctx`. PickerMux adds Ollama’s `:local` selector internally and
accepts only local models through this adapter. Omit credentials and reasoning
settings from the Ollama provider and its models.

1. Open Codex while signed in and wait for its model picker to load. Fully
   quit Codex with **Command-Q**.
2. From the PickerMux 0.52.1 checkout, run the
   following commands with the absolute path to your JSON file.

   ```bash
   node bin/pickermux.mjs discover --config /absolute/path/to/ollama.config.json
   node bin/pickermux.mjs setup --config /absolute/path/to/ollama.config.json
   ```

   Check that discovery lists the configured tag before running setup.
   For an existing installation, setup needs a newer backend version or
   the exact contents of the already installed version. With an Ollama-enabled
   PickerMux already installed and active, use `pickermux refresh --config
   /absolute/path/to/ollama.config.json` to apply changes. An Ollama-enabled
   app also bundles the
   [CLI for custom setup](TECHNICAL_GUIDE.md#providers-and-requirements).
3. Reopen Codex and select the Ollama model. After a completed text response,
   open PickerMux’s menu to see the provider’s counts and **Output speed**.

Text chats use Ollama’s native `/api/chat`, with streaming responses translated
into Codex’s Responses events. Start a new chat for the first test. The adapter
supports text prompts, text history, and generated text. To use functions in
Codex with the selected Ollama model, run its Direct certification.
[Ollama response errors](TROUBLESHOOTING.md#an-ollama-request-fails-while-generating).

The menu uses Ollama’s `prompt_eval_count` and `eval_count`. The output count
can include tokens generated while the model is thinking. **Output speed**
uses `eval_count` and `eval_duration`, which measures generation without model
loading, prompt processing, or network transfer. A bridge restart clears the
timing measurement. Counts are retained in the local usage ledger.
[Ollama chat response fields](https://docs.ollama.com/api/chat).

While a local request runs, **Ollama activity** in the menu shows the phase,
elapsed time and estimated output count and rate from the stream. **Show
thinking** displays the thinking text the selected model returns during that
request. The switch controls display independently of the reasoning setting
in Codex and resets when you close the menu.
[Live Ollama activity](MACOS_COMPANION.md#live-ollama-activity).

## Kolibri MLX provider

The MLX provider needs an Apple silicon Mac and an isolated Python environment
with `mlx==0.32.3`, `mlx-lm==0.32.0`, `transformers==5.7.0` and
`huggingface-hub==1.5.0`. These are the currently reviewed pins, not arbitrary
installed versions. The Kolibri conversion has about 41 GiB of weights and
requires ample unified memory; see its [model card](https://huggingface.co/velaia/Kolibri-1-MLX-4bit).

From a source checkout, install the optional Python environment and load the model:

```bash
python3.12 -m venv .artifacts/mlx-venv
.artifacts/mlx-venv/bin/python -m pip install -r scripts/kolibri-requirements.txt
node bin/pickermux.mjs mlx-load velaia/Kolibri-1-MLX-4bit \
  --alias kolibri-1-mlx-4bit-262k --python "$PWD/.artifacts/mlx-venv/bin/python" \
  --revision 3f5adf3fc8149f57738cc5a99f02ae26b601e7b0 \
  --context-window 262144 --port 8081
```

The command prints a conservative provider stanza with `mlxProfileDigest`.
Add it to your reviewed custom configuration, retaining needed providers and
bridge settings. Use a provider-specific namespace; the printed example uses
`mlx/kolibri-1-mlx-4bit-262k`. With Codex fully closed, activate that configuration:

```bash
node bin/pickermux.mjs setup --config /private/path/pickermux.config.json
```

Setup automatically certifies eligible models without a current receipt. Later,
`pickermux certify --model mlx/kolibri-1-mlx-4bit-262k` repeats the complete matrix.
Only passing Direct gates enable function, file and shell tools. Passing the
additional tool-search roundtrip enables Efficient Fidelity. Web research uses
Codex's configured native search service and requires its normal account access;
search credentials never reach the local model. Generic HF models remain text-only
until their architecture/tool protocol has been reviewed and measured.

The installed bridge must discover the configured MLX server at startup. Keep it
running during setup, refresh and certification; discovery binds the active
alias, context, profile and runtime to the current saved receipt. If setup reports
incomplete certification, tools remain disabled until the normal certification
transaction passes. A successful isolated test does not publish an installed
receipt. See [tool recovery](TROUBLESHOOTING.md#kolibri-answers-without-using-tools).

`mlx-prepare` downloads/verifies without starting inference. `mlx-start --model
NAME --port 8081`, `mlx-status --json`, and `mlx-stop --model NAME` manage prepared
profiles. `--context-window` (1024–262144, default 8192) and
`--max-output-tokens` (1–2048) bind
profile identity; the tokenizer enforces the combined prompt/output reservation.
An omitted HF revision resolves `main` to a fixed commit before downloading.
Existing aliases cannot be reassigned to different weights/settings. New public
HF models must use built-in MLX architectures; downloaded executable Python and
remote-code loading are rejected. Commands never use an implicit HF login token.
Repeating preparation with `main` reuses and verifies the already pinned profile;
use a new alias to load a newer revision or different settings.

The pinned Kolibri model and tokenizer declare a 262,144-token context. To raise
an existing 8,192-token profile, prepare a new alias as above and certify its exact
configuration; the old profile remains available. Other models cannot exceed
their verified declared limits. Large contexts increase prompt prefill time and
KV-cache memory. Measure the intended workload and configure the bridge's
upstream header and total timeouts accordingly: the local server buffers its
answer before returning headers. A catalog edit alone cannot change a running
server; discovery requires its exact advertised context before activation.

If the reviewed Kolibri snapshot already exists, add `--model-dir
/private/path/verified-model` to import it in place after checking all hashes,
ownership and private permissions. The manager never scans the HF cache or copies
those weights. Failed downloads resume their fixed staging plan and preserve
working profiles. The detached inference process survives shell exit, but is not
a login service; start it again after reboot. Stop verifies the exact owned
instance and refuses to interrupt an active generation.

The legacy `scripts/serve-kolibri.py` source launcher remains available with
[kolibri-picker.config.json](../kolibri-picker.config.json), using port 8080 and
`kolibri/kolibri-1-mlx-4bit`. Its updated reviewed server can also certify tools;
older text-only copies must be replaced through source/managed workflows.
Do not patch the installed bridge runtime directly.

MLX supports text and certified functions with reasoning `none`. Native summary
display preferences are ignored. Images, audio, stored continuation IDs and
context compaction remain unsupported. Oversized history is rejected intact.
The backend continues to validate latest input/output/total counts, saved
accumulated tokens, and the optional `token-performance-v1` measurement after a
finalized MLX request. The companion labels this **Output speed** only when a
finite provider-specific measurement matches that provider's latest output
count. It is output generation tokens/s, excluding prompt prefill and network
time; a missing or mismatched measurement produces no speed row. Timing resets
with the bridge and is never written into the usage ledger. The companion deliberately omits provider ID
`kolibri` from all visible usage/performance rows, while leaving this bounded
private telemetry and its protocol fields intact. Missing measurements remain
unavailable rather than being inferred.

## Codex executable discovery

PickerMux 0.7.6 checks these locations in order:

1. A nonempty `CODEX_BINARY` environment override for the current command.
2. `/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`.
3. The older `/Applications/ChatGPT.app/Contents/Resources/codex` location.
4. `codex` on `PATH` when neither bundled location exists.

An explicit override remains authoritative; a failed override does not silently
select another client. The override is not saved to the installed LaunchAgent,
so setting it only for installation is not a persistent service configuration.
See [troubleshooting](TROUBLESHOOTING.md#failed-to-read-the-codex-client-version)
for the affected 0.7.5 release and a version check.

## Default LM Studio configuration

The repository ships with a dynamic local configuration:

```json
{
  "schemaVersion": 2,
  "bridge": {
    "host": "127.0.0.1",
    "port": 4210,
    "providerId": "model_bridge",
    "defaultModel": "gpt-5.6-sol",
    "reasoningEffort": "ultra"
  },
  "providers": [
    {
      "id": "lmstudio",
      "kind": "lmstudio-responses",
      "baseUrl": "http://127.0.0.1:1234/v1",
      "allowPrivateNetwork": true,
      "discovery": {
        "mode": "loaded",
        "maxModels": 32
      },
      "models": [
        {
          "id": "qwen/qwen3.8-27b",
          "slug": "lmstudio/qwen/qwen3.8-27b",
          "displayName": "Qwen3.8 27B – LM Studio",
          "reasoningEffort": "xhigh",
          "reasoningEfforts": ["none", "low", "medium", "xhigh"]
        }
      ]
    }
  ]
}
```

The explicit Qwen entry acts as a display-name and reasoning override. In
`loaded` mode, other loaded LLMs are still discovered automatically.

## Bridge fields

| Field | Purpose |
| --- | --- |
| `host` | Must be `127.0.0.1`. The bridge cannot bind to a LAN address. |
| `port` | Local bridge port. The default is `4210`. |
| `providerId` | Generated Codex provider ID. The default is `model_bridge`; it uses the same bounded ID grammar as provider namespaces. |
| `defaultModel` | Native fallback selected when a local choice disappears; also the default native search request model for external-model searches. |
| `webSearchModel` | Optional native model ID for standalone search requests made while an external model is selected. Defaults to `defaultModel`; does not change the answer model. |
| `reasoningEffort` | Reasoning level for the native fallback. |
| `limits` | Optional bounded request, header, idle, and total-duration limits. |

The configured fallback must exist in the account-visible native catalog and
support the selected reasoning level at install time.

`bridge.limits.requestBodyBytes` caps incoming wire bodies and requests rebuilt
by PickerMux. It also caps decoded web search and voice requests.
`bridge.limits.decodedResponsesBodyBytes` caps decoded request bodies for
`/v1/responses` and `/v1/responses/compact` before model routing. These two
Responses endpoints check the wire limit first, then the decoded limit, including
for uncompressed bodies.

Specify `decodedResponsesBodyBytes` in bytes, from 1,024 through 67,108,864
(1 KiB through 64 MiB). When omitted, it defaults to the greater of 32 MiB and
`requestBodyBytes`. The updated backend uses this default for existing
configurations that omit the field. To apply an explicit override, edit your
source configuration and follow the
[configuration refresh procedure](#provider-configuration-changes).

`webSearchModel` must be a native ID without a provider namespace. The search
route also verifies that the configured ID resolves to a native model in the
active registry; an absent or external selection fails with
`SEARCH_MODEL_UNAVAILABLE` before making a search request.

## Shared web search

Version 0.7.5 uses one native
search path for Codex's `web.run` function. The selected external model must already have a
valid tool certification; text-only models do not receive a search exception.
An Efficient Fidelity route must retain its additive receipt as well as its
Direct receipt. Web search is independent of the tool-inventory search that
Efficient Fidelity optimizes.

For external-model searches, PickerMux replaces only the search request's
`model` with `bridge.webSearchModel`, falling back to `bridge.defaultModel`.
For example, an existing bridge configuration can include:

```json
{
  "defaultModel": "gpt-5.6-sol",
  "webSearchModel": "gpt-5.6-sol"
}
```

These are fields inside the existing `bridge` object, not a complete
configuration. The setting selects the native search service parameter only;
it leaves the external `/responses` route and answer model unchanged. It does
not identify the backend's internal search models or promise particular
pricing, token usage, or latency. A native-model search keeps its original
model and request bytes.

Codex sends searches using its normal native authentication. PickerMux does
not read `~/.codex/auth.json`, resolve an external provider credential, or send
native headers to LM Studio for this operation. Search commands, conversation
context selected by Codex, settings, domain filters, and explicit output
budgets are preserved. Search does not require an additional LM Studio
generation; Codex sends the returned text to the selected model for its answer.
PickerMux adds no result cache, summary, or truncation pass.

Install and ordinary refresh set the receipt-owned provider capability
`supports_standalone_web_search = true`. They add
`features.standalone_web_search = true` only when that feature has no explicit
setting. An existing user-owned `true` or `false` remains unchanged; they do not
change Codex's `web_search` mode or managed restrictions. To disable web search
through Codex, use its user-level `web_search = "disabled"` setting. Keep each
TOML key unique and leave PickerMux's marked blocks under lifecycle ownership.
If a user-owned inline `features` table exists without this feature, add an
explicit boolean there before refreshing, as directed by
`WEB_SEARCH_CONFIG_CONFLICT`.

After upgrading to a build containing this support, fully quit Codex, run
normal `pickermux refresh`, and reopen Codex. If the selected model remains
text-only, follow the regular certification procedure when it is loaded and
no local-model task is active, then fully restart Codex. No model-wide setting
or manual catalog edit replaces that certification.

Refresh migrates only verified owned provider/feature state, checks the
running bridge's `webSearchContractVersion = 1`, and restores the previous
state if activation fails. Existing user feature settings are not adopted as
owned content; uninstall removes only a feature block added by PickerMux.

This is an experimental Codex endpoint. Native search/open smoke checks have
succeeded, and the public client contract is covered by offline fixtures.
Full certification, external-model search, and a correct sourced answer have
passed for the tested LM Link setup. See
the [acceptance record and procedure](WEB_SEARCH_ACCEPTANCE.md).
The relevant
capability remains subject to Codex runtime, account, and managed-policy
support. See the [official standalone-search documentation](https://learn.chatgpt.com/docs/web-search?surface=app#app-search-with-a-custom-model-provider).

## LM Studio context compaction

The 0.7.5 adapter handles Codex's full-replay `compaction_trigger`
request on `/v1/responses`. No configuration switch is needed. It sends one
bounded summary request to the selected LM Studio model when Codex requests
compaction, with no tool definitions or execution authority. The raw top-level
`instructions` is validated and omitted from that summary only: Codex retains
these base instructions separately and sends them again for ordinary answers.
Historical system/developer/user messages are retained, even when they contain
the same text. There is no role-wide filtering or change to ordinary requests.
Supported text
history, public tool identities, results, and source URLs remain available to
the summarizer. A measured `none` reasoning mode is used for this operation when
available; other turns keep their selected reasoning settings.

The completed summary is encrypted in the normal Codex history. Its key is
derived with a separate purpose from the private installation capability, and
the envelope is authenticated against the exact provider, model, loaded context,
and catalog model hash. Replay restores assistant context, not new developer
instructions or tool authority. Normal requests do not trigger another summary.
If the restored compaction item ends an ordinary request, one short fixed
user-role continuation instruction closes the assistant message. LM Studio
would otherwise treat it as response prefill and continue the summary text.
The dynamic summary stays at assistant authority. Later conversation input and
another compaction do not receive this extra instruction.
The summary prompt separates completed actions and evidence from remaining
work and explicitly asks the model to retain the active user request and exact
response-format constraints. The complete quoted JSON is the first user
content part. A second part repeats only the trusted fixed summary instruction
after that data, keeping the operation's purpose recent without treating
transcript content as instructions. The continuation prompt asks the model to
reuse recorded results. The summarizer must record the transcript's last user
request without fulfilling it, even when it is a command rather than a question.
Missing, stale, or conflicting evidence and instructions requiring a fresh
check still permit another lookup. This is model guidance, not a tool blocker
or a guarantee against repeated searches or omitted task details.

Service restarts, ordinary refresh, and version upgrades retain the key.
`refresh --full` and uninstall/reinstall create a new installation capability,
making previous compacted state unavailable. Changing the bound model
configuration has the same effect. Restore the original state or start a new
task; do not edit or copy encrypted state between models. Ordinary native and
other provider routes refuse PickerMux-owned compacted state.

Since 0.40.0, a separately marked native Codex Guardian review can consume one
authenticated LM Studio checkpoint from its original current, tool-certified
route. PickerMux 0.55.0 extends this to Ollama checkpoints with a matching
Direct receipt. No PickerMux configuration switch is required. The summary
is untrusted assistant context for the reviewer. Its policy and verdict remain
Codex's responsibility. Automatic review sends this context to OpenAI even
for a local task model and requires Codex's enabled automatic-review policy
and native account access. It changes no sandbox or approval setting.
Normal model switches, unknown reviewer modes, malformed or mixed checkpoints
and stale source bindings remain blocked. Native requests without bridge
state retain their original bytes. After the backend upgrade, refresh the
picker and fully restart Codex; matching certifications and history remain valid.

This adapter supports text history only. Unsupported media, foreign encrypted
state, malformed controls, failed or incomplete summaries, and still-oversized
prompts fail without silently removing history. Summary quality depends on the
selected model. The legacy `/responses/compact` endpoint is not replaced by
this V2 adapter. Search and the final sourced answer passed on 0.7.5; the user
reported about eight minutes and a faster follow-up. Timing remains dependent
on the model, hardware, cache state, and number of tool/compaction steps.

The summary output budget includes reasoning and visible text. Its usual
ceiling is 2,048 tokens. When the exact route declares a nonempty list of only
known positive reasoning efforts, the ceiling is 32,768 tokens so mandatory
reasoning has room before the visible summary. Optional or unknown reasoning
profiles retain the original ceiling. Both budgets still use the existing
loaded-context fraction and minimum bound; the 16 KiB visible-summary and
256 KiB response bounds remain unchanged. No reasoning setting is invented.

This headroom is motivated by
[Flint's recommended generation settings](https://huggingface.co/RecursiveSI/flint#recommended-generation-settings),
which call for at least 32,768 output tokens, including reasoning, on hard
problems. The loaded-context fraction can impose a lower limit. The larger
allowance can increase latency; it does not guarantee summary quality, and the
existing transport deadlines still apply.

The next ordinary request still includes Codex's system context, tools, and
retained messages. Compaction therefore cannot guarantee that the full request
fits a 32K context window.
If that fixed context stays near the limit, Codex may request another summary
after the next tool step; the adapter performs one inference per requested
compaction and does not retry it automatically.

Tool certification does not test compaction or continuation from its encrypted
summary. Those operations need separate acceptance on the selected model. This
budget adjustment does not change the model configuration, envelope format,
or certification fingerprint; existing matching tool receipts remain valid.

## Provider fields

| Field | Purpose |
| --- | --- |
| `id` | Lowercase provider namespace used as the external slug prefix; 1-127 characters using lowercase letters, digits, `_`, or `-`, with an alphanumeric first and last character. |
| `kind` | `lmstudio-responses` or `openai-responses`. |
| `baseUrl` | Absolute provider URL without credentials, query, or fragment. |
| `allowPrivateNetwork` | Required explicit decision for loopback, LAN, or Tailscale targets. |
| `credentialKeychain` | Resolve this provider's bearer token from the macOS Keychain. |
| `credentialEnv` | Development-only environment credential; persistent install rejects it. |
| `discovery` | `allowlist` or LM Studio-only `loaded` discovery policy. |
| `models` | Explicit model entries and optional overrides. |

Public providers must use HTTPS. Private HTTP is accepted only for recognized
private-network hosts and only when `allowPrivateNetwork` is `true`.

## Discovery modes

### `loaded`

Available only for `lmstudio-responses`. PickerMux publishes currently loaded
LLMs from LM Studio, bounded by `maxModels`. An empty `models` array is allowed;
explicit entries can still provide curated overrides.

### `allowlist`

Publishes only models explicitly listed in `models`. This is the default and is
required for generic `openai-responses` providers.

Each model has:

- `id`: exact upstream model ID;
- `slug`: public namespaced picker slug beginning with `<provider-id>/`;
- `displayName`: one-line picker label;
- optional `type`, which must be `llm`;
- optional positive `contextWindow`;
- optional `reasoningEffort` and `reasoningEfforts`.

## Remote LM Studio over Tailscale

PickerMux can reach LM Studio on another trusted Mac while keeping the bridge
itself loopback-only. Replace the provider URL with the remote Mac's stable
Tailscale IP or MagicDNS name:

```json
{
  "id": "lmstudio",
  "kind": "lmstudio-responses",
  "baseUrl": "http://100.64.0.10:1234/v1",
  "allowPrivateNetwork": true,
  "discovery": {
    "mode": "loaded",
    "maxModels": 32
  },
  "models": []
}
```

LM Studio must listen on the trusted interface and expose compatible
`/api/v1/models`, `/v1/models`, and `/v1/responses` endpoints. Do not expose LM
Studio directly to the public internet. Verify the Tailscale path before
installing:

```bash
curl http://100.64.0.10:1234/api/v1/models
pickermux discover --config /path/to/pickermux.config.json
```

Use a stable `.ts.net` MagicDNS name instead of an IP when appropriate.

## Authenticated Responses-compatible provider

This adapter supports explicitly configured local or remote Responses
providers. The example below uses a remote endpoint and an explicit model
allowlist. Its model list and Responses behavior must satisfy the contract
described above; it does not imply that every OpenAI-compatible service is
supported. Persistent authenticated services should use the macOS Keychain:

```json
{
  "id": "vendor",
  "kind": "openai-responses",
  "baseUrl": "https://api.vendor.example/v1",
  "allowPrivateNetwork": false,
  "credentialKeychain": true,
  "discovery": {
    "mode": "allowlist",
    "maxModels": 8
  },
  "models": [
    {
      "id": "vendor-reasoner",
      "slug": "vendor/vendor-reasoner",
      "displayName": "Vendor Reasoner",
      "type": "llm",
      "contextWindow": 32768,
      "reasoningEffort": "high",
      "reasoningEfforts": ["low", "medium", "high"]
    }
  ]
}
```

Store and inspect the credential without putting it on the command line:

```bash
pickermux credential-set vendor
pickermux credential-status vendor
```

`credential-set` records only the provider's canonical ID in a private provider
registry before delegating interactive secret capture to `/usr/bin/security`.
Recording first keeps the deletion boundary recoverable if the Keychain
operation is interrupted. The registry never contains the credential, password,
token, or other Keychain value. Status output reports only `available` or
`missing`.

`credential-delete` removes the exact provider-scoped Keychain item before it
updates that registry; Keychain and filesystem writes cannot share one atomic
transaction. If the registry update then fails, the credential remains absent
while its provider ID remains safely registered. Resolve the reported registry
problem and rerun the same command: an already-absent Keychain item is treated
as deleted and the retry completes the registry update without reading a secret.

A successful install or refresh also registers every configured
`credentialKeychain` provider ID. This safely establishes deletion ownership
for credentials created by PickerMux before the registry was introduced; it
still stores no credential value and can target only PickerMux's
provider-scoped Keychain service namespace.

Normal removal deliberately retains provider credentials and verified
PickerMux configuration backups, including when the receipt-owned CLI is
removed:

```bash
pickermux uninstall
pickermux uninstall --remove-cli
```

Use the explicit full-removal mode only when those retained items should also
be deleted:

```bash
pickermux uninstall --purge
```

Purge uses the private registry to target only the exact PickerMux Keychain
entries previously registered by credential or lifecycle operations. It also
removes only backups whose PickerMux ownership, content hash, and device/inode
identity can be verified. An unsafe, foreign, modified, or ambiguous registry,
backup, launcher, runtime, or distribution state is refused instead of guessed
at. `--force` does not bypass these ownership checks. Purge never reads or
deletes native Codex authentication, including `~/.codex/auth.json`.

Every uninstall also requires the installed `runtime-app` to match the invoking
PickerMux distribution byte-for-byte. Unexpected entries, modified files,
symbolic links, special files, or a leftover `runtime-app.previous-*` package
stop removal for explicit review; no unrecognized runtime directory is deleted
recursively.

### Full removal with native Codex defaults

Ordinary uninstall, including `--purge`, restores the original configuration.
After a switch from Ollama, this may restore Ollama's gateway and catalog.
PickerMux 0.9.5 provides a separate explicit mode:

```bash
pickermux uninstall --purge --restore-native
```

It removes the verified integration without reinstating its recorded prior
root `model`, `model_provider`, `model_catalog_json`, `model_reasoning_effort`
or `openai_base_url`. Codex then selects its native defaults. Current unrelated
settings, comments and provider tables are preserved. Unowned overrides,
ambiguous configuration or concurrent edits stop the operation; this mode
cannot be combined with `--force` or used without `--purge`.

The native candidate and its ownership binding are checked before registered
provider credentials are deleted and again before configuration commit. It works
for an active or verified toggle-deactivated installation. It does not edit
the native account cache, authentication or historical chats. The inert
`model_bridge` provider alias remains solely to keep old chats readable.

The companion exposes this mode as **Config → Remove PickerMux completely…**,
with explicit consent and a fresh removal preview. It also disables its login
startup and clears only its own preferences and notifications. After success,
quit the companion and move its app bundle to the Trash in Finder.

## Efficient Fidelity is not a provider setting

Version 0.6.0 does not add an `agent`, `toolDelivery`, or similar provider-wide
configuration field. Efficient Fidelity is an additive, model-bound capability
for `lmstudio-responses` routes. It becomes available only after the exact model
configuration first passes Direct tool certification and then passes the live
client-executed tool-search probe.

This separation prevents one successful model or endpoint from granting
deferred tool delivery to another. Provider ID and kind, base URL, public and
upstream model IDs, active context, reasoning and capability metadata, and the
Codex client version remain part of the receipt binding. A change to any bound
property requires certification again.

When the additive gate is absent or stale, a still-valid Direct-certified model
continues with the full tool definitions. A model without a valid base receipt
remains text-only. There is no Fast Agent route or PickerMux tool broker, and
the v0.6 Efficient Fidelity flow does not use `previous_response_id` to shorten
conversation history. Native Codex routing and configuration are unaffected.

## Applying configuration changes

### Codex integration ownership and companion previews

PickerMux 0.9.0 retains an explicit `model_bridge` provider. Its additional
transport fields are deliberate: WebSockets remain disabled, request/stream
retries remain zero, and configured stream timeout controls are retained.
The root-only built-in-provider mode is blocked because its defaults do not
satisfy the required transport contract. A gateway switch cannot grant tools
or substitute for exact model certification.

The companion's **Preview configuration changes** action returns the active
integration classification, a finite list of proposed changes, and a digest
token bound to the inspected configuration/receipt bytes. It recognizes the
supported local Ollama gateway and catalog; other unowned root overrides are
classified as foreign. No private TOML, path, account, model, or gateway
capability appears in the preview.

An active root `profile` selector is outside this integration contract.
Fresh setup reports `integration-conflict`, and an already managed profile
configuration is inconsistent. Review and resolve the selector explicitly;
PickerMux does not guess which profile-specific gateway or catalog wins.

With Codex fully closed and a valid account cache, **Apply configuration
changes…** requires explicit replacement confirmation and that exact token.
Setup rechecks the preview before committing, retains a verified backup,
preserves unrelated user bytes and line endings, and rolls back a failed
activation. Concurrent edits require a fresh preview. Edited owned blocks or
ambiguous state stop the operation. The bundled backend permits first setup
or an upgrade from a CLI predating the protocol, using the same existing
distribution ownership checks.

An Ollama switch has one active gateway owner; it does not combine two
independent integrations. Ordinary uninstall restores the verified prior
root settings, including the Ollama gateway when it was the recorded baseline,
and keeps the historical `model_bridge` compatibility alias. Subsequent full
refreshes preserve this original uninstall baseline. Cleanup canonicalizes
only PickerMux-owned provider layout, not arbitrary user TOML.

The GUI accepts no custom configuration path. First setup uses the safe
release default; an existing installation reuses its activated private
configuration. Use the existing custom-config installer or CLI flow for
provider configuration changes. See [the companion guide](MACOS_COMPANION.md)
for its protocol and distribution limits.

### Provider configuration changes

When the installed bridge settings remain compatible, apply the edited
provider configuration explicitly.

```bash
pickermux refresh --config /absolute/path/to/pickermux.config.json
```

Without `--config`, the installed launcher intentionally reuses PickerMux's
private service-configuration copy rather than rereading the original source
file.

If PickerMux reports that the installed configuration differs from the project
configuration, use the explicit lifecycle:

```bash
pickermux uninstall
pickermux setup --config /absolute/path/to/pickermux.config.json
```

Fully quit and reopen Codex Desktop after a successful install, refresh, or
certification so it reloads the static catalog.

Ordinary `refresh` accepts an account cache for the exact installed Codex
client regardless of cache age. The fetch timestamp and derived age remain
available as neutral `doctor` diagnostics; age by itself does not require a
configuration change or reinstall.

When native account visibility really must be refreshed, use the explicit
interactive recovery mode:

```bash
pickermux refresh --full
```

Full refresh preserves the already activated private service configuration,
certification receipts, verified backups, and provider credentials while it
temporarily suspends the Codex integration. It confirms the disruptive
operation, gracefully quits Codex, opens it without PickerMux, requires a
newly valid account cache for the exact client version, gracefully quits Codex
again, transactionally reactivates the preserved integration, and opens Codex
with the mixed catalog. A valid starting cache requires a later `fetched_at`;
when no valid exact-version baseline exists, the recovery requires a newly
valid exact-version cache. It rejects both `--json` and `--config` and never uses
a forced kill. Do not use this mode merely to apply provider edits; use the
normal explicit `refresh --config` flow above for that purpose.

After suspension starts, the recovery helper keeps a private checkpoint until
the sequence reaches a terminal success. A resumable failure explicitly tells
you to rerun `pickermux refresh --full`; after the confirmation, the
receipt-active helper continues the validated checkpoint. Do not delete
`models_cache.json`, modify the installed service configuration, or run purge
as a shortcut.

Version 0.9.0 also retains the configuration ownership receipt through temporary
suspension. It removes the active owned blocks into neutral native settings
instead of reinstating a previous Ollama or foreign gateway during the cache
fetch. The unchanged temporary state is reported as `suspended`; changed
configuration/state produces `suspension-conflict` and blocks reactivation.
Successful reactivation keeps the original verified backup and uninstall
baseline. Full refresh still changes the capability and invalidates earlier
encrypted compaction continuations.

The companion exposes the same helper as **Config → Full refresh…** after its
native confirmation; it does not feed the CLI's `FULL` word into a simulated
terminal. The finite request cannot select a provider, model, executable,
configuration path, or force option. Resume requires renewed confirmation.
Pending recovery prevents configuration migration and ordinary mutations until
the validated operation is resolved. The Config control remains visible when
the backend cannot authorize it and displays the reason it is disabled.

`pickermux status` reports `full-refresh=idle` when no recovery is pending and
the current phase otherwise. Its JSON form exposes the same information under
`fullRefresh.status` and `fullRefresh.phase`.

PickerMux normally requires every receipt-owned configuration marker to remain
present. A missing provider end marker is treated as a virtual boundary only
when reinserting that exact marker at one unique safe line boundary before the
next TOML table (or end of file) reproduces the provider block SHA-256 stored in
the private state receipt. Blank and comment-only tail lines remain outside the
owned block and are preserved. `status` then reports
`installed-marker-recovered`. Refresh, picker selection changes, and uninstall
remain available. If the old managed provider needs the standalone-search
migration, refresh materializes that same receipt-proven end marker while
transactionally replacing the provider block. Other recovered-marker reads
leave the file unchanged. Any provider-scoped content change, duplicate or
missing begin/root marker, unsafe scope tail, ambiguous candidate, or receipt
mismatch still fails closed.

If this recovered-marker state coincides with a failed initial account-cache
preflight during release setup, the downloaded payload atomically materializes
only the receipt-proven marker under the lifecycle lock before returning the
uninstall-and-cache-refresh instructions. This changes neither the active CLI
nor runtime, but it allows an older installed CLI to perform the safe uninstall.
