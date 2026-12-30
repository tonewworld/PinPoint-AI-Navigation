const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { languages } = require('../out/core/languages');
const pkg = require('../package.json');
const root = path.resolve(__dirname, '..');
const properties = pkg.contributes.configuration.properties;
test('language manifest, bundled grammars, activation and rule schema agree', () => {
  const ids = languages.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(
    pkg.activationEvents,
    ids.map((id) => 'onLanguage:' + id),
  );
  assert.deepEqual(properties['pinpoint.languages'].default, ids);
  assert.deepEqual(properties['pinpoint.mouseLanguages'].items.enum, ids);
  assert.deepEqual(properties['pinpoint.projectSemantics'].items.properties.languages.items.enum, ids);
  for (const { grammar } of languages)
    if (grammar) {
      const wasm = path.join(root, 'out', 'runtime', 'tree-sitter-' + grammar + '.wasm');
      assert.ok(fs.existsSync(wasm), grammar);
    }
});
test('model routing and executable paths are user-only; no secret setting, workspace wildcard or silent profile activation', () => {
  for (const key of [
    'provider',
    'codexPath',
    'ripgrepPath',
    'magpieBaseUrl',
    'externalBaseUrl',
    'externalModel',
  ]) {
    assert.equal(properties['pinpoint.' + key].scope, 'machine');
  }
  assert.equal(pkg.capabilities.untrustedWorkspaces.supported, false);
  assert.equal(pkg.capabilities.virtualWorkspaces.supported, false);
  assert.equal(properties['pinpoint.useF12'].default, false);
  assert.equal(properties['pinpoint.preferLuaPinpoint'].default, true);
  for (const name of Object.keys(properties)) assert.doesNotMatch(name, /secret|password|apiKey|token/i);
  assert.ok(!pkg.activationEvents.includes('*'));
});
test('shortcuts are discoverable and language-scoped, and every command has both translations', () => {
  const translations = [require('../package.nls.json'), require('../package.nls.zh-cn.json')];
  const all = new Set(pkg.contributes.commands.map((c) => c.command));
  assert.equal(pkg.contributes.keybindings.find((k) => k.mac === 'cmd+enter').command, 'pinpoint.navigate');
  for (const { when, command } of pkg.contributes.keybindings) {
    assert.ok(all.has(command));
    assert.match(when, /editorLangId in pinpoint.activeLanguages/);
    assert.match(when, /!isInEmbeddedEditor/);
  }
  for (const [_, key] of JSON.stringify(pkg).matchAll(/%([A-Za-z.]+)%/g))
    for (const tr of translations) assert.ok(tr[key], key);
});
test('both README examples compile and apply to a representative path', () => {
  const { compileRules, matchRules } = require('../out/core/rules');
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    const raw = JSON.parse(text.match(/\x60{3}json\s*([\s\S]*?)\x60{3}/)[1]);
    const parsed = compileRules(raw['pinpoint.projectSemantics'], 'definition', 'typescript');
    assert.deepEqual(parsed.invalid, []);
    const input = {
      symbol: 'paint',
      file: 'root1/src/sample/views/ui.ts',
      top: [],
      around: ['currentCanvas.⟦paint⟧()'],
      candidates: [],
    };
    const selection = matchRules(input, parsed.rules, { index: 0, offset: 14 });
    assert.match(selection.prompt, /sample/);
    assert.match(selection.prompt, /paint/);
  }
});
