import path from 'node:path';
import type {
  Analyzer,
  Candidate,
  PolicyResolver,
  Mode,
  Occurrence,
  Payload,
  Point,
  Query,
  Snapshot,
} from './contracts';
import { spec, validSymbol } from './languages';
import {
  inScope,
  label,
  MAX_BYTES,
  MAX_SEARCH_BYTES,
  readSource,
  safeFile,
  type FileSearch,
} from './workspace';
import { Source, compare } from './text';
import { compileRules, matchRules } from './rules';

export const definitionLimit = 64;
export const batchSize = 80;
const MAX_SITES = 5000;
export interface Plan {
  mode: Mode;
  declaration?: Point;
  sites?: Point[];
  certain: Point[];
  candidates: Candidate[];
  requests: Payload[];
  scanned: number;
  total: number;
  partial: boolean;
  rules: number;
  invalid: Array<number | string>;
}
export interface Dependencies {
  analyzer: Analyzer;
  policyFor: PolicyResolver;
  search: FileSearch;
  rules: unknown;
}
function facts(item: Occurrence) {
  const { kind, owner, receiver, arity, module } = item;
  return [
    kind,
    item.partial && 'partial type',
    owner && 'in ' + owner,
    receiver && 'on ' + receiver,
    arity !== undefined && 'arity ' + arity,
    module && 'from ' + module,
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 220);
}
function marked(line: string, col: number, name: string, radius: number) {
  return (
    line.slice(Math.max(0, col - radius), col) +
    '⟦' +
    name +
    '⟧' +
    line.slice(col + name.length, col + name.length + radius)
  );
}
function rank(file: string, origin: Occurrence, q: Query, hints: string) {
  if (q.file === file) return 200;
  const stem = path.parse(file).name;
  const relative = path.relative(path.dirname(q.file), file);
  return (
    Number(stem === origin.receiver || stem === origin.owner) * 55 +
    Number(hints.includes(stem)) * 30 -
    (relative.split(path.sep).length - 1) -
    Number(/[\\/](?:tests?|mocks?|fixtures)[\\/]/i.test(file)) * 16
  );
}
function score(target: Occurrence, origin: Occurrence) {
  return (
    Number(!!target.owner && (target.owner === origin.receiver || target.owner === origin.owner)) * 50 +
    Number(!!target.receiver && target.receiver === origin.owner) * 45 +
    Number(origin.arity !== undefined && origin.arity === target.arity) * 15 -
    Number(target.kind === 'prototype') * 12
  );
}
function isUnique(items: Occurrence[], decl: Occurrence) {
  return items.every(
    (x) => !x.definition || x.offset === decl.offset || x.owner !== decl.owner || x.kind === 'prototype',
  );
}
function pointOnly({ file, row, col, hash }: Point) {
  return { file, row, col, hash };
}

