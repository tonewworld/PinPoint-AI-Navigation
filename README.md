<p align="center">
  <img src="resources/icon.png" width="76" alt="">
</p>
<h1 align="center">Pinpoint</h1>
<p align="center">
  English &nbsp;|&nbsp; <a href="https://github.com/tonewworld/PinPoint-AI-Navigation/blob/main/README.zh-CN.md"><strong>简体中文</strong></a>
</p>
<p align="center">
  <strong>One shortcut for definitions and references in VS Code.</strong><br>
  Jump on demand across seven languages. No background index or resident language server.
</p>
<p align="center">
  <a href="https://github.com/tonewworld/PinPoint-AI-Navigation/actions/workflows/ci.yml"><img src="https://github.com/tonewworld/PinPoint-AI-Navigation/actions/workflows/ci.yml/badge.svg" alt="Verify Pinpoint"></a>
  &nbsp; <a href="#install">Install</a> · <a href="#moving-from-lua-pinpoint">Migrate from Lua</a> · <a href="https://github.com/tonewworld/PinPoint-AI-Navigation/blob/main/PRIVACY.md">Privacy</a>
</p>

[![A Lua call jumps to its definition in a second folder, reveals two calls and cached documentation. Pinpoint then selects the correct C# Paint method and reuses the result.](docs/media/pinpoint-demo.gif)](https://github.com/tonewworld/PinPoint-AI-Navigation/raw/refs/heads/main/docs/media/pinpoint-demo.mp4)

<p align="center">
  <a href="https://github.com/tonewworld/PinPoint-AI-Navigation/raw/refs/heads/main/docs/media/pinpoint-demo.mp4"><strong>Watch or download the 22-second MP4</strong></a> · Lua and C# · Silent
</p>

Put the cursor on a call and press <kbd>⌘</kbd> <kbd>Enter</kbd> on macOS or <kbd>Ctrl</kbd> <kbd>Enter</kbd> on Windows and Linux. Press it again on the declaration to see who calls it. Click a reference to preview it, or double-click to open it.

Pinpoint resolves local bindings and proven links on your machine. For ambiguous matches, a model can choose from numbered candidates after you approve the request. Hovering over a cached symbol shows the signature and nearby comments without starting a search.

**Lua · Python · C# · JavaScript · TypeScript · C · C++** &nbsp; Includes JSX and TSX. Keep your existing tools for syntax highlighting, completion, refactoring and debugging.

## Install

Use VS Code 1.100+ with a trusted, filesystem-backed workspace. If you have the VSIX, run **Extensions: Install from VSIX…**. To build from source, use Node.js 22.18+ or 24 and npm.

```sh
git clone https://github.com/tonewworld/PinPoint-AI-Navigation.git
cd PinPoint-AI-Navigation
npm ci
npm run package
code --install-extension dist/pinpoint-ai-navigation-0.2.0.vsix
```

**Try it without a model.** Save this as `sample.py`. Start on the first `count` to see its use, then on the second to jump back.

```python
def increment(count):
    return count + 1
```

## Moving from Lua Pinpoint

1. In your usual workspace, run **Pinpoint: Import Lua Pinpoint Settings**. Review the destinations and confirm. You can run it again without duplicating the rules.
2. Disable the older extension and reload the window. While both are enabled, Lua Pinpoint handles Lua by default.
3. Run **Pinpoint: Preview Request and Project Rules** on an ambiguous call. Check the candidates and conventions before allowing a provider to see them.

The importer keeps existing Pinpoint values, merges rules at their original settings level and limits imported rules, search paths and F12 bindings to Lua. In a multi-root workspace it offers Lua search across folders. Existing Lua navigation command IDs continue to work when the old extension is absent. Original settings are left in place. Secrets, permissions and cached results stay separate.

## Choose a model

Run **Pinpoint: Choose Provider and Model**. The first outbound request offers a preview, one-time approval or remembered approval for the selected search roots and model service. You can revoke it with **Reset Model Permissions**.

| Provider | Setup |
| --- | --- |
| Magpie | Connect to `http://127.0.0.1:3425/v1` by default. Select the full ID from the gateway list, including its route prefix. |
| DeepSeek | Set a provider key. The Flash preset disables thinking. |
| OpenAI compatible | Supply the base URL including API version and a model that returns JSON over Chat Completions. |
| Codex CLI | Sign in locally and select a model. Set `pinpoint.codexPath` to an absolute path if needed. |

Keys live in VS Code SecretStorage. Use **Set API Key** or **Delete API Key** for the selected endpoint. HTTPS is required outside loopback. A local relay can forward code externally and provider fees may apply. A request may contain snippets, relative paths, imports, selected registration hints and matching rules. See [privacy and deletion controls](PRIVACY.md).

## Tune navigation

| Goal | Command or setting |
| --- | --- |
| Use just a few languages | **Select Languages** |
| Search another folder in the same workspace | **Choose Languages for Cross-Folder Search**. Defaults to the initiating folder only. |
| Use Ctrl/Cmd+click | **Select Languages for Modifier + Click**. Lua is on by default. Other providers can contribute results. |
| Use F12 and Shift+F12 | Set `pinpoint.f12Languages` to a list such as `["lua"]`, or `pinpoint.useF12` for all enabled languages. |
| Keep Insert Line Below | Disable `pinpoint.smartShortcut` and use **Edit Keyboard Shortcuts**. |
| Check a slow or incomplete lookup | **Show Timings**, **Show Cache Usage** or **Clear Workspace Cache**. Click the status bar during a query to cancel. |

### Project conventions

When the type of `currentCanvas` comes from a framework, give Pinpoint a narrow hint. Run **Configure Project Semantics** or edit workspace settings.

```json
{
  "pinpoint.projectSemantics": [
    {
      "name": "Canvas service",
      "languages": ["typescript", "typescriptreact"],
      "mode": "definition",
      "file": "src/{feature}/**/*",
      "symbols": ["paint"],
      "receiver": ["currentCanvas"],
      "prompt": "In {feature}, currentCanvas is a Canvas instance. Resolve {symbol} on Canvas."
    }
  ]
}
```

Paths are relative to the selected source root. Filters combine with AND, entries within a list with OR. Match a file, symbol, receiver, cursor line, surrounding context or candidate snippet. `{symbol}` anchors a line filter to the selected occurrence. A single `**` can span directories. Prompts support `{stem}` and path captures. Omit `languages` to share a rule. Use `stop` to stop matching.

For Lua model-method references, set `"profile": "dataModel"` on a matching rule. The resolver checks module and receiver together. Up to two distinct prompts of 768 characters each are selected per batch from 32 rules. Project text is data. Keep secrets out of shared settings.

<details>
<summary><strong>Search limits, caching and precision</strong></summary>

- Set `pinpoint.sourceRoots` and `pinpoint.exclude` per folder. For language-specific restrictions, see [path configuration](docs/ARCHITECTURE.md#workspace-scope). Hidden directories, symlinks, common build outputs and selected generated files are skipped.
- Pinpoint uses ripgrep and a parser that exits after 15 seconds idle. It checks unsaved edits first. The default budget covers 160 additional files, 2 MiB per file and 16 MiB of additional source. Oversized unsaved files are skipped.
- Definitions use up to 64 candidates. A suggested definition requires a choice if the search was incomplete or confidence is missing or below 85. References keep verified locations plus up to three batches of 80 ambiguous sites. Adjust `pinpoint.maxFiles` and `pinpoint.maxBatches` to trade search coverage for time and cost.
- A workspace keeps up to 96 hot results, 512 disk decisions and 256 hover records. The default expiry is 30 days. After restarting, Pinpoint rechecks candidates before reusing a disk decision.
- JS and TS share a search family, as do C and C++. Cross-folder search does not connect Lua to C# at runtime. Reflection, macros, dynamic dispatch, overloads and generated code can lead to incomplete or incorrect jumps.

</details>

## Verification

On the [seven public examples](test/examples.cjs), a Magpie Flash run matched **14 of 14** expected definitions and complete reference sets. The [six Lua convention cases](scripts/benchmark-lua.mjs) also matched the expected selections. These are small regression cases. The timings in the demo come from one edited recording using sample projects. Check [how to reproduce the results](docs/VALIDATION.md) before drawing conclusions about your codebase.

[Architecture](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
