const test = require('node:test');
const assert = require('node:assert/strict');
const { compileRules, matchRules } = require('../out/core/rules');
const ref = {
  mode: 'references',
  file: 'root/editor/views/menu/Dialog.lua',
  symbol: 'paint',
  top: ['local canvas = require("Canvas")'],
  around: ['local s = getSurface()', 'other:paint() self:⟦paint⟧(s)'],
  candidates: [[1, 'root/editor/control/DialogCtl.lua', 'self:dispatch("paint")']],
};
const rule = {
  name: 'dispatch',
  mode: 'references',
  file: '{module}/views/**/{panel}.lua',
  symbols: ['paint', 'size'],
  line: ['self:{symbol}'],
  context: ['require("Canvas")'],
  candidates: ['dispatch("{symbol}"'],
  prompt: '{module} / {panel} / {stem} / {symbol}',
};
const compiled = (rules, mode = 'references') => compileRules(rules, mode).rules;
const apply = (p, ...rules) =>
  matchRules(p, compiled(rules, p.mode), { index: 1, offset: ref.around[1].indexOf('⟦') });

test('rules match the origin, interpolate path values and select only the marked occurrence', () => {
  const before = JSON.stringify(ref);
  assert.equal(apply(ref, rule).prompt, 'editor / Dialog / Dialog / paint');
  for (const change of [
    { mode: 'definition' },
    { enabled: false },
    { file: '{module}/views/{panel}.lua' },
    { file: 'editor/**/Other.lua' },
    { line: ['other:{symbol}'] },
    { symbols: ['size'] },
    { context: ['require("Other")'] },
    { candidates: ['dispatch("size")'] },
  ])
    assert.equal(apply(ref, { ...rule, ...change }).prompt, '', JSON.stringify(change));
  assert.equal(apply(ref, { ...rule, line: ['unrelated', 'self:paint'] }).matches.length, 1);
  assert.equal(apply(ref, { ...rule, context: ['getSurface()'] }).matches.length, 1);
  assert.equal(JSON.stringify(ref), before);
});

test('one moving path segment, optional folders, suffix captures and literal special characters', () => {
  const check = (file, pattern) =>
    apply({ ...ref, file: 'src/' + file }, { file: pattern, prompt: 'screen={screen}' }).prompt;
  assert.equal(check('ui/MenuVM.lua', 'ui/**/{screen}VM.lua'), 'screen=Menu');
  assert.equal(check('ui/x/v1/MenuVM.lua', 'ui/**/{screen}VM.lua'), 'screen=Menu');
  assert.equal(check('ui/x/v1/MenuVM.lua', 'ui/*/{screen}VM.lua'), '');
  assert.equal(check('ui/VM.lua', '**/{screen}VM.lua'), '');
  assert.equal(check('Menu.lua', '**/{screen}.lua'), 'screen=Menu');
  assert.equal(check('a[1]/menu.$&.lua', 'a[1]/{screen}.lua'), 'screen=menu.$&');
  assert.equal(check('ui/a.lua', 'ui/*.lua'), 'screen={screen}');
  assert.equal(check('ui/a.lua', 'ui/**'), 'screen={screen}');
});

test('bounded rules skip invalid filters without sending unscoped text', () => {
  const bad = [
    null,
    'no',
    {},
    { prompt: 'ungated' },
    { ...rule, prompts: 'typo' },
    { ...rule, line: [] },
    { ...rule, context: [' '] },
    { ...rule, candidates: [1] },
    { ...rule, symbols: ['.*'] },
    { ...rule, mode: 'search' },
    { ...rule, profile: '../config' },
    { ...rule, enabled: 1 },
    { ...rule, prompt: 'x'.repeat(769) },
    ...['/a', '../a', 'a//b', 'a/**/**/b', '{symbol}.lua', '{x}/{x}', 'a**', 'x\\y', '{x}{y}'].map(
      (file) => ({ ...rule, file }),
    ),
  ];
  const value = compileRules(bad, 'references');
  assert.equal(value.rules.length, 0);
  assert.equal(value.invalid.length, bad.length);
  assert.deepEqual(compileRules({}, 'references').rules, []);
  const long = compileRules(
    Array.from({ length: 33 }, () => rule),
    'references',
  );
  assert.equal(long.rules.length, 32);
  assert.deepEqual(long.invalid, ['33+']);
  const expanded = apply(
    ref,
    { ...rule, prompt: '{module}'.repeat(90) },
    { ...rule, prompt: 'x'.repeat(765) + '{x}' },
  );
  assert.equal(expanded.matches.length, 2);
  const huge = apply(ref, { ...rule, prompt: 'a'.repeat(760) + '{module}' }, { ...rule, prompt: 'ok' });
  assert.equal(huge.matches.length, 2);
  const overflow = apply(
    { ...ref, file: 'root/long-module-name/views/Panel.lua' },
    { ...rule, prompt: 'a'.repeat(760) + '{module}' },
    rule,
  );
  assert.equal(overflow.skipped, 1);
  assert.equal(overflow.matches.length, 1);
});
