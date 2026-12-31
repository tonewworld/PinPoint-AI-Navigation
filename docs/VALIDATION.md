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
