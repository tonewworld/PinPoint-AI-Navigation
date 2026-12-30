import type { Candidate, Choice, ModelProvider, Outcome, Payload, Point, Query } from './contracts';
import { DecisionCache, queryKey } from './cache';
import { plan, type Dependencies, type Plan } from './plan';
import { compare, fingerprint } from './text';

export interface ResolveOptions extends Dependencies {
  model: ModelProvider;
  cache?: DecisionCache;
  days: number;
  threshold: number;
  approve: (payloads: Payload[]) => Promise<boolean>;
  pick: (items: Candidate[], suggested: number, confidence?: number) => Promise<number | undefined>;
  /** A host must check the original buffer and all modified inputs before any jump. */
  check: () => void;
}
export function validateAnswer(value: unknown, payload: Payload): Choice {
  const choice = value as Partial<Choice>;
  const ids = choice?.ids;
  if (
    !Array.isArray(ids) ||
    ids.length > payload.candidates.length ||
    (payload.mode === 'definition' && ids.length > 1) ||
    ids.some((id) => !Number.isInteger(id) || id < 1 || id > payload.candidates.length)
  ) {
    throw new Error('The model returned invalid candidate IDs.');
  }
  const n = choice.confidence;
  return {
    ids: [...new Set(ids)],
    confidence: typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100 ? n : undefined,
  };
}
function signature(p: Plan) {
  return fingerprint([
    p.requests,
    p.candidates.map((h) => [h.file, h.row, h.col, h.hash]),
    p.certain,
    p.partial,
  ]);
}
const asPoint = ({ file, row, col, hash }: Point): Point => ({ file, row, col, hash });

export async function resolve(
  q: Query,
  o: ResolveOptions,
  signal: AbortSignal,
): Promise<Outcome | undefined> {
  const start = performance.now();
  const guard = () => {
    signal.throwIfAborted();
    o.check();
  };
  guard();
  const { cache } = o;
  const epoch = cache?.epoch;
  const key = cache ? queryKey(q, o.model.key, o.threshold, o.rules) : '';
  const hot = cache?.memory(key, o.days);
  if (hot)
    return {
      ...hot,
      cache: 'memory',
      stats: { ...hot.stats, sent: 0, batches: 0, scanned: 0, searchMs: 0, modelMs: 0 },
    };
  const p = await plan(q, o, signal);
  guard();
  const digest = signature(p);
  const disk = p.requests.length ? await cache?.saved(key, digest, p.candidates.length, o.days) : undefined;
  const stats: Outcome['stats'] = {
    total: p.total,
    confirmed: p.certain.length,
    scanned: p.scanned,
    partial: p.partial,
    sent: 0,
    batches: 0,
    rules: p.rules,
    searchMs: Math.round(performance.now() - start),
    modelMs: 0,
  };
  let decision: Outcome['decision'] = p.certain.length ? 'local' : 'empty';
  const ids: number[] = [];
  if (disk && (p.mode !== 'definition' || disk.length === 1)) {
    ids.push(...disk);
    decision = 'model';
  } else if (p.requests.length) {
    guard();
    if (!(await o.approve(p.requests))) return;
    guard();
    let base = 0;
    decision = 'model';
    for (const payload of p.requests) {
      guard();
      const began = performance.now();
      const answer = validateAnswer(await o.model.choose(payload, signal), payload);
      guard();
      stats.modelMs += Math.round(performance.now() - began);
      stats.sent += payload.candidates.length;
      stats.batches++;
      stats.confidence = answer.confidence;
      if (
        p.mode === 'definition' &&
        answer.ids.length &&
        (p.partial || answer.confidence === undefined || answer.confidence < o.threshold)
      ) {
        const selected = await o.pick(p.candidates, answer.ids[0] - 1, answer.confidence);
        guard();
        if (selected === undefined) return;
        if (!Number.isInteger(selected) || !p.candidates[selected]) throw new Error('Invalid selection.');
        ids.push(selected);
        decision = 'manual';
      } else ids.push(...answer.ids.map((id) => base + id - 1));
      base += payload.candidates.length;
    }
  }
  guard();
  if (decision === 'manual' || epoch !== cache?.epoch) {
    const fresh = await plan(q, o, signal);
    if (signature(fresh) !== digest) throw new Error('Candidates have changed. Run the query again.');
    guard();
  }
  const targets = [...p.certain, ...ids.map((id) => asPoint(p.candidates[id]))].sort(compare);
  const result: Outcome = {
    mode: p.mode,
    decision,
    targets,
    sites: p.sites,
    stats,
    declaration: p.mode === 'definition' ? targets[0] : p.declaration,
    cache: !cache ? 'off' : disk ? 'disk' : 'miss',
  };
  if (cache) await cache.store(key, digest, ids, result, epoch!, o.days);
  guard();
  return result;
}