export async function plan(q: Query, deps: Dependencies, signal: AbortSignal): Promise<Plan> {
  signal.throwIfAborted();
  const { symbol, offset, file } = q;
  if (!validSymbol(q.language, symbol) || q.text.slice(offset, offset + symbol.length) !== symbol)
    throw new Error('Select an identifier.');
  if (!inScope(file, q, q.language) || Buffer.byteLength(q.text) > MAX_BYTES || !(await safeFile(file, q))) {
    throw new Error('Select a supported source file under 2 MiB inside your workspace.');
  }
  const first = await deps.analyzer.analyze(q, signal);
  const origin = new Source(q);
  const item = first.occurrences.find((x) => x.offset === offset);
  const local = first.binding;
  if (!local && !item) throw new Error('Select an identifier outside comments, strings and keywords.');
  const atDeclaration = local ? local.declaration === offset : item!.definition;
  const mode = q.action === 'navigate' ? (atDeclaration ? 'references' : 'definition') : q.action;
  const { rules, invalid } = compileRules(deps.rules, mode, q.language);
  const declaration = local
    ? origin.point(local.declaration)
    : atDeclaration
      ? origin.point(offset)
      : undefined;
  const result: Plan = {
    mode,
    declaration,
    certain: [],
    requests: [],
    candidates: [],
    scanned: 1,
    total: 0,
    partial: false,
    rules: 0,
    invalid,
  };
  if (local || (declaration && mode === 'definition')) {
    result.sites = local?.uses.slice(-255).map((start) => origin.point(start));
    result.certain =
      mode === 'definition'
        ? [declaration!]
        : local!.uses.filter((x) => x !== offset).map((x) => origin.point(x));
    result.total = result.certain.length;
    return result;
  }
  if ([...q.dirty.values()].includes(null)) result.partial = true;
  const focus = item!;
  const { row, col } = origin.point(offset);
  const start = Math.max(0, row - 7);
  const policy = deps.policyFor(q.language);
  const top = policy.context(q, focus, origin);
  const around = origin.starts
    .slice(start, row + 3)
    .map((_, i) =>
      start + i === row ? marked(origin.line(row), col, symbol, 135) : origin.line(start + i).slice(0, 180),
    );
  const hints = [...top, ...around];
  const proofEligible = mode === 'references' && focus.definition && isUnique(first.occurrences, focus);
  let all: Candidate[] = [];
  const definitions = mode === 'definition';
  const consider = (source: Source, items: Occurrence[], priority: number) => {
    const same = source === origin;
    const shown = label(source.doc.file, q);
    let expensive = 0;
    const definitionsByOwner = new Map<string, number>();
    for (const x of items) {
      if (!x.definition || x.kind === 'prototype') continue;
      const key = x.owner ?? '';
      definitionsByOwner.set(key, (definitionsByOwner.get(key) ?? 0) + 1);
    }
    for (const x of items) {
      if ((same && x.offset === offset) || x.definition !== definitions) continue;
      if (all.length >= MAX_SITES && !x.verified) {
        result.partial = true;
        continue;
      }
      const point = source.point(x.offset);
      const snippet = marked(source.line(point.row), point.col, symbol, 85).trim();
      const hit: Candidate = {
        ...point,
        label: shown,
        occurrence: x,
        score: priority + score(x, focus),
        snippet,
      };
      // Expensive per-file evidence has an adapter-defined budget. Already
      // proven local calls bypass that budget and all outbound limits.
      const check = x.verified || ++expensive <= (policy.proofBudget ?? Infinity);
      const verified =
        check &&
        (definitions
          ? definitionsByOwner.get(x.owner ?? '') === 1 &&
            policy.confirm({ declaration: x, use: focus, from: origin, to: source, name: symbol })
          : proofEligible &&
            policy.confirm({ declaration: focus, use: x, from: source, to: origin, name: symbol }));
      if (verified) hit.occurrence = { ...x, verified: true };
      all.push(hit);
    }
  };
  consider(origin, first.occurrences, 200);
  const registration = policy.registrations?.(focus, origin);
  const [files, related] = await Promise.all([
    deps.search.find(q, signal, definitions ? policy.definitionPattern?.(symbol) : undefined),
    registration ? deps.search.find(q, signal, registration.pattern) : [],
  ]);
  let bytes = 0;
  const evidence = new Set<string>();
  const snapshots = new Map<string, Snapshot>();
  if (registration) {
    const collect = (snapshot: Snapshot) => {
      for (const snippet of registration.snippets(snapshot)) {
        evidence.add(snippet.slice(0, 220));
        if (evidence.size === 8) break;
      }
    };
    collect(q);
    // Leave most of the query budget for actual targets. Evidence alone can
    // influence ranking and the model, but never creates a jump location.
    for (const path of related.sort().slice(0, Math.min(8, Math.floor(q.maxFiles / 4)))) {
      if (evidence.size === 8 || bytes >= MAX_SEARCH_BYTES / 8) break;
      signal.throwIfAborted();
      const doc = await readSource(path, q, signal).catch(() => undefined);
      signal.throwIfAborted();
      if (!doc) continue;
      bytes += Buffer.byteLength(doc.text);
      result.scanned++;
      snapshots.set(path, doc);
      collect(doc);
    }
  }
  const context = [...hints, ...evidence].join('\n');
  const ranked = files
    .map((file) => ({ file, priority: rank(file, focus, q, context) }))
    .sort((a, b) => b.priority - a.priority || a.file.localeCompare(b.file));
  for (const { file, priority } of ranked) {
    signal.throwIfAborted();
    if ((result.scanned > q.maxFiles && !snapshots.has(file)) || all.length >= MAX_SITES) {
      result.partial = true;
      break;
    }
    const snapshot = snapshots.get(file) ?? (await readSource(file, q, signal).catch(() => undefined));
    signal.throwIfAborted();
    if (!snapshot) {
      result.partial = true;
      continue;
    }
    if (!snapshots.has(file)) {
      bytes += Buffer.byteLength(snapshot.text);
      result.scanned++;
    }
    if (bytes > MAX_SEARCH_BYTES) {
      result.partial = true;
      break;
    }
    const scan = await deps.analyzer.analyze({ ...snapshot, symbol }, signal);
    if (scan.limited) result.partial = true;
    consider(new Source(snapshot), scan.occurrences, priority);
  }
  if (definitions && policy.definitions) all = policy.definitions(all);
  result.total = all.length;
  const verified = all.filter((h) => h.occurrence.verified);
  if (definitions && verified.length === 1 && !result.partial) {
    result.certain = [pointOnly(verified[0])];
    result.declaration = result.certain[0];
    return result;
  }
  if (!definitions) result.certain = verified.map(pointOnly).sort(compare);
  const pending = definitions ? all : all.filter((h) => !h.occurrence.verified);
  pending.sort((a, b) => b.score - a.score || compare(a, b));
  const size = definitions ? definitionLimit : batchSize;
  result.candidates = pending.slice(0, definitions ? size : size * q.maxBatches);
  if (result.candidates.length < pending.length) result.partial = true;
  for (let i = 0; i < result.candidates.length; i += size) {
    const batch = result.candidates.slice(i, i + size);
    const payload: Payload = {
      mode,
      symbol,
      language: spec(q.language).label,
      file: label(q.file, q),
      top,
      around,
      target: facts(focus),
      candidates: batch.map((h, i) => [i + 1, h.label, h.snippet, facts(h.occurrence)]),
    };
    if (evidence.size) payload.evidence = [...evidence];
    const selected = matchRules(payload, rules, { index: row - start, offset: Math.min(col, 135) });
    if (selected.prompt) payload.projectConventions = selected.prompt;
    if (
      mode === 'references' &&
      selected.matches.length &&
      selected.matches.every((m) => m.profile === 'dataModel')
    )
      payload.profile = 'dataModel';
    result.rules += selected.matches.length;
    result.requests.push(payload);
  }
  return result;
}
