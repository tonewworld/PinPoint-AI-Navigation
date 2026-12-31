# Extending Pinpoint

The extension has three independent boundaries for language analysis, search and model selection. TypeScript contracts live in `src/core/contracts.ts`. The host, a headless benchmark and tests all use the same planning and resolution code.

## Request lifecycle

1. `src/extension.ts` captures the current file version, caret and unsaved buffers. One abort controller owns the active query. A new command, cancellation or configuration change supersedes the previous request.
2. `src/core/engine.ts` checks a workspace-local hot cache. Its key includes language and adapter version, source fingerprints, dirty buffers, action, limits, roots, rule set, project metadata and model profile.
3. `src/core/plan.ts` asks an `Analyzer` about one identifier. A bound local is terminal even when its reference list is empty. No provider or workspace search is required. At a declaration Smart Jump selects references. At a use it selects a definition.
4. `FileSearch` in `src/core/workspace.ts` returns matching file names. The default implementation runs ripgrep without shell expansion. The planner applies family and directory filters, replaces modified files with editor contents and verifies real paths before reading.
5. The language-specific `NavigationPolicy` interprets evidence for each declaration/use pair. Independently verified references bypass all model batches. Ambiguous candidates are ranked and assigned per-batch integer IDs. Project conventions are matched against bounded snippets.
6. On a cold start the engine accepts a stored selection only when the new plan fingerprint matches. Otherwise it asks the host for permission, then invokes `ModelProvider.choose`. Responses cannot supply locations, commands or UI labels. Low-confidence definitions go to a picker. A changed candidate set invalidates a manual choice.
7. `src/host/verify.ts` rechecks source fingerprints and UTF-16 ranges. The editor presents native locations. A separate hover table records verified links using relative target paths and fingerprints.

No part of `src/core` imports VS Code, a provider SDK or a concrete language driver. The extension wires these boundaries together. The rules contract is declarative. A project cannot load arbitrary JavaScript into a worker through settings.

## Workspace scope

Local folders are isolated by default. Enable `pinpoint.crossFolderLanguages` per workspace to consider all local folders for selected languages. Each root gets a relative label such as `root1/`. The planner checks the initiating folder's project rules. The destination folder still controls its allowed source directories and exclusions. Nested folders are separate boundaries. A shared file count and byte budget limits the combined search.

For example, these **user settings** search only `scripts` for Lua in a workspace folder whose disk name is `client`. Other Lua folders keep their normal roots. C# can still see the rest of the client. Folder names are disk basenames, even when VS Code uses a custom display name.

```json
{
  "pinpoint.languagePaths": {
    "lua": {
      "sourceRoots": { "client": ["scripts"] },
      "exclude": ["generated"]
    }
  }
}
```

Paths are literal relative directories. Per-language roots intersect `pinpoint.sourceRoots`. Existing `pinpoint.exclude` restrictions remain in effect. Permission fingerprints include roots, exclusions, workspace boundaries and the provider profile. A change to these settings cancels active work and invalidates hot decisions. Hover checks scope again before reading a cached target.

## Lua compatibility

The importer reads explicit values at each VS Code settings level, validates rules, merges distinct Lua-only entries, and offers user-level compatibility bindings. It never treats a workspace setting as a machine preference. Writes are checked for conflicts and rolled back on failure when unchanged. Legacy settings remain intact.

An optional language policy supplies a conservative definition search pattern or registration lookup. Lua follows receiver aliases and looks up literal dependency IDs only for that receiver. Registration snippets are capped at eight, share the source budget, and affect ranking and request evidence only. They do not establish a binding. Rules with `profile: "dataModel"` select a separate packaged instruction file only for a Lua reference batch whose selected rules all have this profile. Both HTTP and CLI providers use the same static instruction selector.

## Add a language

Start with `src/core/languages.ts`. A `LanguageSpec` declares a VS Code ID, file extensions, family, context-line pattern, optional WASM grammar and an adapter version. Files in one family can be searched together. Decide explicitly whether the new language belongs in an existing family. Keep extensions disjoint unless there is a deliberate overlap such as C/C++ headers.

1. For a new grammar, pin the audited upstream npm package at a specific version and register only its WASM asset and license in `scripts/assets.mjs`. For a new family, extend the `Family` type. Keep grammar paths in the static catalog.
2. Implement a `Classifier` under `src/adapters/syntax/` and add its driver in the directory's `index.ts`. A classifier receives a Tree-sitter node for one spelling. Mark a declaration with `def`, attach a lexical interval with `span`, or attach receiver evidence to a member use. A driver may collect imports or refine bindings after the scan. A dedicated scanner can implement `LanguageAdapter.analyze` directly, as Lua does. Wire such scanners in `src/worker/entry.ts`.
3. Return UTF-16 offsets into the exact input string. Never return parser handles. An `Analysis` may contain a precise local binding, a list of non-local occurrences, or an explicit limit marker. Mark ambiguous uses as candidates. Exclude comments, ordinary string contents and unrelated locals.
4. Register a conservative evidence policy in `src/adapters/evidence.ts`. Evidence can confirm a specific edge, remove redundant forward declarations or add bounded receiver and import hints. A unique spelling by itself is insufficient. Return false when a binding depends on unresolved type information. Keep all expensive parsing inside the disposable parser process.
5. Add comment extraction if needed in `src/adapters/comments.ts`. Hover must continue to work without a parser or provider. Keep Markdown untrusted.
6. Update activation events, the language arrays in settings and the project-rule language enum in `package.json`. The manifest tests require these to agree with the catalog. Add English and Simplified Chinese labels for new controls.
7. Add shadowing and negative tests, a definition and references fixture with a same-name distractor, and a hidden host test. Bump the language's version when changing the meaning of a cached binding.

## Add a model service

For Chat Completions-compatible providers, use the configurable compatible endpoint first. A dedicated service is useful when the request contract, credentials or model list differ.

- Define the endpoint, service profile and cache/permission identity in `src/models/config.ts`. Include all settings that change routing or results. Keep secrets out of the identity and out of workspace configuration.
- Implement `ModelProvider` and construct it in `src/models/index.ts`. `choose(payload, signal)` returns IDs and optional confidence. Propagate cancellation, bound response bytes, block redirects and suppress service error bodies. Model inputs are untrusted data. Only package-owned instructions go into system messages.
- Expose user-only settings and a connection flow in `src/host/settings.ts`. Bind credentials to the exact endpoint via SecretStorage. Never move credentials from one endpoint to another automatically.
- Exercise the adapter using an in-memory fake, a loopback HTTP test or a local CLI double. CI requires no live model service. Increment the core cache version when changing the prompt protocol or candidate interpretation.

## Resource and correctness constraints

The parser process receives one file at a time over IPC, with a short environment allowlist. Switching families, cancellation and 15 seconds of inactivity release it. Only the child receives the optional V8 WASM tier controls. A runtime rejecting those options retries once without them. The child is a resource boundary and does not serve as a security sandbox.

The planner checks the current editor's workspace folder, configured roots and excluded paths. It reads up to 16 MiB of additional source and bounds the number of sites and files. It cannot build an entire project graph in this budget. Configuration metadata is used for cache isolation. The compiler's full conditional compilation, generated methods, project graph and dispatch rules are outside this syntactic model.

Disk decisions contain fingerprints, zero-based indices into a verified local shortlist and timestamps. Model IDs are one-based within each batch. Never substitute one numbering scheme for the other. Hover storage is separate so mouse movement cannot start a model request or refresh a decision's expiry.
