// Summarize the raw JSON printed by compare-lua.mjs. No editor or dependencies needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function median(values) {
  assert.ok(values.length && values.every(Number.isFinite), 'Expected nonempty, numeric samples');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarize({ meta, sessions }) {
  const { rounds } = meta;
  assert.ok(Number.isInteger(rounds) && rounds > 0);
  assert.equal(sessions.length, rounds * 3);
  assert.equal(new Set(sessions.map((r) => r.vscode)).size, 1, 'Mixed VS Code versions');
  const rows = {};
  for (const kind of ['baseline', 'pinpoint', 'emmy']) {
    const runs = sessions.filter((r) => r.kind === kind);
    assert.equal(runs.length, rounds);
    const row = (rows[kind] = {});
    for (const phase of ['before', 'warm', 'idle']) {
      const cells = runs.map((r) => r.samples[phase]);
      const perRun = (fn) => cells.map((run) => median(run.map(fn)) / 1048576);
      const worker = kind === 'emmy' || (kind === 'pinpoint' && phase === 'warm');
      for (const run of cells) {
        assert.equal(run.length, 5);
        for (const s of run) {
          assert.ok(Number.isSafeInteger(s.hostBytes) && s.hostBytes > 0);
          assert.ok(
            Number.isSafeInteger(s.workerBytes) && (worker ? s.workerBytes > 0 : s.workerBytes === 0),
          );
        }
      }
      // Add simultaneous readings first. A median of totals need not equal the sum of the two medians.
      const totals = perRun((s) => s.hostBytes + s.workerBytes);
      row[phase] = {
        totalMiB: median(totals),
        workerMiB: median(perRun((s) => s.workerBytes)),
        minMiB: Math.min(...totals),
        maxMiB: Math.max(...totals),
      };
    }
    for (const run of runs) {
      assert.equal(run.jumps.length, kind === 'baseline' ? 0 : 11);
      assert.ok(run.jumps.every((ms) => ms > 0 && Number.isFinite(ms)));
    }
    if (kind !== 'baseline') {
      row.firstMs = median(runs.map((r) => r.jumps[0]));
      row.repeatMs = median(runs.flatMap((r) => r.jumps.slice(1)));
    }
  }
  const savedMiB = rows.emmy.idle.totalMiB - rows.pinpoint.idle.totalMiB;
  return { rows, savedMiB, savedPercent: (100 * savedMiB) / rows.emmy.idle.totalMiB };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.ok(process.argv[2], 'Usage: node scripts/report-lua.mjs results.json [...]');
  for (const file of process.argv.slice(2)) {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const { rows, savedMiB, savedPercent } = summarize(data);
    console.log(data.meta.files, 'Lua files ·', data.meta.rounds, 'runs per condition · MiB');
    console.table(
      Object.entries(rows).map(([name, r]) => ({
        name,
        before: r.before.totalMiB.toFixed(1),
        warm: r.warm.totalMiB.toFixed(1),
        idle: r.idle.totalMiB.toFixed(1),
        idleRange: [r.idle.minMiB, r.idle.maxMiB].map((n) => n.toFixed(1)).join('–'),
        idleWorker: r.idle.workerMiB.toFixed(1),
        firstMs: r.firstMs?.toFixed(1) ?? '-',
        repeatMs: r.repeatMs?.toFixed(1) ?? '-',
      })),
    );
    console.log(
      'EmmyLua minus Pinpoint at idle',
      savedMiB.toFixed(1),
      'MiB ·',
      savedPercent.toFixed(1) + '% of EmmyLua',
    );
  }
}
