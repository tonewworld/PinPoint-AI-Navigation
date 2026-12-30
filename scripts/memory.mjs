/** Process-wide measurements in an isolated Node runtime, not VS Code attribution. */
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
if (!global.gc) throw new Error('Run with node --expose-gc.');
const sample = (stage, workerBytes = 0) => {
  global.gc();
  const { rss, heapUsed } = process.memoryUsage();
  return {
    stage,
    parserMiB: +(workerBytes / 1048576).toFixed(2),
    rssMiB: +(rss / 1048576).toFixed(2),
    heapMiB: +(heapUsed / 1048576).toFixed(2),
  };
};
const snapshots = [sample('Node baseline')];
const { WorkerAnalyzer } = require('../out/worker/client');
const { policyFor } = require('../out/adapters/evidence');
const { DecisionCache } = require('../out/core/cache');
const { resolve } = require('../out/core/engine');
const { Ripgrep } = require('../out/core/workspace');
const { createModel } = require('../out/models');
const suite = require('../test/examples.cjs');
const worker = new WorkerAnalyzer();
assert.ok(policyFor && DecisionCache && resolve && Ripgrep && createModel);
try {
  snapshots.push(sample('Core loaded'));
  for (const { symbol, caller, files, language } of suite) {
    const text = files[caller];
    await worker.analyze(
      { text, symbol, file: caller, language, offset: text.indexOf(symbol) },
      AbortSignal.timeout(5000),
    );
    await delay(500);
    await worker.analyze(
      { text, symbol, file: caller, language, offset: text.indexOf(symbol) },
      AbortSignal.timeout(5000),
    );
    snapshots.push(sample(language + ' analyzed', worker.lastRss));
  }
  const pid = worker.pid;
  await delay(15500);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(worker.running, false);
  snapshots.push(sample('Worker released'));
  console.table(snapshots);
  console.log('High-water RSS (MiB)', Math.round(process.resourceUsage().maxRSS / 1024));
} finally {
  worker.dispose();
}
