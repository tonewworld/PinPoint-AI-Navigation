# Pinpoint privacy and data handling

## Local work

Pinpoint activates for supported languages in trusted, filesystem-backed workspaces. Opening a document does not create an index or send code. On a navigation request it can read the current buffer, modified editors and relevant source files in the same workspace folder. It invokes ripgrep with argument arrays and loads bundled parsers in a disposable worker. Project build scripts, packages and compiler plugins are never evaluated by the parser.

A request preview is a read-only virtual document. It shows the data that a fresh query would prepare before consulting past decisions. Close it to drop Pinpoint's copy. Reviewing a request can expose code on your screen.

## External services

Choosing Magpie may contact the gateway's model-list endpoint. This operation sends no source. Before a model query sends snippets, you can decline, preview, approve once or remember approval for the folder and service/model profile. A saved approval also applies to future searches, changed code and project rules in that folder. Use **Reset Model Permissions** to revoke it. Review project settings before trusting shared workspaces.

A model query includes language, operation, symbol, relative source labels, bounded import and context lines, a marked cursor line, candidate snippets and matching user rules. Secrets written in source code or comments may be included. Pinpoint cannot detect every secret. Only approve a service and source set you are allowed to use. Exclude sensitive directories, including any vendored sources. Third-party fees and retention policies are controlled by the service operator.

HTTP connections use HTTPS or local loopback HTTP. Redirects are refused. Keys are stored in VS Code SecretStorage and scoped to the exact service endpoint. A local relay can forward data externally. Codex CLI uses its own sign-in. Pinpoint runs it with a temporary working directory, read-only sandbox and tools disabled. Treat any custom executable path as trusted. Pinpoint does not control logs or retention by external programs.

## Storage and deletion

- The extension sends no analytics or telemetry. The local output channel contains query timings, counts, language and decision information. It omits source, file paths and prompts.
- Workspace storage contains bounded decision fingerprints with candidate IDs, plus separate hover records containing relative target paths, coordinates and fingerprints. No code or comments are persisted in these cache files. The in-memory hot cache includes local locations. Decision and hover caches are limited to 256 KiB and 128 KiB respectively.
- The default retention window is 30 days. Expiration is checked on use and during cache maintenance. Hover access does not extend retention. Disable caching in settings to stop reusing results. Use **Clear Workspace Cache** to remove existing data.
- Project rules are saved in workspace or folder settings. Those files may be shared by your version control system. Edit them directly to delete rules.
- Model permissions are stored in workspace state. Clearing the cache does not reset permissions or delete API keys. Use the independent reset and deletion commands.
