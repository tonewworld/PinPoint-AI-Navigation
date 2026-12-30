# Pinpoint · AI Code Navigation

Jump from a call to its definition. Run the same command on a declaration to see its uses. Pinpoint inspects source files when you ask, without maintaining a workspace index or a language server.

Pinpoint supports **Lua, Python, C#, JavaScript, TypeScript, C and C++**, including JSX and TSX. It runs in VS Code desktop workspaces with local files and in compatible remote extension hosts. It leaves highlighting, completion, debugging and refactoring to your existing tools.

## Start here

1. Install the VSIX using **Extensions → Install from VSIX…** in VS Code 1.100 or newer. Open a trusted folder.
2. Place the caret on a local variable or parameter. Press **Cmd+Enter** on macOS or **Ctrl+Enter** on Windows and Linux. Local bindings work without credentials.
3. For ambiguous queries, run **Pinpoint: Choose Provider and Model**. Your first outbound query asks for permission. Choose **Preview Only** to inspect the actual request data before deciding.

Try it with a file named `sample.py`.

```python
def increment(count):
    return count + 1
```

Start on the first `count` for its reference list, then on the second for its definition. On a declaration, even a single reference opens in the native reference view. Select an entry to preview it. Open it with Enter or a double-click.

## Control the editor integration

| Command or setting | Behavior |
| --- | --- |
| Smart Jump | Find uses at a declaration, otherwise go to the definition |
| Go to Definition / Find References | Choose a specific direction from the editor's Pinpoint menu |
| Select Languages | Enable only the languages you use |
| Select Languages for Modifier + Click | Opt individual languages into the native definition provider. Lua is the default |
| `pinpoint.smartShortcut` | Turn off the default Ctrl/Cmd+Enter shortcut to keep VS Code's Insert Line Below |
| `pinpoint.useF12` | Bind F12 and Shift+F12 to Pinpoint. Off by default |
| Preview Request and Project Rules | Inspect the model input that a fresh query would prepare, without sending or caching it |
| Show Timings / Show Cache Usage | Check elapsed time, candidate counts, truncation and cache usage |
| Reset Model Permissions / Clear Workspace Cache | Revoke remembered approvals or delete cached results |

All commands are available under **Pinpoint** in the command palette. Use **Edit Keyboard Shortcuts** to rebind them. When the original Lua Pinpoint is enabled, Pinpoint gives it priority by default. Disable the older extension before switching Lua to this extension. It has independent settings, secrets and caches.

VS Code can merge results from other providers. Leave modifier-click disabled for languages where another extension already handles definitions. Modifier-click follows the editor's multi-cursor modifier. Cached hover shows previously verified signatures and adjacent comments. A normal hover never launches a search or model request.

## Model connections

| Provider | Configuration |
| --- | --- |
| Magpie | The default loopback URL is `http://127.0.0.1:3425/v1`. Choose the full model ID from the gateway list, including any route prefix |
| OpenAI compatible | Supply a base URL including the API version and a model that supports JSON over Chat Completions |
| DeepSeek | Uses the official Chat Completions endpoint. Set a key in Pinpoint. The Flash preset disables thinking |
| Codex CLI | Sign in to a compatible CLI locally and choose an available model. Use an absolute `pinpoint.codexPath` if necessary |

Use **Set API Key** and **Delete API Key** for the selected endpoint. Keys are stored in VS Code SecretStorage. HTTPS is required outside loopback. Local gateways can forward requests to third parties. A query can incur provider charges. Pinpoint never asks a model to edit files or run tools. The model can only select numbered local candidates. The default auto-jump threshold is 85/100. Lower scores and incomplete definition searches require a choice.

## Project semantics

Run **Configure Project Semantics** to add a language-specific rule or edit workspace settings. For example, this rule supplies a convention only when a TypeScript caller uses the corresponding receiver.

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
      "prompt": "Within {feature}, currentCanvas is a Canvas instance. Resolve {symbol} on Canvas."
    }
  ]
}
```

Paths are relative to a configured source root. Each segment may contain one wildcard or one capture. A single `**` spans directories. Combine `file`, `symbols`, `line`, `receiver`, `context` and `candidates` as filters. All specified filters must match and any entry in a list is enough. A line filter with `{symbol}` anchors that exact occurrence. Prompts can use `{symbol}`, `{stem}` and named path captures. Omitting `languages` lets the rule apply across languages. Use `stop` to stop matching after a hit.

Up to 32 rules are accepted. Each request includes the first two distinct matching prompts, up to 768 characters each. Rules stay out of the system instructions. Keep credentials and confidential facts out of prompts and shared settings.

## Scope, latency and limits

The current file and unsaved edits take priority. Pinpoint uses a short-lived child process for lexical analysis and bundled Tree-sitter WebAssembly grammars. It terminates the parser process after 15 seconds of inactivity. For nonlocal names, ripgrep selects matching files in the initiating workspace folder. VS Code's bundled binary is preferred. Set `pinpoint.ripgrepPath` if automatic detection fails.

- Set `pinpoint.sourceRoots` to relative directories such as `["src", "lib"]`. The default covers the current folder. `pinpoint.exclude` lists literal subdirectories relative to each root. Hidden files, symlinks, common build and dependency directories and selected generated files are skipped.
- Searches use up to 160 additional files by default, 2 MiB per file and 16 MiB of additional source. The definition shortlist holds up to 40 positions. References keep proven matches independently and send up to three batches of 80 ambiguous positions by default. Change `pinpoint.maxFiles` or `pinpoint.maxBatches` to adjust the tradeoff. A budget limit is indicated in the status bar. Oversized unsaved edits are skipped without reverting to the disk copy.
- Decision caching is workspace-local. Up to 96 recent results are held in memory. Up to 512 decisions and 256 hover records are stored on disk with separate byte limits. The default expiry is 30 days. After a restart the local candidate set is rechecked before a stored decision can be reused.
- Parsing is syntactic. Dynamic dispatch, complex imports, overloads, reflection, macros, conditional compilation, generated code and partial types may lead to missing or incorrect results. A model score is a hint. Check critical changes using your compiler and tests.
- JS and TS can search each other, as can C and C++ files. Automatic bridges between unrelated runtimes, such as Lua calling C#, are outside this version.

## Privacy

No telemetry is collected by Pinpoint. Local navigation does not send code. When you grant permission, the selected provider receives bounded source snippets, relevant imports, relative paths, symbol information and matching project rules. These may contain sensitive information. Limit your search roots and review the request before granting access. Folder approvals are tied to the selected model and service. The included PRIVACY.md describes storage and controls.

## Reproducing the sample results

The repository includes seven small projects with competing same-name definitions and two expected uses. The initial Magpie Flash run matched 13 of 14 queries. After handling matching C prototypes and file-local functions, a repeat run matched all 14. Median model time on that repeat was about 805 ms. These are small development examples. Accuracy and latency in larger projects depend on the code and model. See the validation guide for the method, limitations and opt-in live command.

## Development

Use Node.js 22.18+ or 24, npm and ripgrep. Run `npm ci`, `npm test` and `npm run package`. The resulting VSIX and SHA-256 checksum are in `dist/`. The repository also contains README.zh-CN.md, architecture, validation and release guides.

Pinpoint is distributed under the MIT license. Bundled parser licenses are in `out/runtime/ThirdPartyNotices.txt` inside the extension.
