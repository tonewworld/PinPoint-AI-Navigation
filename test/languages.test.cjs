const test = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('./support.cjs');
const { WorkerAnalyzer } = require('../out/worker/client');
const { languages, wordPattern } = require('../out/core/languages');
const { syntax } = require('../out/adapters/syntax');
const { lua } = require('../out/adapters/lua');
const { setTimeout: wait } = require('node:timers/promises');

const cases = [
  ['lua', 'local budget=3; do local budget=4; print(budget) end; print(budget); obj.budget=2; -- budget'],
  [
    'python',
    'def test(budget: int):\n    def inner(budget):\n        return budget\n    return budget + self.budget # budget',
  ],
  [
    'csharp',
    'class T { int F(int budget) { void Inner(int budget) {Print(budget);} return budget + this.budget; } }',
  ],
  ['javascript', 'function a(budget){ {let budget=1; log(budget);} return budget + this.budget; }'],
  ['javascriptreact', 'function A(budget){ const g=budget=><X data={budget}/>;return <X data={budget} />;}'],
  ['typescript', 'function a(budget:number){const f=(budget:number)=>budget;return budget+obj.budget;}'],
  [
    'typescriptreact',
    'function A(budget: number){ const g=(budget:number)=><X data={budget}/>;return <X data={budget} />;}',
  ],
  ['c', 'int f(int budget){ {int budget=3; log(budget);} return budget + obj.budget; }'],
  ['cpp', 'int F(int budget){ {int budget=1; print(budget);} return budget + this->budget; }'],
];
for (const [language, text] of cases) {
  test(language + ' · shadows, members and lexical references', async () => {
    const analyzer = language === 'lua' ? lua : syntax;
    const positions = [...text.matchAll(/budget/g)].map((m) => m.index);
    for (let i = 0; i < 4; i++) {
      const { binding } = await analyzer.analyze({
        file: 'test',
        language,
        text,
        offset: positions[i],
        symbol: 'budget',
      });
      const expected = i === 0 || i === 3 ? [0, 3] : [1, 2];
      assert.deepEqual(
        binding,
        { declaration: positions[expected[0]], uses: [positions[expected[1]]] },
        language + ' token ' + i,
      );
    }
  });
}
test('all advertised languages have exercised binding paths', () => {
  assert.deepEqual(languages.map((s) => s.id).sort(), cases.map((c) => c[0]).sort());
});
test('Unicode offsets use UTF-16, including CRLF and astral prefixes', async (t) => {
  const { run } = await project(t, {
    'a.ts': 'function 总数() {\r\n  const 图标 = "🌏"; const $名称 = 4; return $名称;\r\n}',
  });
  const result = await run('a.ts', '$名称');
  assert.equal(result.mode, 'references');
  assert.deepEqual(
    result.certain.map((h) => [h.row, h.col]),
    [[1, '  const 图标 = "🌏"; const $名称 = 4; return '.length]],
  );
  assert.deepEqual('总数 $名称'.match(wordPattern('typescript')), ['总数', '$名称']);
});
test('Python writes, lambdas and local imports do not turn into global candidate lists', async (t) => {
  const { run } = await project(
    t,
    { 'a.py': 'def calculate(amount):\n    amount = amount + 1\n    return amount\n' },
    {
      search: {
        find() {
          assert.fail('must not walk workspace');
        },
      },
    },
  );
  assert.equal((await run('a.py', 'amount')).certain.length, 3);
  assert.equal((await run('a.py', 'amount', 1)).certain[0].row, 0);
});
test('C# lambda variable, foreach and local declaration avoid retrieval', async (t) => {
  const { run } = await project(
    t,
    {
      'a.cs':
        'class Demo { void Run(){ var f = num => num * 2; foreach (var field in fields) { Print(field); } } }',
    },
    {
      search: {
        find() {
          assert.fail('unexpected search');
        },
      },
    },
  );
  for (const name of ['field', 'num']) assert.equal((await run('a.cs', name)).certain.length, 1);
});
test('worker starts on demand, rejects cancellation and releases the runtime', async (t) => {
  const analyzer = new WorkerAnalyzer(35);
  t.after(() => analyzer.dispose());
  assert.equal(analyzer.running, false);
  const input = { file: 'demo.cs', text: 'class Test{}', symbol: 'Test', language: 'csharp', offset: 6 };
  const abort = new AbortController();
  const work = analyzer.analyze(input, abort.signal);
  abort.abort();
  await assert.rejects(work, { name: 'AbortError' });
  assert.equal(analyzer.running, false);
  await analyzer.analyze(input, new AbortController().signal);
  assert.equal(analyzer.running, true);
  await wait(90);
  assert.equal(analyzer.running, false);
});
