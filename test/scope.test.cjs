const test = require('node:test');
const assert = require('node:assert/strict');
const { workspaceScope, permissionKey } = require('../out/core/scope');
const { inScope, label } = require('../out/core/workspace');
const { project } = require('./support.cjs');
const { queryKey } = require('../out/core/cache');

test('a language can opt into a second folder without leaking ignored folders, unsaved data or absolute paths', async (t) => {
  const { query, run, abs } = await project(t, {
    'client/Main.lua': 'local w = require("View")\nw:draw()',
    'server/scripts/View.lua': 'local View={}\nfunction View:draw() end\nreturn View',
    'server/scripts/new.lua': '-- pending editor',
    'server/scripts/private/Mock.lua': 'function X:draw() end',
    'server/other/Test.lua': 'function X:draw() end',
    'server/Game.cs': 'public class Game {}',
  });
  const first = { folder: abs('client'), roots: [], exclude: [] };
  const second = {
    folder: abs('server'),
    roots: [],
    exclude: [],
    paths: { sourceRoots: { server: ['scripts'] }, exclude: ['private'] },
  };
  const isolated = await workspaceScope([first]);
  const full = await workspaceScope([first, second]);
  const file = abs('server/scripts/View.lua');
  assert.equal((await run('client/Main.lua', 'draw', 0, isolated)).total, 0);
  const search = await run('client/Main.lua', 'draw', 0, full);
  assert.equal(search.total, 1);
  assert.equal(search.certain[0].file, file);
  assert.equal(label(file, full), 'root2/View.lua');
  assert.ok(!inScope(abs('server/scripts/private/Mock.lua'), full, 'lua'));
  assert.ok(
    inScope(abs('server/Game.cs'), await workspaceScope([first, { ...second, paths: undefined }]), 'csharp'),
  );
  const dirty = new Map([
    [file, '-- removed'],
    [abs('server/scripts/new.lua'), 'function Fresh:draw() end'],
    [abs('server/scripts/private/Mock.lua'), 'function Hidden:draw() end'],
  ]);
  const modified = await run('client/Main.lua', 'draw', 0, { ...full, dirty });
  assert.equal(modified.total, 1);
  assert.equal(modified.requests[0].candidates[0][1], 'root2/new.lua');
  assert.ok(!JSON.stringify(modified.requests).includes(abs('client')));
  const key = (scope) => queryKey(query('client/Main.lua', 'draw', 0, scope), 'foo', 85, []);
  assert.notEqual(key(isolated), key(full));
  assert.notEqual(permissionKey(full, 'model'), permissionKey(isolated, 'model'));
  assert.notEqual(permissionKey(full, 'model'), permissionKey({ ...full, excluded: [] }, 'model'));
  assert.notEqual(permissionKey(full, 'model'), permissionKey(full, 'another'));
  assert.equal(permissionKey(full, 'model'), permissionKey(await workspaceScope([first, second]), 'model'));
});

test('nested folders respect isolation even under an admitted parent, language roots cannot widen existing limits', async (t) => {
  const { abs, root } = await project(t, {
    'main.lua': '',
    'lib/sub/a.lua': '',
    'lib/other.lua': '',
    'lib/sub/cache/a.lua': '',
  });
  const parent = { folder: root, roots: [], exclude: [] };
  const child = {
    folder: abs('lib'),
    roots: ['sub'],
    exclude: ['cache'],
    paths: { sourceRoots: { lib: ['.'] } },
  };
  const isolated = await workspaceScope([parent], [root, abs('lib')]);
  assert.equal(inScope(abs('lib/sub/a.lua'), isolated, 'lua'), false);
  const full = await workspaceScope([parent, child]);
  assert.equal(inScope(abs('lib/sub/a.lua'), full, 'lua'), true);
  for (const name of ['lib/other.lua', 'lib/sub/cache/a.lua'])
    assert.equal(inScope(abs(name), full, 'lua'), false);
  for (const entry of ['../escape', '/outside'])
    await assert.rejects(workspaceScope([{ ...child, paths: { exclude: [entry] } }]));
  await assert.rejects(
    workspaceScope([
      { ...child, paths: { sourceRoots: { lib: ['sub/cache'] } }, roots: ['sub/cache/../escape'] },
    ]),
  );
});
