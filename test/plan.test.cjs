const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { project } = require('./support.cjs');
const { scopeFor } = require('../out/core/workspace');

test('C# unique spelling is insufficient to bind a delegate to an unrelated method', async (t) => {
  const { run } = await project(t, {
    'UI.cs': 'class UI { Action onComplete; void Play(){ onComplete?.Invoke(); } }',
    'Service.cs': 'class Service { public void Invoke() {} }',
    'Other.cs': '// void Invoke() {}\nclass Other { string note = "Invoke"; }',
  });
  const plan = await run('UI.cs', 'Invoke');
  assert.equal(plan.certain.length, 0);
  assert.equal(plan.requests.length, 1);
  assert.equal(plan.requests[0].candidates.length, 1);
  assert.match(plan.requests[0].target, /onComplete/);
  assert.match(plan.requests[0].candidates[0][3], /Service/);
});
test('overloads stay ambiguous but same-file this calls are retained on overflow', async (t) => {
  const hits = Array(112).fill('this.Refresh();').join('\n');
  const { run } = await project(t, {
    'View.cs': 'class View { public void Refresh(){} void Show(){\n' + hits + '\n} }',
    'Another.cs': 'class Other { void Run(){\n' + 'v.Refresh();\n'.repeat(175) + '} }',
    'Service.cs': 'class Service {void Add(int v){} void Add(float v){} void Run(){ this.Add(3); }}',
  });
  const result = await run('View.cs', 'Refresh');
  assert.equal(result.total, 287);
  assert.equal(result.certain.length, 112);
  assert.deepEqual(
    result.requests.map((r) => r.candidates.length),
    [80, 80, 15],
  );
  assert.equal(result.partial, false);
  const capped = await run('View.cs', 'Refresh', 0, { maxBatches: 1 });
  assert.equal(capped.certain.length, 112);
  assert.equal(capped.partial, true);
  const overloaded = await run('Service.cs', 'Add', 2);
  assert.equal(overloaded.certain.length, 0);
  assert.equal(overloaded.candidates.length, 2);
});
test('exact relative imports disambiguate exported names across JS/TS and Python', async (t) => {
  const { run, abs } = await project(t, {
    'src/read.ts': 'import { paint } from "./view";\npaint()',
    'src/view.js': 'export function paint() {}',
    'other.jsx': 'export function paint() {return <a/>}',
    'src/demo.py': 'from .view import paint\npaint()',
    'src/view.py': 'def paint(): pass',
    'fake.py': 'def paint(): pass',
  });
  for (const [file, target] of [
    ['src/read.ts', 'src/view.js'],
    ['src/demo.py', 'src/view.py'],
  ]) {
    const p = await run(file, 'paint', 1);
    assert.equal(p.mode, 'definition');
    assert.equal(p.certain[0]?.file, abs(target));
    assert.equal(p.requests.length, 0);
    const refs = await run(target, 'paint');
    assert.equal(refs.mode, 'references');
    assert.equal(refs.certain.length, 2);
  }
});
test('C and C++ select definitions, keep forward declarations, reject literals', async (t) => {
  const { run } = await project(t, {
    'main.cpp': 'void Main(){ draw(1); }',
    'lib.cpp': 'void draw(int x) {}',
    'lib.hpp': 'void draw(int x);',
    'foo.c': 'char *s="draw(1)"; /* void draw(); */',
  });
  const p = await run('main.cpp', 'draw');
  assert.equal(p.total, 2);
  assert.deepEqual(
    p.candidates.map((c) => c.occurrence.kind),
    ['function', 'prototype'],
  );
  assert.equal((await run('lib.cpp', 'draw')).total, 1);
  await assert.rejects(run('foo.c', 'draw'), /identifier/);
});
test('Lua require, dispatch, self calls and comments', async (t) => {
  const { run, abs } = await project(t, {
    'Use.lua': 'local v = require("View")\nv:render()\nv:dispatch("render")\n-- v:render()',
    'View.lua':
      'local View={}\nfunction View:render() end\nfunction View:show() self:render() end\nreturn View',
    'Other.lua': 'local Other={}\nfunction Other:render() end\nreturn Other',
  });
  assert.equal((await run('Use.lua', 'render')).certain[0].file, abs('View.lua'));
  const refs = await run('View.lua', 'render');
  assert.equal(refs.certain.length, 2);
  assert.equal(refs.total, 3);
  assert.equal(refs.candidates[0].occurrence.kind, 'dispatch');
  await assert.rejects(run('Use.lua', 'render', 2), /identifier/);
});
test('dirty documents override saved results, and new unsaved matches are considered', async (t) => {
  const { run, abs } = await project(t, {
    'Use.cs': 'class A { void Go(){ svc.Draw(); } }',
    'Old.cs': 'class Old { public void Draw(){} }',
    'New.cs': 'class New {}',
  });
  const p = await run('Use.cs', 'Draw', 0, {
    dirty: new Map([
      [abs('Old.cs'), 'class Old{}'],
      [abs('New.cs'), 'class New{ public void Draw(){} }'],
    ]),
  });
  assert.equal(p.candidates.length, 1);
  assert.equal(p.candidates[0].file, abs('New.cs'));
});
test('skip ignored directories and symlinks, protect origin and search roots', async (t) => {
  const { run, abs, root } = await project(t, {
    'Use.py': 'go()',
    'vendor/a.py': 'def go(): pass',
    'private/test.py': 'def go(): pass',
  });
  await fs.symlink(abs('private'), abs('external'), process.platform === 'win32' ? 'junction' : 'dir');
  const p = await run('Use.py', 'go', 0, { excluded: [abs('private')] });
  assert.equal(p.total, 0);
  await assert.rejects(scopeFor(root, ['external'], []), /real directories/);
  await assert.rejects(scopeFor(root, ['../escape'], []), /relative/);
  await assert.rejects(run('Use.py', 'go', 0, { file: path.join(root, 'external', 'test.py') }), /inside/);
});
test('language-filtered rule sent only for matching ambiguous requests', async (t) => {
  const rules = [
    { languages: ['python'], symbols: ['draw'], prompt: 'never send' },
    {
      languages: ['typescript'],
      file: 'src/{module}.ts',
      receiver: ['button'],
      prompt: 'Use {module}.{symbol}.',
    },
  ];
  const { run } = await project(
    t,
    { 'src/Form.ts': 'button.draw()', 'Other.ts': 'class Button { draw(){} }' },
    { rules },
  );
  const p = await run('src/Form.ts', 'draw');
  assert.equal(p.requests[0].projectConventions, 'Use Form.draw.');
});
test('C prefers an exact body to a header, retains header-only APIs and respects internal linkage', async (t) => {
  const fixture = require('./examples.cjs').find((s) => s.language === 'c');
  const { run, abs, write } = await project(t, fixture.files);
  const result = await run(fixture.caller, 'paint');
  assert.deepEqual(
    result.candidates.map((c) => c.file),
    [abs('canvas.c')],
  );
  const refs = await run('canvas.c', 'paint');
  assert.deepEqual(
    refs.candidates.map((c) => c.file),
    [abs('main.c'), abs('main.c')],
  );
  const inside = await run('house.c', 'paint');
  assert.equal(inside.certain[0].file, abs('house.c'));
  await write('canvas.c', '');
  const fallback = await run('main.c', 'paint');
  assert.deepEqual(
    fallback.candidates.map((c) => c.file),
    [abs('canvas.h')],
  );
});
test('pointer return types keep parameters in the implementation scope', async (t) => {
  const { run } = await project(t, { 'foo.cpp': 'int* get(int *pointer){ return pointer; }' });
  const found = await run('foo.cpp', 'pointer');
  assert.equal(found.certain.length, 1);
});

