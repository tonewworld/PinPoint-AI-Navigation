import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
const require = createRequire(import.meta.url);
const { profile } = require('../out/models/config');
const { ChatCompletions } = require('../out/models/http');
const { resolve } = require('../out/core/engine');
const { DecisionCache } = require('../out/core/cache');
const { policyFor } = require('../out/adapters/evidence');
const { WorkerAnalyzer } = require('../out/worker/client');
const { Ripgrep, findRipgrep, scopeFor } = require('../out/core/workspace');
const examples = require('../test/examples.cjs');

const live = process.argv[2] === '--live-magpie';
if (process.argv[2] && !live)
  throw new Error('Pass --live-magpie <model-id> to run the public samples through Magpie.');
const provider = new ChatCompletions(
  profile({
    get: (k) =>
      ({
        provider: 'magpie',
        magpieModel: process.argv[3] || 'deepseek-flash',
        magpieBaseUrl: 'http://127.0.0.1:3425/v1',
      })[k],
  }),
  async () => undefined,
);
const analyzer = new WorkerAnalyzer();
const search = new Ripgrep(findRipgrep('/Applications/Visual Studio Code.app/Contents/Resources/app'));
const table = [];
const sorted = (arr) => arr.map((p) => JSON.stringify(p)).sort();
const coord = (point) => [path.basename(point.file), point.row, point.col];
try {
  for (const sample of examples) {
    const folder = await mkdtemp(path.join(tmpdir(), 'pinpoint-sample-'));
    try {
      for (const [name, source] of Object.entries(sample.files))
        await writeFile(path.join(folder, name), source);
      const root = await scopeFor(folder, [], []);
      for (const direction of ['definitions', 'references']) {
        const name = direction === 'definitions' ? sample.caller : sample.target;
        const text = sample.files[name];
        const q = {
          ...root,
          language: sample.language,
          symbol: sample.symbol,
          text,
          offset: text.indexOf(sample.symbol),
          file: path.join(folder, name),
          dirty: new Map(),
          action: 'navigate',
          maxFiles: 12,
          maxBatches: 1,
          configStamp: 'fixture',
        };
        const opts = {
          analyzer,
          policyFor,
          search,
          model: provider,
          rules: [],
          cache: new DecisionCache(undefined),
          threshold: 85,
          days: 30,
          approve: async () => live,
          pick: async () => undefined,
          check() {},
        };
        if (!live) {
          const { plan } = require('../out/core/plan');
          const before = performance.now();
          const p = await plan(q, opts, AbortSignal.timeout(5000));
          const all = sorted([...p.candidates, ...p.certain].map(coord));
          table.push({
            language: sample.language,
            direction,
            candidates: p.total,
            allTargetsPresent: sorted(sample[direction]).every((x) => all.includes(x)),
            searchMs: Math.round(performance.now() - before),
          });
          continue;
        }
        const res = await resolve(q, opts, AbortSignal.timeout(30000));
        const actual = sorted((res?.targets ?? []).map(coord));
        const expected = sorted(sample[direction]);
        const correct = actual.length === expected.length && actual.every((p, i) => p === expected[i]);
        let cachedMs;
        if (res?.targets.length) {
          const before = performance.now();
          const again = await resolve(
            q,
            { ...opts, approve: () => assert.fail('unexpected second request') },
            AbortSignal.timeout(5000),
          );
          cachedMs = Number((performance.now() - before).toFixed(2));
          assert.equal(again.cache, 'memory');
        }
        const record = {
          language: sample.language,
          direction,
          correct,
          confidence: res?.stats.confidence,
          searchMs: res?.stats.searchMs,
          modelMs: res?.stats.modelMs,
          cachedMs,
        };
        table.push(record);
        console.log(JSON.stringify(record));
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
} finally {
  analyzer.dispose();
}
console.table(table);
const success = table.filter((row) => (live ? row.correct : row.allTargetsPresent)).length;
console.log(
  live ? 'Exact automatic results' : 'All expected targets retrieved',
  success + '/' + table.length,
);
if (success !== table.length) process.exitCode = 1;
