# Reproducible checks

Use Node.js 22.18+ or 24 with npm, Python 3.9+ and ripgrep. Development installs use a lockfile and disable dependency lifecycle scripts. The shipped VSIX contains WebAssembly grammars directly and has no production npm dependency installation step.

## Local quality checks

```sh
npm ci
npm run check
npm test
npm run benchmark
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

The second command tests an extracted VSIX outside the checkout. Both scripts run a first session with a loopback mock and a second session with the server stopped. They fail if a hidden window takes focus. They exercise commands and service callbacks, not physical mouse or keyboard events.

## Optional live model check

Use this command only if your local Magpie gateway is configured to handle the public examples. It sends source from `test/examples.cjs` to the selected model and may cost money. It runs without VS Code and does not consult your workspace or extension secrets.

```sh
npm run benchmark -- --live-magpie YOUR_FULL_MODEL_ID
```

The benchmark builds seven isolated temporary folders. Each contains two competing definitions plus a caller. It looks up a definition and the complete reference set for each language. The oracle compares file names, rows and UTF-16 columns. A low-confidence picker is not counted as a correct automatic result. Warm measurements time only the in-memory engine, excluding editor activation, displaying results and filesystem verification.

## Recorded development experiment

On macOS arm64 with Node.js 24 and a Magpie DeepSeek Flash route, the initial version returned the exact automatic result for 13 of 14 queries. The failed C query selected a header declaration over the implementation. The C driver now recognizes exact declaration/implementation pairs and excludes unrelated file-local static functions. The next run matched all 14 expected sets. The median provider time in that run was about 805 ms, with a range of 628–1476 ms. These are tiny developer-written fixtures used during implementation. They are neither held-out data nor an estimate of accuracy in other codebases.

The memory script measures an isolated Node process. It samples the parser's RSS at the end of a second scan for each language, then checks that the last parser PID is gone after the idle timeout. The separate-process design sampled approximately 48–74 MiB of parser RSS on the examples. The caller's high-water RSS was about 54 MiB including Node. These samples do not establish the maximum possible memory cost or the exact incremental cost inside a shared VS Code host.

## Before distributing a release

- Verify a clean installation using only the lockfile. Run the offline suite, package verification, hidden host tests and any applicable native-platform tests.
- In an interactive test environment check the actual modifier key, Cmd/Ctrl+Enter, F12 opt-in, keyboard cancellation and reference list single-click preview versus double-click open. Repeat with a second definition provider enabled.
- Confirm publisher identity, name availability, license, support contact and public repository URL. Set the repository field once the destination exists. Verify that publisher credentials are stored outside the checkout.
- Verify the release notes and VSIX SHA-256 against the intended build. Publishing and remote pushes are separate explicit operations.
