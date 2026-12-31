'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const MiB = 1024 * 1024;

function experiment() {
  const samples = (host, worker = 0) =>
    Array.from({ length: 5 }, () => ({ hostBytes: host * MiB, workerBytes: worker * MiB }));
  return {
    meta: { rounds: 1 },
    sessions: ['baseline', 'pinpoint', 'emmy'].map((kind) => ({
      kind,
      vscode: 'test',
      jumps: kind === 'baseline' ? [] : [100, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
      samples: {
        before: samples(80, kind === 'emmy' ? 150 : 0),
        warm: samples(90, kind === 'emmy' ? 150 : kind === 'pinpoint' ? 30 : 0),
        idle: samples(80, kind === 'emmy' ? 120 : 0),
      },
    })),
  };
}

test('Lua comparison keeps host memory in both groups and separates first and repeat jumps', async () => {
  const { summarize } = await import('../scripts/report-lua.mjs');
  const data = experiment();
  const { rows, savedMiB, savedPercent } = summarize(data);
  assert.equal(rows.pinpoint.warm.totalMiB, 120);
  assert.equal(rows.pinpoint.idle.totalMiB, 80);
  assert.equal(rows.emmy.idle.totalMiB, 200);
  assert.equal(rows.pinpoint.firstMs, 100);
  assert.equal(rows.pinpoint.repeatMs, 5.5);
  assert.equal(savedMiB, 120);
  assert.equal(savedPercent, 60);
  // Pair the samples before taking a median, even if the largest readings differ.
  data.sessions[2].samples.idle = [
    [80, 120],
    [80, 200],
    [80, 200],
    [160, 120],
    [160, 120],
  ].map(([host, worker]) => ({ hostBytes: host * MiB, workerBytes: worker * MiB }));
  assert.equal(summarize(data).rows.emmy.idle.totalMiB, 280);
});

test('An absent server, a lingering parser or missing observations invalidate a comparison', async () => {
  const { summarize } = await import('../scripts/report-lua.mjs');
  const data = experiment();
  data.sessions[2].samples.idle[0].workerBytes = 0;
  assert.throws(() => summarize(data));
  const busy = experiment();
  busy.sessions[1].samples.idle[2].workerBytes = MiB;
  assert.throws(() => summarize(busy));
  const short = experiment();
  short.sessions[1].jumps.pop();
  assert.throws(() => summarize(short));
});
