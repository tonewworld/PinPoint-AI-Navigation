# Reproducible checks

Use Node.js 22.18+ or 24 with npm, Python 3.9+ and ripgrep. Development installs use a lockfile and disable dependency lifecycle scripts. The shipped VSIX contains WebAssembly grammars directly and has no production npm dependency installation step.

## Local quality checks

```sh
npm ci
npm run check
npm test
npm run benchmark
node scripts/benchmark-lua.mjs
npm run memory
npm run package
npm run verify
```

The default benchmark only prepares candidates. It fails if any expected target is absent. The unit tests check language and provider boundaries, comments, shadowing, module evidence, temporary buffers, batching, cancellation, malformed responses, cache isolation and path containment. The package verifier checks hashes, archive membership, manifests, runtime bytes and packaged notices.

The optional macOS host checks use the default installation of VS Code. These scripts verify hidden-window support before launch. Each run uses a temporary user profile, extension directory and multi-root workspace containing only public fixtures. Workspace trust checks are disabled on that temporary command line to allow automated fixture access. In a normal session Pinpoint requires a trusted folder.

```sh
npm run test:host
npm run test:vsix
```

The second command tests an extracted VSIX outside the checkout. Both scripts run a first session with a loopback mock and a second session with the server stopped. They fail if a hidden window takes focus. They exercise commands and service callbacks, including importing legacy settings twice, using an old command ID, jumping across workspace folders and revoking that scope. They do not generate physical mouse or keyboard events.

A separate macOS check on the installed 0.2.0 extension dispatched keyboard and mouse input to an isolated VS Code window. Cmd+Enter, Cmd+click and F12 reached the expected Lua definition. Shift+F12 showed references. One click kept the preview open and a double-click opened the source and closed the preview. This check covered VS Code 1.151.1 on macOS, not Windows or Linux.

## Lua navigation in VS Code

