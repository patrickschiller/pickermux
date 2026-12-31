# PickerMux

[![CI](https://github.com/patrickschiller/pickermux/actions/workflows/ci.yml/badge.svg)](https://github.com/patrickschiller/pickermux/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform: macOS 13+](https://img.shields.io/badge/platform-macOS%2013%2B-lightgrey.svg)](#requirements)

**Use local Ollama and LM Studio models alongside native models in Codex Desktop.**

PickerMux adds provider models to the Codex picker and shows their token usage
in the macOS menu bar. For Ollama, the menu also shows live progress and estimated
tokens per second. A separate window can show the thinking text Ollama streams.

**[Download PickerMux for macOS](https://github.com/patrickschiller/pickermux/releases/latest/download/PickerMux-macos-universal.dmg)**
— one signed and notarized DMG for Apple silicon and Intel.
[Install with Homebrew](#with-homebrew).

| Local provider | Default endpoint | What to start |
| --- | --- | --- |
| **Ollama** | `http://127.0.0.1:11434/api/chat` | Run the native Ollama server using `ollama serve` or Ollama Desktop. |
| **LM Studio** | `http://127.0.0.1:1234/v1/responses` | Start the LM Studio server and load the models you want to use. |

PickerMux is an unofficial community project, unaffiliated with OpenAI, Codex,
or LM Studio.

## Screenshots

PickerMux 0.52.1 preview with example Ollama data.

<table>
  <tr>
    <td align="center"><strong>Ollama live activity</strong></td>
    <td align="center"><strong>Local provider settings</strong></td>
  </tr>
  <tr>
    <td valign="top"><img src="assets/screenshots/pickermux-ollama-activity.png" alt="PickerMux menu with Ollama live token estimates, streamed thinking, and measured token usage" width="320"></td>
    <td valign="top"><img src="assets/screenshots/pickermux-local-provider.png" alt="PickerMux Local provider settings with LM Studio and Ollama presets, loopback port, model tag, and context size" width="458"></td>
  </tr>
</table>

## Requirements

- macOS 13+ on Apple silicon or Intel.
- Codex Desktop, opened once while signed in to load its native model picker.
- Node.js 22.15.0+ in `/opt/homebrew/bin`, `/usr/local/bin`, or `/usr/bin`.
  The Homebrew cask installs Node.js as a dependency. For a DMG installation,
  [install Node.js](https://nodejs.org/en/download) separately.
- A [supported provider](docs/CONFIGURATION.md#supported-provider-kinds) with
  an available model. Ollama text chat requires Ollama 0.18.1 or newer.

## Install

### With Homebrew

On a [Mac supported by Homebrew](https://docs.brew.sh/Installation#macos-requirements),
install from the PickerMux project tap:

```bash
brew tap patrickschiller/pickermux https://github.com/patrickschiller/pickermux.git
brew install --cask patrickschiller/pickermux/pickermux
```

The cask installs the signed and notarized `PickerMux.app` into **Applications**.
If you installed the identical app bundle from the release DMG, add
`--adopt` to the install command. Open PickerMux from Applications and follow
the setup below.

### From the DMG

Open the DMG, drag **PickerMux.app** to **Applications**, then eject the image
and open PickerMux from Applications.

### Set up PickerMux in Codex

1. Start your local provider, make the models available, and fully quit Codex
   with **Command-Q**.
2. Open the PickerMux menu, choose **Config… → Local provider**, and select
   **Ollama** or **LM Studio**. Check the **Loopback port**. For Ollama, enter
   each exact **Model tag** and its supported **Context tokens**.
3. Choose **Review & use Ollama…** or **Review & use LM Studio…** and confirm.
   When setup finishes, reopen Codex and select a provider model in the picker.

For the default LM Studio preset, you can also turn on **Use PickerMux in
Codex** directly. LM Studio setup may run live certification prompts and take
several minutes per model. Ollama tools are enabled through the separate
certification step below.
[Local provider presets](docs/CONFIGURATION.md#local-provider-presets).

### Run Ollama from the terminal

The Ollama CLI is sufficient. If the local server is already running through
Ollama Desktop, keep using it and skip the server command below.

On Macs supported by Homebrew's formula, install the CLI with `brew install
ollama`. Start the server in one terminal and leave it running.
[Homebrew Ollama formula](https://formulae.brew.sh/formula/ollama).

```bash
OLLAMA_HOST=127.0.0.1:11434 ollama serve
```

In a second terminal, use `ollama list` to find your exact installed model tag.
If you need a model for a first text chat, pull one before listing the tags.

```bash
ollama pull gemma3:4b
ollama list
```

Use the tag printed by `ollama list` in the PickerMux Ollama preset. When using
a custom port, point the CLI and PickerMux at the same loopback server.
[Ollama setup and CLI details](docs/CONFIGURATION.md#ollama).

## Watch Ollama progress and token usage

Open the PickerMux menu during a request to see **Ollama activity**.

| In the menu | What you see |
| --- | --- |
| **Ollama activity** | The latest active request's phase and elapsed time, including **Preparing**, **Thinking**, **Responding**, or **Preparing a tool call**. |
| **Live output** | Estimated output tokens and average tokens per second once enough streamed text arrives. The `≈` marks estimates based on streamed answer and thinking text. |
| **Show thinking** | Opens a separate window for new thinking text. It stays open when you dismiss the menu. Closing the window or turning off the switch stops the display. |
| **Token usage** | Input and output bars with exact provider-reported counts for **Last model request** and **Since reset**. Once a request finishes, **Output speed** uses Ollama's reported generation time. LM Studio's **Request rate** uses the full request duration. |

The picker offers the thinking controls supported by your Ollama model. On
models with a simple thinking switch, **High** is labelled **Thinking on
(Ollama)**. **Show thinking** controls the display. Its text clears at the end of
each request and the window can stay open for the next one.
Token counts survive restarts and backend upgrades. **Config → Token usage →
Reset accumulated counts…** clears the accumulated counts and keeps the latest
request.

Live activity requires version 0.52.0 or newer in both the app and installed
backend.
[Live activity details](docs/MACOS_COMPANION.md#live-ollama-activity) ·
[Token usage details](docs/MACOS_COMPANION.md#token-usage) ·
[Ollama reasoning settings](docs/CONFIGURATION.md#ollama-reasoning-settings).

## Switch providers and refresh models

For an eligible local setup, keep the target server running, quit Codex
with **Command-Q**, and select the other provider in **Config → Local
provider**. Review the port and model settings, confirm, and reopen Codex.
PickerMux remembers both presets and publishes the applied preset alongside
native models. Use a [custom CLI configuration](docs/CONFIGURATION.md#provider-configuration-changes)
to publish multiple external providers.

After changing the models or their settings on the active server, quit Codex,
choose **Refresh picker**, then reopen Codex to load the updated catalog.

## Enable tools for Ollama

Direct tools require Ollama 0.40.18 or newer and a tool-capable local model
that passes PickerMux certification. Keep Ollama running, quit Codex, and
choose **Certify models…** directly in the PickerMux menu. Reopen Codex
after certification and select the exact certified model. Certification
checks tool calls and their results at every reasoning level offered for the
model. Codex controls tool execution and approvals.

With PickerMux 0.56.0, short text questions can start without a large
optional tool list. This saves the model from processing thousands of
tokens of tool definitions for a simple answer. If the model requests
tools, PickerMux checks certification again and resends the original
request with all its tools. This can add a generation step for tool tasks.
Existing Direct certifications still work when their bindings match.

PickerMux asks Ollama to finish the response after one tool call and wait
for its result. If it sends several optional calls, Codex receives the first
only after PickerMux validates the complete response. When tools are
optional and Ollama picks a function outside the current tool list,
PickerMux can retry generation once before Codex receives visible output.
For eligible streams, it holds up to 64 KiB of answer text while it
validates the reply. The PickerMux Thinking window stays live.
If the retry fails, Codex receives a diagnostic code. Installations
upgrading from before 0.52.2 need to run Ollama certification again.
Supported Codex context compaction summarizes long chats with the same
Direct-certified Ollama model. PickerMux can retry once when the summary
reaches its output limit and the model has a larger summary budget. An Ollama
chat can also continue after Codex passes it a task from another chat. To
switch a compacted chat to another model, start a new chat with a brief handoff.
When automatic approval review is enabled, Codex's native reviewer receives
the authenticated Ollama summary as untrusted context for its decision.
[Ollama tool certification](docs/CONFIGURATION.md#ollama-tool-certification) ·
[Ollama context compaction](docs/CONFIGURATION.md#ollama-context-compaction) ·
[Ollama response errors](docs/TROUBLESHOOTING.md#an-ollama-request-fails-while-generating).

## Attach screenshots to an Ollama chat

With an updated PickerMux app and backend, use a vision model on Ollama
0.40.18 or newer. Fully quit Codex and choose **Certify models…** in the
PickerMux menu. After the image check passes, reopen Codex, select that model,
and attach your PNG, JPEG, or WebP screenshot in the message composer. Image
support is checked independently of tool calling, so models that support
text and images can use it even without tools.
[Ollama image attachments](docs/CONFIGURATION.md#ollama-image-attachments).

## Update or recover an installation

1. Quit PickerMux. Run `brew upgrade --cask patrickschiller/pickermux/pickermux`
   for a Homebrew installation, or replace the app in Applications from the new
   DMG. Reopen PickerMux.
2. Fully quit Codex. Review the offered backend upgrade or choose **Config →
   Update installed backend…**. Confirm to update while retaining provider
   settings.
3. Check the separate **App** and **Backend** versions in Config. Reopen Codex
   after the upgrade finishes.

When switching from an older active local setup, confirming the new preset
can upgrade the backend and switch providers in one operation. For a paused
or conflicting setup, follow the recovery flow that matches the state shown
in Config.
[Paused local-provider setup](docs/TROUBLESHOOTING.md#restore-a-paused-local-provider-setup) ·
[Codex settings changed while PickerMux was off](docs/TROUBLESHOOTING.md#codex-settings-changed-while-pickermux-was-off) ·
[Installation and upgrades](docs/TECHNICAL_GUIDE.md#installation-and-upgrades).

**Config** also contains installation checks, update checks, and **Full
refresh…** for Codex update recovery. It asks for confirmation before its
two graceful Codex quits and recovery sequence.

## Optional providers and voice

Custom local or remote Responses providers use explicit model allowlists and
provider credentials. The experimental Apple-silicon MLX adapter supports
immutable model profiles and certified Kolibri function calls with a separate
runtime. Kolibri's roughly 41 GiB model targets Macs with at least 64 GB
unified memory. [Provider and MLX setup](docs/CONFIGURATION.md#kolibri-mlx-provider).

Experimental native voice requires Codex account access. Audio and conversation
context go to OpenAI even when a local model handles delegated tasks.
[Voice setup and limits](docs/TECHNICAL_GUIDE.md#gpt-live-voice-and-local-tasks).

## Switch off or remove

Turn **Use PickerMux in Codex** off, then fully quit and reopen Codex to restore
its native picker while retaining PickerMux for later use.

For complete removal, quit Codex and choose **Config → Remove PickerMux
completely…**. Review deletion of the CLI, managed data, verified backups, and
registered provider credentials. Afterwards, quit PickerMux and move its app
to the Trash or use `brew uninstall --cask patrickschiller/pickermux/pickermux`
for a Homebrew installation. Codex sign-in, chats, projects, and unrelated
settings are retained. An old chat that keeps reconnecting may need
[native-provider recovery](docs/TROUBLESHOOTING.md#reconnecting-in-an-old-chat-after-deactivation-or-uninstall).

## Help and contribute

The private loopback bridge resolves exact model routes and keeps native Codex
credentials isolated from external providers. Tool grants require model-bound
certification. Lifecycle changes validate ownership and support rollback.

- [Ollama models or output speed are missing](docs/TROUBLESHOOTING.md#ollama-models-or-output-speed-are-missing)
- [Ollama live activity or thinking is missing](docs/TROUBLESHOOTING.md#ollama-live-activity-or-thinking-is-missing)
- [Ollama request compatibility](docs/TROUBLESHOOTING.md#pickermux-rejects-an-ollama-request-before-generation)
- [Ollama follow-up troubleshooting](docs/TROUBLESHOOTING.md#ollama-follow-up-turns-fail)
- [HTTP 413 in a long chat](docs/TROUBLESHOOTING.md#long-codex-chat-fails-with-http-413)
- [LM Studio troubleshooting](docs/TROUBLESHOOTING.md#lm-studio-immediately-reports-invalid-type-for-input) and [approval troubleshooting](docs/TROUBLESHOOTING.md#automatic-approval-fails-with-http-502-after-the-0401-upgrade)

[Troubleshooting](docs/TROUBLESHOOTING.md) ·
[Technical guide and CLI](docs/TECHNICAL_GUIDE.md) ·
[Configuration](docs/CONFIGURATION.md) · [Companion app](docs/MACOS_COMPANION.md) ·
[Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md)

[Report a bug or request a feature](https://github.com/patrickschiller/pickermux/issues/new/choose).
Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
Contributors need macOS and Node.js 22.15.0+ and can use `npm run verify`
and the Swift tests. See [CONTRIBUTING.md](CONTRIBUTING.md),
[AGENTS.md](AGENTS.md), and the [changelog](CHANGELOG.md).
PickerMux uses the [MIT License](LICENSE).
