/** UTF-16 offsets throughout. No VS Code, parser or filesystem handles cross this boundary. */
export type Mode = 'definition' | 'references';
export type Action = Mode | 'navigate';
export type Family = 'lua' | 'python' | 'csharp' | 'ecma' | 'native';
export interface LanguageSpec {
  readonly id: string;
  readonly family: Family;
  readonly label: string;
  readonly extensions: readonly string[];
  readonly grammar?: string;
  readonly context: RegExp;
  readonly version: number;
}

export interface Snapshot {
  file: string;
  text: string;
  language: string;
}
export interface Scan extends Snapshot {
  symbol: string;
  /** Only set for the document that initiated this query. */
  offset?: number;
}
export type Kind =
  | 'function'
  | 'method'
  | 'type'
  | 'variable'
  | 'field'
  | 'parameter'
  | 'prototype'
  | 'call'
  | 'read'
  | 'import'
  | 'dispatch';
export interface Occurrence {
  offset: number;
  definition: boolean;
  kind: Kind;
  /** Enclosing type/namespace for members and call sites. */
  owner?: string;
  receiver?: string;
  arity?: number;
  module?: string;
  exported?: boolean;
  signature?: string;
  partial?: boolean;
  /** Only for references already bound in the originating buffer. */
  verified?: boolean;
}
export interface Binding {
  declaration: number;
  uses: number[];
}
export interface Analysis {
  occurrences: Occurrence[];
  binding?: Binding;
  limited?: boolean;
}
export interface LanguageAdapter {
  analyze(input: Scan): Promise<Analysis>;
}
export interface Analyzer {
  analyze(input: Scan, signal: AbortSignal): Promise<Analysis>;
  dispose(): void;
}
export interface SearchScope {
  roots: string[];
  excluded: string[];
  /** Nested workspace folders are separate search boundaries. */
  boundaries?: string[];
  /** Directory names skipped at any depth, unlike explicit excluded paths. */
  ignored: string[];
}
export interface Query extends Scan, SearchScope {
  action: Action;
  offset: number;
  /** Null marks an over-budget edit. Never fall back to the stale disk version. */
  dirty: Map<string, string | null>;
  maxFiles: number;
  maxBatches: number;
  configStamp: string;
}
export interface Point {
  file: string;
  row: number;
  col: number;
  /** Original file fingerprint, never the file's contents. */
  hash: string;
}
export interface Candidate extends Point {
  occurrence: Occurrence;
  label: string;
  snippet: string;
  score: number;
}
export type Item = [id: number, path: string, snippet: string, facts: string];
export interface Payload {
  mode: Mode;
  symbol: string;
  language: string;
  file: string;
  top: string[];
  around: string[];
  target: string;
  candidates: Item[];
  projectConventions?: string;
  profile?: 'dataModel';
  evidence?: string[];
}
export interface Choice {
  ids: number[];
  confidence?: number;
}
export interface ModelProvider {
  readonly key: string;
  readonly label: string;
  choose(payload: Payload, signal: AbortSignal): Promise<Choice>;
}
export interface Outcome {
  mode: Mode;
  decision: 'local' | 'model' | 'manual' | 'empty';
  targets: Point[];
  declaration?: Point;
  /** Sites confirmed for cached hover, including uses of a local binding. */
  sites?: Point[];
  cache: 'off' | 'miss' | 'memory' | 'disk';
  stats: {
    scanned: number;
    total: number;
    confirmed: number;
    sent: number;
    batches: number;
    rules: number;
    partial: boolean;
    confidence?: number;
    searchMs: number;
    modelMs: number;
  };
}

/** Host-side evidence is independent of how syntax was produced. */
export interface Edge {
  declaration: Occurrence;
  use: Occurrence;
  from: import('./text').Source;
  to: import('./text').Source;
  name: string;
}
export interface SearchPattern {
  regex: string;
  /** Use a cheap necessary condition on dirty buffers. The adapter still verifies each hit. */
  includes: (text: string) => boolean;
}
export interface NavigationPolicy {
  confirm: (edge: Edge) => boolean;
  context: (input: Scan, origin: Occurrence, source: import('./text').Source) => string[];
  /** Remove provably redundant declarations without suppressing alternatives. */
  definitions?: (items: Candidate[]) => Candidate[];
  /** A conservative, adapter-owned prefilter. Never constructed from project rules. */
  definitionPattern?: (symbol: string) => SearchPattern;
  /** Optional metadata from related sources, collected within the normal query budget. */
  registrations?: (
    focus: Occurrence,
    source: import('./text').Source,
  ) =>
    | {
        pattern: SearchPattern;
        snippets: (doc: Snapshot) => string[];
      }
    | undefined;
  proofBudget?: number;
}
export type PolicyResolver = (language: string) => NavigationPolicy;
