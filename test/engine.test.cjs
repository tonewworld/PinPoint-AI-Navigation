const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { project } = require('./support.cjs');
const { DecisionCache, queryKey } = require('../out/core/cache');
const { resolve, validateAnswer } = require('../out/core/engine');
const demo = {
  'call.cs': 'class X { void Run(){ a.Draw(); } }',
  'Other.cs': 'class Other { public void Draw(){} }',
  'Target.cs': 'class Target { public void Draw(){} }',
};
function options(ctx, extra = {}) {
  return {
    ...ctx.deps,
    check() {},
    threshold: 85,
    days: 30,
    approve: async () => true,
    pick: async () => assert.fail('unexpected picker'),
    model: {
      key: 'gateway-A',
      choose: async (p) => ({
        ids: [p.candidates.find((c) => c[1].endsWith('Target.cs'))[0]],
        confidence: 98,
      }),
    },
    ...extra,
  };
}
const fresh = () => new AbortController().signal;
test('reports live query, memory reuse, disk revalidation, new model and cache clear', async (t) => {
  const ctx = await project(t, demo);
  const q = ctx.query('call.cs', 'Draw');
  const cache = new DecisionCache(ctx.root);
  const o = options(ctx, { cache });
  let hits = 0;
  o.approve = async () => {
    hits++;
    return true;
  };
  const first = await resolve(q, o, fresh());
  assert.equal(first.cache, 'miss');
  assert.equal(first.targets[0].file, ctx.abs('Target.cs'));
  const hot = await resolve(q, o, fresh());
  assert.equal(hot.cache, 'memory');
  const restarted = new DecisionCache(ctx.root);
  const reused = await resolve(q, { ...o, cache: restarted }, fresh());
  assert.equal(reused.cache, 'disk');
  assert.equal(hits, 1);
  const saved = await fs.readFile(path.join(ctx.root, 'decisions-v1.json'), 'utf8');
  for (const name of ['Draw', 'Other', 'a.Draw', 'call.cs', ctx.root, 'gateway-A'])
    assert.equal(saved.includes(name), false);
  o.model.key = 'gateway-B';
  await resolve(q, o, fresh());
  assert.equal(hits, 2);
  await ctx.write('Other.cs', demo['Other.cs'] + '\n// change');
  cache.invalidate();
  await resolve(q, o, fresh());
  assert.equal(hits, 3);
  await cache.clear();
  assert.equal((await cache.info(30)).hot, 0);
  await assert.rejects(fs.stat(path.join(ctx.root, 'decisions-v1.json')), { code: 'ENOENT' });
});
test('model key, language, compiler metadata, rules, dirty buffers and confidence isolate hot queries', async (t) => {
  const ctx = await project(t, demo);
  const q = ctx.query('call.cs', 'Draw');
  const keys = [
    queryKey(q, 'a', 85, []),
    queryKey(q, 'b', 85, []),
    queryKey(q, 'a', 90, []),
    queryKey(q, 'a', 85, [{ file: 'x' }]),
    ...[{ configStamp: 'compiler' }, { language: 'python' }, { dirty: new Map([['test.cs', 'foo']]) }].map(
      (change) => queryKey({ ...q, ...change }, 'a', 85, []),
    ),
  ];
  assert.equal(new Set(keys).size, keys.length);
});
test('expiry, invalid disk records, LRU and invalidation during a query', async (t) => {
  const ctx = await project(t, demo);
  let time = 1;
  const cache = new DecisionCache(
    ctx.root,
    () => {},
    () => time,
  );
  const q = ctx.query('call.cs', 'Draw');
  const result = await resolve(q, options(ctx, { cache }), fresh());
  assert.equal((await cache.info(1)).entries, 1);
  time += 86400000;
  assert.equal((await cache.info(1)).entries, 0);
  assert.equal((await cache.info(1)).hot, 0);
  const epoch = cache.epoch;
  cache.invalidate();
  await cache.store('b'.repeat(64), 'c'.repeat(64), [1], result, epoch, 1);
  assert.equal((await cache.info(1)).entries, 0);
  const file = ctx.abs('decisions-v1.json');
  await fs.writeFile(
    file,
    JSON.stringify([['d'.repeat(64), { digest: 'e'.repeat(64), ids: [-1], at: time }]]),
  );
  assert.equal((await new DecisionCache(ctx.root).info(1)).entries, 0);
  await fs.writeFile(file, 'invalid');
  let warned = false;
  assert.equal(
    (
      await new DecisionCache(ctx.root, () => {
        warned = true;
      }).info(1)
    ).entries,
    0,
  );
  assert.equal(warned, true);
});
test('manual picker is verified again after user input, including cancellation and changed files', async (t) => {
  const ctx = await project(t, demo);
  const q = ctx.query('call.cs', 'Draw');
  const o = options(ctx, { model: { key: 'manual', choose: async () => ({ ids: [1], confidence: 12 }) } });
  assert.equal(await resolve(q, { ...o, pick: async () => undefined }, fresh()), undefined);
  const result = await resolve(q, { ...o, pick: async () => 1 }, fresh());
  assert.equal(result.decision, 'manual');
  assert.equal(result.targets[0].file, ctx.abs('Target.cs'));
  await assert.rejects(
    resolve(
      q,
      {
        ...o,
        pick: async () => {
          await ctx.write('Target.cs', 'class Other {}');
          return 1;
        },
      },
      fresh(),
    ),
    /changed/,
  );
});
test('unapproved queries never contact a service and local variables never require consent', async (t) => {
  const ctx = await project(t, { ...demo, 'local.py': 'def f(value):\n    return value' });
  let requested = 0;
  const o = options(ctx, {
    approve: async () => {
      requested++;
      return false;
    },
    model: {
      key: 'no',
      choose() {
        assert.fail('leak');
      },
    },
  });
  assert.equal(await resolve(ctx.query('call.cs', 'Draw'), o, fresh()), undefined);
  const res = await resolve(ctx.query('local.py', 'value'), o, fresh());
  assert.equal(res.targets.length, 1);
  assert.equal(requested, 1);
});
test('three batches use independent 1-based IDs and keep the confirmed occurrence', async (t) => {
  const ctx = await project(t, {
    'service.cs': 'class Service { void Send(){} void Go(){ this.Send(); } }',
    'view.cs': 'class View { void Run(){\n' + 's.Send();\n'.repeat(163) + '} }',
  });
  const o = options(ctx, { model: { key: 'batch', choose: async () => ({ ids: [1, 1], confidence: 95 }) } });
  const res = await resolve(ctx.query('service.cs', 'Send'), o, fresh());
  assert.deepEqual(
    res.targets.map((t) => t.row),
    [0, 1, 81, 161],
  );
  assert.equal(res.stats.batches, 3);
});
test('reject malformed output, multiple definitions, fabricated paths and invalid IDs', () => {
  for (const choice of [
    null,
    {},
    { ids: [1, 2] },
    { ids: [0] },
    { ids: [-1] },
    { ids: ['./file'] },
    { ids: [0.4] },
    { ids: [4] },
  ]) {
    assert.throws(() => validateAnswer(choice, { mode: 'definition', candidates: [{}, {}] }), /invalid/);
  }
});