The README comparison asks a narrow question. How much memory remains after following one Lua call in a large workspace, and how long does that jump take? Pinpoint provides navigation on demand. [EmmyLua](https://github.com/EmmyLua/VSCode-EmmyLua) also provides live diagnostics, completion and debugging. These measurements apply to the two configurations tested on one machine.

### Measurements

Each cell is a median over three fresh VS Code sessions, except repeat times, which pool ten jumps from each session. Memory is in MiB. A dash means the control opened the same editors directly and did no navigation lookup.

| Lua files | Setup | Before a jump | Just after | Idle | Idle range | Idle worker only | First jump | Repeat |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10,000 | Host control | 97.8 | 97.6 | 97.6 | 91.3–101.3 | 0.0 | — | — |
| 10,000 | Pinpoint | 90.3 | 106.0 | 91.9 | 91.3–103.9 | 0.0 | 620.7 ms | 12.4 ms |
| 10,000 | EmmyLua | 848.5 | 846.9 | 840.8 | 687.5–843.1 | 680.9 | 96.1 ms | 8.5 ms |

The control runs the same test driver and built-in VS Code extensions without either navigation extension. Host memory varies across processes, so the control can be larger than a Pinpoint run. We report the measured totals without subtracting this baseline. The worker column is **part of** the idle total. Zero means the Pinpoint parser had exited or the control had no navigation worker.

For 10,000 files, subtracting Pinpoint's idle median from EmmyLua's gives **749 MiB**. Dividing that difference by the EmmyLua median gives **89%**. Calculations use the unrounded byte counts. First jumps on the 10,000-file project ranged from 340.4–1371.5 ms with Pinpoint and 73.2–192.1 ms with EmmyLua. The first jump favored EmmyLua after it had time to index. Repeating an identical query is favorable to Pinpoint's cache. A different symbol or edited file may trigger another search. OS file caches were not cleared, and other activity on the machine can affect timings. Model latency, editor startup, indexing time and peak memory are outside this comparison.

### What ran

- Apple M2 with 8 GB of memory, macOS 27.3.1 (arm64), VS Code 1.151.1, Pinpoint 0.2.0 and [EmmyLua 0.9.41](https://marketplace.visualstudio.com/items?itemName=tangzx.emmylua) with its bundled Rust server `emmylua_ls 0.25.1`.
- The [runner](../scripts/compare-lua.mjs) creates a synthetic project with 10,000 Lua files (379,932 lines, 9,306,624 bytes). Two files contain the lookup. The others are generated modules, each with six short methods. The repeated structure and unique target keep the fixture deterministic. The fixture tests idle memory and navigation. Accuracy on ambiguous calls needs separate tests.
- Each session uses the hidden-window extension test host, a new profile and its own extension directory. The order rotates between EmmyLua, Pinpoint and the empty control. Other installed extensions, updates and experiments are disabled for the test. The runner points the test windows’ browser proxy setting at an unused loopback port to keep remote content out of startup. It leaves normal VS Code settings unchanged. A run fails if a test window receives focus.
- The [test](../scripts/compare-lua-host.cjs) opens `Main.lua`, activates the extension and waits about 20 seconds. Timing starts when the test sends each navigation command and stops when the editor reports the target file and line. This excludes the variable delay before the hidden window activates the extension. Both commands must land on line 2 of `Palette.lua`. Pinpoint uses `pinpoint.definition` and EmmyLua uses VS Code's `editor.action.revealDefinition`. The ten repeats start from the same call site. The test rejects an unexpected model request, truncated results or a missing memory-cache hit.
- The [macOS sampler](../scripts/macos-footprint.c) reads `ri_phys_footprint` via `proc_pid_rusage`. This accounts for [compressed memory as well as dirty pages](https://developer.apple.com/videos/play/wwdc2021/10180/?time=974). It differs from the resident set size (RSS) reported by the standalone Node test below. Each sample adds the test extension host and its dedicated parser or language server. It excludes the editor renderer, other VS Code processes, short-lived search tools and model services.
- For each session, take five samples 250 ms apart at 19–20 seconds after activation, 0.5–1.5 seconds after the jump sequence and 19–20 seconds after that sequence. Take each session's median of the combined values, then the median of those three medians. The range shows the smallest and largest session medians. The test checks that Pinpoint’s parser PID has exited after its 15-second idle timeout and that EmmyLua’s server is present at every sample.

### Reproduce or inspect the data

The [raw samples](benchmarks/lua-10000.json) include timings in milliseconds and memory in bytes. To recalculate the table on any supported Node.js installation, run this from the repository root.

```sh
node scripts/report-lua.mjs docs/benchmarks/lua-10000.json
```

To rerun the experiment, use macOS with Xcode Command Line Tools, the standard VS Code installation and Node.js 22.18+ or 24. The install command downloads the official EmmyLua extension into a temporary directory. The benchmark needs no API key or model. The hidden host checks use only generated files and disable workspace trust checks inside the disposable session.

```sh
npm ci
npm run package
npm run verify
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  code="/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
  "$code" --user-data-dir "$tmp/profile" --extensions-dir "$tmp/extensions" \
    --install-extension tangzx.emmylua@0.9.41
  node scripts/compare-lua.mjs "$tmp"/extensions/tangzx.emmylua-* 10000 3 > "$tmp/results.json"
  node scripts/report-lua.mjs "$tmp/results.json"
)
```

The recorded run used a temporary home directory for each session. To avoid macOS keychain prompts, the current runner keeps the normal home directory and requests in-memory secret storage in the test windows. The measurements predate that launcher adjustment.

The third argument sets the number of rounds. Each round starts three separate sessions and includes two 20-second waits in each session. The waits alone take six minutes for this configuration. Allow extra time for profile creation and editor startup. Avoid running other benchmarks at the same time.

## Optional live model check

Use this command only if your local Magpie gateway is configured to handle the public examples. It sends source from `test/examples.cjs` to the selected model and may cost money. It runs without VS Code and does not consult your workspace or extension secrets.

```sh
npm run benchmark -- --live-magpie YOUR_FULL_MODEL_ID
```

The benchmark builds seven isolated temporary folders. Each contains two competing definitions plus a caller. It looks up a definition and the complete reference set for each language. The oracle compares file names, rows and UTF-16 columns. A low-confidence picker is not counted as a correct automatic result. Warm measurements time only the in-memory engine, excluding editor activation, displaying results and filesystem verification.

The separate Lua convention check covers six synthetic queries. It checks data-model ownership, both dispatch directions and an injected service registration. The offline command checks candidate coverage. The optional command below sends only the synthetic examples in the script to Magpie and compares the selected file and line sets. It can incur provider charges.

```sh
node scripts/benchmark-lua.mjs --live-magpie YOUR_FULL_MODEL_ID
```

## Recorded development experiment

Version 0.2.0 matched all 14 labelled queries on a fresh Magpie Flash run. The 14 model requests had a median of 1,101 ms (655–2,188 ms). The median repeat lookup in the engine took 0.16 ms. This excludes the host checks described above. The separate README demo uses original sample files in an isolated VS Code profile, with edited timing, key prompts and a pointer overlay. The 11 ms figure there is one in-editor memory hit including the editor work. Performance will vary across machines and projects.

The separate Lua check also selected all six expected sets with the new templates. Both suites use small, developer-written cases. They do not estimate accuracy in other codebases. Earlier development included a failure where a C header was chosen instead of its implementation. The C driver now recognizes matching prototypes and implementation pairs.

The memory script measures an isolated Node process. It samples the parser's RSS at the end of a second scan for each language, then checks that the last parser PID is gone after the idle timeout. In the 0.2.0 run, the parser used about 42–57 MiB RSS across the seven examples, including 41.58 MiB for Lua. Its process exited after the idle period. The caller's high-water RSS was 52 MiB including Node. These samples do not establish the maximum possible memory cost or the exact incremental cost inside a shared VS Code host.

## Before distributing a release

- Verify a clean installation using only the lockfile. Run the offline suite, package verification, hidden host tests and any applicable native-platform tests.
- In an interactive test environment check the actual modifier key, Cmd/Ctrl+Enter, F12 opt-in, keyboard cancellation and reference list single-click preview versus double-click open. Repeat with a second definition provider enabled.
- Confirm publisher identity, name availability, license, support contact and public repository URL. Verify that publisher credentials are stored outside the checkout.
- Verify the release notes and VSIX SHA-256 against the intended build. Publishing and remote pushes are separate explicit operations.