test('Lua callback values resolve both ways without confusing member chains', async (t) => {
  const { run } = await project(t, {
    'Bus.lua':
      'local Bus={}\nfunction Bus:init()\n  register(self.onMessage, self)\n  register(self.child.onMessage, self.child)\nend\nfunction Bus:onMessage() end\nreturn Bus',
  });
  const refs = await run('Bus.lua', 'onMessage', 2);
  assert.deepEqual(
    refs.certain.map((p) => p.row),
    [2],
  );
  assert.equal(refs.candidates.length, 1);
  const callback = await run('Bus.lua', 'onMessage');
  assert.equal(callback.certain[0]?.row, 5);
});
test('a C# partial class may have an overload in another file', async (t) => {
  const { run } = await project(t, {
    'One.cs': 'partial class View {void Paint(string s){} void Run(){ this.Paint(1); }}',
    'Two.cs': 'partial class View {void Paint(int layer){} }',
  });
  const def = await run('One.cs', 'Paint', 1);
  assert.equal(def.certain.length, 0);
  assert.equal(def.candidates.length, 2);
});
test('a bare function call in its own module can be verified without a gateway', async (t) => {
  const { run } = await project(t, {
    'one.py': 'def render(): pass\nrender()',
    'second.py': 'def render(): pass',
    'main.ts': 'function openTab() {}\nopenTab();',
    'other.ts': 'export function openTab() {}',
  });
  for (const [file, symbol] of [
    ['one.py', 'render'],
    ['main.ts', 'openTab'],
  ]) {
    const result = await run(file, symbol, 1);
    assert.equal(result.certain[0]?.row, 0);
    assert.equal(result.requests.length, 0);
  }
});

test('an oversized unsaved file cannot block a local or leak an obsolete saved target', async (t) => {
  const { run, abs } = await project(t, {
    'use.ts': 'service.launch()',
    'old.ts': 'class Old { launch() {} }',
    'current.ts': 'class Current { launch() {} }',
    'local.ts': 'function f(n){ return n; }',
  });
  const dirty = new Map([[abs('old.ts'), null]]);
  const result = await run('use.ts', 'launch', 0, { dirty });
  assert.deepEqual(
    result.candidates.map((c) => c.file),
    [abs('current.ts')],
  );
  assert.equal(result.partial, true);
  const local = await run('local.ts', 'n', 0, { dirty, offset: 'function f('.length });
  assert.equal(local.partial, false);
  assert.equal(local.certain.length, 1);
});
