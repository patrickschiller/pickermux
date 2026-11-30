# PickerMux

[![CI](https://github.com/patrickschiller/pickermux/actions/workflows/ci.yml/badge.svg)](https://github.com/patrickschiller/pickermux/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Platform: macOS 13+](https://img.shields.io/badge/platform-macOS%2013%2B-lightgrey.svg)](#requirements)

**Local and remote models in Codex Desktop, controlled from your menu bar.**

PickerMux adds compatible provider models alongside your native Codex models.
The macOS app installs the integration, refreshes the picker, and guides
recovery after Codex updates. LM Studio is the default provider.

**[Download PickerMux for macOS](https://github.com/patrickschiller/pickermux/releases/latest/download/PickerMux-macos-universal.dmg)**
— one signed and notarized DMG for Apple silicon and Intel.

<table>
  <tr>
    <td width="50%" align="center"><strong>Menu-bar companion</strong></td>
    <td width="50%" align="center"><strong>Codex model picker</strong></td>
  </tr>
  <tr>
    <td valign="top"><img src="assets/screenshots/pickermux-companion.png" alt="PickerMux 0.30.0 menu preview with LM Studio token totals, Refresh picker, Open Codex and Config" width="320"></td>
    <td valign="top"><img src="assets/screenshots/pickermux-model-picker.png" alt="Codex model picker with namespaced external models alongside native models" width="440"></td>
  </tr>
</table>

*Left: PickerMux 0.30.0 preview with synthetic usage. Right: Codex picker screenshot.*

[![36-second English explainer of routing and certified tools, with synthetic examples and no audio](assets/demo/pickermux-explainer-en.gif)](assets/demo/pickermux-explainer-en.mp4)

[Download the explainer MP4](assets/demo/pickermux-explainer-en.mp4) ·
[Media details](assets/demo/README.md)

PickerMux is an unofficial community project, unaffiliated with OpenAI, Codex,
or LM Studio.

## Requirements

- macOS 13+ on Apple silicon or Intel.
- Codex Desktop, opened once while signed in to load its native model picker.
- Node.js 22.15.0+ in `/opt/homebrew/bin`, `/usr/local/bin`, or `/usr/bin`.
  [Install Node.js](https://nodejs.org/en/download) separately.
- A [supported provider](docs/CONFIGURATION.md#supported-provider-kinds) with
  an available model. For LM Studio, start its server and load at least one
  LLM. For Ollama, run the local server from the desktop app or the CLI with
  a local model installed.

## Install

1. Open the DMG and drag **PickerMux.app** to **Applications**.
2. Eject the image and open PickerMux from Applications.
3. Fully quit Codex with **Command-Q** and keep your provider models available.
4. Turn on **Use PickerMux in Codex** for the default LM Studio setup. To
   start with Ollama, choose it under **Config → Local provider**.
5. Wait for setup, reopen Codex, and select a provider model.

Enabling the switch authorizes installation and live certification prompts.
Allow several minutes per model. Tools become available only after the exact
model configuration passes certification.

For an update, quit PickerMux, replace its app from the new DMG, and reopen it.
Then fully quit Codex and confirm the offered backend upgrade, or use
**Config → Update installed backend…**. App and backend versions are separate;
the backend upgrade preserves provider settings.

To switch from an older active local setup, use **Config → Local provider**
in the new app. Confirming the preset can update the backend and publish the
new provider in the same operation. Keep the selected server running.

PickerMux 0.50.1 can also offer a provider review for a verified paused setup
whose historical provider table and installed backend are missing. With
Codex fully closed, keep the target server running and review the preset
under **Config → Local provider**.
[Paused local-provider setup recovery](docs/TROUBLESHOOTING.md#restore-a-paused-local-provider-setup).

If Codex settings changed while PickerMux was off and the older backend
reports an integration conflict, use **Config → Update installed backend…**
in the new app with Codex fully closed. Review which native picker settings
PickerMux will manage again, then confirm to update and re-enable it. See the
[reactivation troubleshooting guide](docs/TROUBLESHOOTING.md#codex-settings-changed-while-pickermux-was-off).

If an earlier setup has no external providers, **Config → Enable LM Studio
models…** offers a reviewed migration. Keep Codex closed and an LM Studio model
loaded. Existing external-provider configurations are never replaced by this
action. See [upgrade details](docs/TECHNICAL_GUIDE.md#installation-and-upgrades).

## Everyday use

Load the models you want, fully quit Codex, choose **Refresh picker**, and reopen
Codex. Models appear in Codex's picker; the PickerMux menu shows provider usage.
New models need **Certify models…** before using tools.

For `Decoded request body is too large` in a long chat, install a backend
that includes the larger decoded Responses limit, then retry the turn.
[HTTP 413 troubleshooting](docs/TROUBLESHOOTING.md#long-codex-chat-fails-with-http-413).

If LM Studio immediately returns `Invalid type for 'input'` after a Codex
update, upgrade the app and installed backend to 0.41.2 or newer, choose **Refresh
picker** with Codex closed, then reopen Codex and retry the turn.
[LM Studio input troubleshooting](docs/TROUBLESHOOTING.md#lm-studio-immediately-reports-invalid-type-for-input).

Certified models receive guidance for sandbox-related command failures, including
macOS Simulator connections. They can request the specific command through
Codex's approval flow when permitted. Individual approvals may still be needed;
PickerMux does not change execution permissions. After a backend upgrade,
refresh the picker and fully quit and reopen Codex to load updated guidance.

Automatic Codex Guardian reviews also work with PickerMux's compacted LM Studio
history. Recognized native reviews receive the authenticated summary as untrusted
context; Codex still decides approval. This review context goes to OpenAI when
automatic review is enabled, even with a local task model.
Known native metadata and timing events in a completed review stream are retained.
Response-validation failures and stream interruptions in projected reviews
include a fixed `REVIEW_*` diagnostic marker in the public error.
This changes diagnostics only; it does not relax approval or response checks.
See [approval troubleshooting](docs/TROUBLESHOOTING.md#automatic-approval-fails-with-http-502-after-the-0401-upgrade).

Since 0.40.1, the LM Studio adapter removes native encrypted-output replay requests, including
Codex's newer `output.encrypted_content` selector, before provider validation.
This prevents the immediate `Invalid enum value` failure without a Codex setting
change. Existing matching certifications and compacted history remain valid.

The revised LM Studio certification checks tool-result continuation with the
full conversation, uses numbered records for its long-context test, and allows
more output tokens when discovered metadata requires reasoning. After upgrading
to that backend revision, existing LM Studio models need a fresh certification.
See
[certification troubleshooting](docs/TROUBLESHOOTING.md#lm-studio-certification-returns-only-reasoning-or-the-wrong-answer).
If optional tool search is unreliable, the CLI's `--direct-only` certification
option retains Direct tools after a complete base pass.

Tool certification does not test automatic context compaction. Its separate
summary budget allows more room for mandatory reasoning, and a failed summary
preserves the prior history. Summary guidance asks the model to retain the
active task and exact answer-format constraints. These compaction fixes leave
matching certifications valid. Larger reasoning allowances can take longer;
summary quality still depends on the model. See [compaction troubleshooting](docs/TROUBLESHOOTING.md#lm-studio-context-compaction-fails-with-http-502).

**Config…** contains status and installation checks, installation details,
updates, startup preferences, notifications, token reset, and **Full refresh…**.
A full refresh asks for confirmation before its two graceful Codex quits and
recovery sequence. Unavailable actions explain their prerequisites. After a
Codex update, follow the offered repair guidance.

**Token usage** shows input and output proportions and exact counts for
**Last model request** and **Since reset**. Ollama’s **Output speed** measures
generation. LM Studio’s **Request rate** measures output tokens per second
across the full provider request. Counts survive restarts and backend
upgrades. **Config → Token usage → Reset accumulated counts…** clears the
accumulated totals and retains the latest request.
[Token details](docs/MACOS_COMPANION.md#token-usage).

**Ollama activity** follows the current request’s phase and elapsed time. The
live output count and speed are estimates. Turn on **Show thinking** to see
the text Ollama sends while the menu is open. Live activity requires PickerMux
0.52.0 or newer in both the app and the installed backend.
[Live Ollama activity](docs/MACOS_COMPANION.md#live-ollama-activity).

## Switch between LM Studio and Ollama

From PickerMux 0.50.0, fully quit Codex, open **Config → Local provider**, and
choose **LM Studio** or **Ollama**. Review the local port and, for Ollama,
enter the exact installed model tags and their context setting. Confirm the
change, reopen Codex, and select the model in the picker.

LM Studio uses `/v1/responses` on port 1234 by default. Ollama text chat uses
`/api/chat` on port 11434 by default. Ollama Desktop and `ollama serve` expose
the same local API. PickerMux remembers both provider presets and uses the
one you applied. Use a custom configuration for multiple external providers.
[Provider setup](docs/CONFIGURATION.md#local-provider-presets).

PickerMux 0.50.2 exposes the reasoning settings reported by each supported
Ollama model in the Codex picker. For an on/off model, **High** means
**Thinking on (Ollama)**.
[Ollama reasoning settings](docs/CONFIGURATION.md#ollama-reasoning-settings).

PickerMux 0.50.3 lets Ollama text chats continue when Codex adds context
from an open or selected Page. Type or paste into the chat any Page text
you want Ollama to use.
[Ollama follow-up troubleshooting](docs/TROUBLESHOOTING.md#ollama-follow-up-turns-fail).

PickerMux 0.51.0 supports Direct tools on eligible models from Ollama 0.40.18
or newer. Keep Ollama running and fully quit Codex. Choose **More actions →
Certify models…** in PickerMux, or certify the exact model by CLI. After a
pass, reopen Codex and select the certified model. Codex handles tool
execution and approvals.
[Ollama tool certification](docs/CONFIGURATION.md#ollama-tool-certification).

PickerMux 0.52.1 guides certified Ollama models to call tools one at a time
and wait for each result. Specific errors identify a rejected tool call or
incomplete stream. Existing matching Direct receipts remain usable.
[Ollama response errors](docs/TROUBLESHOOTING.md#an-ollama-request-fails-while-generating).

For HTTP 400 with `OLLAMA_REQUEST_UNSUPPORTED`, see the
[Ollama request compatibility guide](docs/TROUBLESHOOTING.md#pickermux-rejects-an-ollama-request-before-generation).

## Optional providers and voice

Custom local or remote Responses providers use explicit model allowlists and
provider credentials. The experimental Apple-silicon MLX adapter supports
immutable model profiles and certified Kolibri function calls; it requires
separate runtime setup. Kolibri's roughly 41 GiB model targets Macs with at
least 64 GB unified memory. Reasoning, media, and compaction are unsupported;
context changes require a new profile and certification.
[Provider and MLX setup](docs/CONFIGURATION.md#kolibri-mlx-provider).

Experimental native voice requires Codex account access. Audio and conversation
context go to OpenAI even when a local model handles delegated tasks.
[Voice setup and limits](docs/TECHNICAL_GUIDE.md#gpt-live-voice-and-local-tasks).

## Switch off or remove

Turn **Use PickerMux in Codex** off, then fully quit and reopen Codex to restore
its native picker while retaining PickerMux for later use.

For complete removal, quit Codex and choose **Config → Remove PickerMux
completely…**. Review deletion of the CLI, managed data, verified backups, and
registered provider credentials. Afterwards, quit PickerMux and move its app to
the Trash. Codex sign-in, chats, projects, and unrelated settings are retained.
An old chat that keeps reconnecting may need
[native-provider recovery](docs/TROUBLESHOOTING.md#reconnecting-in-an-old-chat-after-deactivation-or-uninstall).

## Help and contribute

The private loopback bridge resolves exact model routes and keeps native Codex
credentials isolated from external providers. Tool grants require model-bound
certification; lifecycle changes validate ownership and support rollback.

[Troubleshooting](docs/TROUBLESHOOTING.md) ·
[Technical guide and CLI](docs/TECHNICAL_GUIDE.md) ·
[Configuration](docs/CONFIGURATION.md) ·
[Companion app](docs/MACOS_COMPANION.md) ·
[Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md)

[Report a bug or request a feature](https://github.com/patrickschiller/pickermux/issues/new/choose).
Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
Contributors need macOS and Node.js 22.15.0+; run `npm run verify` and the Swift
tests. See [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md),
and the [changelog](CHANGELOG.md). PickerMux uses the [MIT License](LICENSE).
