// Synthetic Lua bindings only. This script never reads VS Code settings or API keys.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { project } from '../test/support.cjs';
const require = createRequire(import.meta.url);
const { resolve } = require('../out/core/engine');
const { createModel } = require('../out/models');
const { profile, instructions } = require('../out/models/config');

const live = process.argv[2] === '--live-magpie';
if (process.argv[2] && (!live || !process.argv[3]))
  throw new Error('Use --live-magpie <full-model-id> or omit the arguments.');
const gateway = {
  provider: 'magpie',
  magpieBaseUrl: 'http://127.0.0.1:3425/v1',
  magpieModel: process.argv[3],
};
const model = live ? createModel(profile({ get: (key) => gateway[key] }), async () => undefined) : undefined;
const files = {
  'cart/model/Cart.lua': 'function Cart:save() end',
  'cart/Service.lua': 'self:getModel():save()\nself:getModel():save()',
  'notes/Service.lua': 'self:getModel():save()',
  'cart/view/PanelVM.lua': 'function PanelVM:confirm() end\nself:callViewFunc("display")',
  'cart/view/Panel.lua': 'function Panel:display() end\nself:sendCommand("confirm")',
  'notes/view/PanelVM.lua': 'function PanelVM:confirm() end\nself:callViewFunc("display")',
  'notes/view/Panel.lua': 'function Panel:display() end\nself:sendCommand("confirm")',
  'Main.lua': 'local layer = services:resolve("Surface")\nlayer:paint()',
  'Registry.lua': 'return {{id="Surface", class="drawing.Window"}}',
  'drawing/Window.lua': 'function Window:paint() end',
  'world/House.lua': 'function House:paint() end',
};
const rules = [
  {
    mode: 'references',
    file: '{area}/model/*.lua',
    candidates: ['getModel():{symbol}'],
    profile: 'dataModel',
    prompt: 'Only getModel() in {area}/Service.lua supplies the {area} model.',
    stop: true,
  },
  {
    mode: 'references',
    file: '{area}/view/*.lua',
    candidates: ['callViewFunc("{symbol}"', 'sendCommand("{symbol}"'],
    prompt:
      'Within {area}/view, PanelVM calls Panel via callViewFunc. Panel calls PanelVM via sendCommand. Require the same folder.',
  },
  {
    mode: 'definition',
    file: '{area}/view/*.lua',
    line: ['callViewFunc("{symbol}"', 'sendCommand("{symbol}"'],
    prompt: 'In {area}/view, callViewFunc targets the sibling Panel. sendCommand targets PanelVM.',
  },
  { mode: 'definition', receiver: ['resolve('], prompt: 'Use the registry to find the receiver class.' },
];
const todo = [
  ['cart/model/Cart.lua', 'save', ['cart/Service.lua:1', 'cart/Service.lua:2']],
  ['cart/view/PanelVM.lua', 'confirm', ['cart/view/Panel.lua:2']],
  ['cart/view/Panel.lua', 'display', ['cart/view/PanelVM.lua:2']],
  ['cart/view/Panel.lua', 'confirm', ['cart/view/PanelVM.lua:1']],
  ['cart/view/PanelVM.lua', 'display', ['cart/view/Panel.lua:1']],
  ['Main.lua', 'paint', ['drawing/Window.lua:1']],
];

const cleanup = [];
try {
  const ctx = await project({ after: (fn) => cleanup.push(fn) }, files, { rules });
  for (const [name, symbol, expected] of todo) {
    const labels = (items) =>
      items
        .map((item) => path.relative(ctx.root, item.file).split(path.sep).join('/') + ':' + (item.row + 1))
        .sort();
    const plan = await ctx.run(name, symbol);
    const candidates = labels([...plan.certain, ...plan.candidates]);
    assert.ok(expected.every((item) => candidates.includes(item)));
    assert.equal(plan.requests.length, 1);
    const request = plan.requests[0];
    assert.ok(request.projectConventions);
    if (name === 'Main.lua') assert.ok(request.evidence?.length);
    const template = path.basename(instructions(request));
    if (model) {
      const result = await resolve(
        ctx.query(name, symbol),
        {
          ...ctx.deps,
          model,
          threshold: 85,
          days: 30,
          check() {},
          approve: async () => true,
          pick: async () => undefined,
        },
        AbortSignal.timeout(30000),
      );
      assert.deepEqual(labels(result?.targets ?? []), expected, name + ' · ' + symbol);
    }
    console.log(name, symbol, template, model ? 'exact match' : 'all targets present');
  }
} finally {
  for (const fn of cleanup.reverse()) await fn();
}
