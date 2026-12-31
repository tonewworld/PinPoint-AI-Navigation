const test = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('./support.cjs');

test('only relevant registration evidence is sent for an injected alias, with dirty overrides and CRLF', async (t) => {
  const rule = { mode: 'definition', receiver: ['resolve('], prompt: 'Read the registry.' };
  const { run, abs } = await project(
    t,
    {
      'Main.lua':
        'local other=resolve("Unrelated")\nfunction Page:init()\n  self.surface=services:resolve("Surface")\nend\nfunction Page:show()\n  local layer = self.surface\n  layer:paint()\nend',
      'Registry.lua':
        '-- id="Surface", class="Comment"\r\nreturn {\r\n  {id = "Surface",\r\n   class = "drawing.Window", token = "not included"},\r\n  {id="Unrelated",class="SomethingElse"}\r\n}',
      'drawing/Window.lua': 'function Window:paint() end',
      'Other.lua': 'function Other:paint() end',
      'ignore/Bad.lua': 'return {id="Surface",class="NotIncluded"}',
    },
    { rules: [rule] },
  );
  const excluded = [abs('ignore')];
  const p = await run('Main.lua', 'paint', 0, { excluded });
  assert.equal(p.requests.length, 1);
  assert.equal(p.requests[0].projectConventions, rule.prompt);
  assert.deepEqual(p.requests[0].evidence, ['id = "Surface", class = "drawing.Window"']);
  assert.equal(p.candidates[0].file, abs('drawing/Window.lua'));
  assert.ok(!JSON.stringify(p.requests[0].evidence).includes('not included'));
  const dirty = new Map([[abs('Registry.lua'), 'local t={id="Surface",class="Updated"}']]);
  assert.deepEqual((await run('Main.lua', 'paint', 0, { dirty, excluded })).requests[0].evidence, [
    'id="Surface", class = "Updated"',
  ]);
  const unrelated = await run('Main.lua', 'paint', 0, {
    text: 'local other=resolve("Surface")\nwidget:paint()',
    excluded,
  });
  assert.equal(unrelated.requests[0].evidence, undefined);
  assert.equal(unrelated.requests[0].projectConventions, undefined);
});
test('Lua dispatch in both directions and model references receive the right prompts', async (t) => {
  const { run } = await project(
    t,
    {
      'cart/view/PanelVM.lua': 'function PanelVM:confirm() end\nself:callViewFunc("display")',
      'cart/view/Panel.lua': 'function Panel:display() end\nself:sendCommand("confirm")',
      'cart/model/Cart.lua': 'function Cart:save() end',
      'cart/Service.lua': 'self:getModel():save()',
      'other/Service.lua': 'other:save()',
    },
    {
      rules: [
        {
          mode: 'references',
          file: '{area}/model/*.lua',
          candidates: ['getModel():{symbol}'],
          profile: 'dataModel',
          prompt: 'Model from {area}',
          stop: true,
        },
        {
          mode: 'references',
          file: '{area}/view/*.lua',
          candidates: ['callViewFunc("{symbol}"', 'sendCommand("{symbol}"'],
          prompt: 'Views from {area}',
        },
        {
          mode: 'definition',
          line: ['callViewFunc("{symbol}"', 'sendCommand("{symbol}"'],
          prompt: 'Find {symbol}',
        },
      ],
    },
  );
  for (const [caller, def, symbol] of [
    ['Panel', 'PanelVM', 'confirm'],
    ['PanelVM', 'Panel', 'display'],
  ]) {
    const refs = await run('cart/view/' + def + '.lua', symbol);
    assert.equal(refs.requests[0].projectConventions, 'Views from cart');
    assert.equal(refs.candidates[0].occurrence.kind, 'dispatch');
    const dst = await run('cart/view/' + caller + '.lua', symbol);
    assert.equal(dst.requests[0].projectConventions, 'Find ' + symbol);
  }
  const models = await run('cart/model/Cart.lua', 'save');
  assert.equal(models.requests[0].profile, 'dataModel');
  assert.equal(models.requests[0].projectConventions, 'Model from cart');
  assert.equal(models.total, 2);
});
test('Lua declaration search preserves split headers and assignments while skipping large call-only sets', async (t) => {
  const { run } = await project(t, {
    'Caller.lua': 'api:launch()',
    'Split.lua': 'function Client:\r\n launch() end',
    'Field.lua': 'Service.launch -- slot\r\n = function() end',
    'Block.lua': 'function Owner:--[[\n]]launch() end',
    'Plain.lua': 'function Other:launch() end',
    'Dynamic.lua': 'function Sample\n  .launch() end',
    ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['a' + i + '.lua', 'local y = api:launch()'])),
  });
  const p = await run('Caller.lua', 'launch', 0, { maxFiles: 8 });
  assert.equal(p.total, 5);
  assert.equal(p.partial, false);
});
