const test = require('node:test');
const assert = require('node:assert/strict');
const { migrateSettings } = require('../out/core/migration');
const { compileRules, matchRules } = require('../out/core/rules');
const { instructions } = require('../out/models/config');
const fs = require('node:fs');
const path = require('node:path');
const cfg = require('../package.json').contributes.configuration.properties;
const rule = {
  profile: 'dataModel',
  file: 'areas/{area}/model/*.lua',
  mode: 'references',
  candidates: ['getModel():{symbol}'],
  prompt: 'Models from {area}',
  stop: true,
};
const legacy = {
  provider: 'magpie',
  magpieModel: 'example/flash',
  exclude: ['generated'],
  sourceRoots: { example: ['scripts'] },
  mouseNavigation: false,
  cacheDays: 14,
  apiKey: 'do not copy',
  projectSemanticsEnabled: true,
  projectSemantics: [rule],
};
const opts = { includeShortcuts: true, crossFolder: true };

test('Lua migration preserves new settings and never copies secrets or elevates project values', () => {
  const current = {
    magpieModel: 'custom',
    languagePaths: { python: { exclude: ['temp'] } },
    projectSemantics: [{ languages: ['python'], line: ['model'], prompt: 'python' }],
  };
  const user = migrateSettings('user', legacy, current, opts);
  assert.deepEqual(user.languagePaths, {
    python: current.languagePaths.python,
    lua: { sourceRoots: legacy.sourceRoots, exclude: legacy.exclude },
  });
  assert.deepEqual(user.projectSemantics, [...current.projectSemantics, { ...rule, languages: ['lua'] }]);
  assert.equal(user.magpieModel, undefined);
  assert.equal(user.provider, 'magpie');
  assert.equal(user.cacheDays, 14);
  assert.deepEqual(user.mouseLanguages, []);
  assert.deepEqual(user.f12Languages, ['lua']);
  assert.equal(user.crossFolderLanguages, undefined);
  assert.equal(user.apiKey, undefined);
  assert.deepEqual(migrateSettings('user', legacy, { ...current, ...user }, opts), {});
  for (const scope of ['workspace', 'folder']) {
    const patch = migrateSettings(
      scope,
      { ...legacy, codexPath: '/ignored', ripgrepPath: '/ignored' },
      {},
      opts,
    );
    assert.deepEqual(Object.keys(patch).sort(), [
      ...(scope === 'workspace' ? ['crossFolderLanguages'] : []),
      'projectSemantics',
      'projectSemanticsEnabled',
    ]);
    if (scope === 'workspace') assert.deepEqual(patch.crossFolderLanguages, ['lua']);
    assert.deepEqual(migrateSettings(scope, legacy, patch, opts), {});
    assert.deepEqual(migrateSettings(scope, legacy, { ...patch, crossFolderLanguages: [] }, opts), {});
  }
});
test('migration rejects invalid paths, rules and overflows before writing any value', () => {
  for (const source of [
    { sourceRoots: { a: ['../oops'] } },
    { exclude: ['/outside'] },
    { exclude: ['C:\\outside'] },
    { sourceRoots: [] },
    { projectSemantics: [{ ...rule, profile: 'bad' }] },
    { projectSemantics: [{ ...rule, typo: true }] },
  ])
    assert.throws(() => migrateSettings('user', source, {}));
  assert.throws(
    () => migrateSettings('workspace', legacy, { projectSemantics: Array(32).fill({ prompt: 'old' }) }),
    /32/,
  );
  const existing = {
    languagePaths: { lua: { sourceRoots: { custom: ['lib'] } } },
    f12Languages: [],
    mouseLanguages: ['csharp'],
  };
  assert.deepEqual(
    migrateSettings('user', { sourceRoots: legacy.sourceRoots, mouseNavigation: false }, existing, opts),
    {},
  );
});
test('disabled legacy hints stay off when merging into an active rule set', () => {
  const source = { projectSemantics: [rule], projectSemanticsEnabled: false };
  const dest = { projectSemantics: [{ languages: ['python'], symbols: ['show'], prompt: 'Current rule' }] };
  const merged = migrateSettings('workspace', source, dest);
  assert.equal(merged.projectSemanticsEnabled, undefined);
  assert.equal(merged.projectSemantics[1].enabled, false);
  assert.deepEqual(migrateSettings('workspace', source, merged), {});
  const fresh = migrateSettings('workspace', source, {});
  assert.equal(fresh.projectSemanticsEnabled, false);
  assert.deepEqual(migrateSettings('workspace', source, fresh), {});
});
test('data-model guidance is limited to matching Lua reference batches and fixed instruction assets', () => {
  const req = {
    file: 'root2/areas/sales/model/Cart.lua',
    symbol: 'add',
    language: 'Lua',
    mode: 'references',
    top: [],
    around: ['function Cart:⟦add⟧()'],
    candidates: [[1, 'root2/areas/sales/CartService.lua', 'self:getModel():⟦add⟧(item)', 'call']],
  };
  const parsed = compileRules([rule], 'references', 'lua');
  assert.deepEqual(parsed.invalid, []);
  const result = matchRules(req, parsed.rules, { index: 0, offset: 14 });
  assert.equal(result.prompt, 'Models from sales');
  assert.equal(result.matches[0].profile, 'dataModel');
  assert.deepEqual(compileRules([rule], 'references', 'python').rules, []);
  const withHints = { ...req, projectConventions: result.prompt, profile: 'dataModel' };
  for (const [input, name] of [
    [withHints, 'lua-data-model.txt'],
    [{ ...withHints, mode: 'definition' }, 'lua-definition.txt'],
    [{ ...withHints, profile: '../unsafe' }, 'lua-references.txt'],
    [req, 'references.txt'],
    [{ ...withHints, language: 'Python' }, 'references.txt'],
  ]) {
    const file = instructions(input);
    assert.equal(path.basename(file), name);
    assert.ok(fs.existsSync(file));
  }
});
test('multi-folder access is opt-in, machine path settings and shortcut lists have bounded schemas', () => {
  assert.deepEqual(cfg['pinpoint.crossFolderLanguages'].default, []);
  assert.deepEqual(cfg['pinpoint.f12Languages'].default, []);
  assert.equal(cfg['pinpoint.languagePaths'].scope, 'machine');
  assert.deepEqual(cfg['pinpoint.projectSemantics'].items.properties.profile.enum, ['general', 'dataModel']);
  const bindings = require('../package.json').contributes.keybindings;
  for (const item of bindings.filter((k) => k.key.includes('f12')))
    assert.match(item.when, /pinpoint\.f12Languages/);
});
