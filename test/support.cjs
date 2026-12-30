const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const { policyFor } = require('../out/adapters/evidence');
const { WorkerAnalyzer } = require('../out/worker/client');
const { Ripgrep, findRipgrep, scopeFor } = require('../out/core/workspace');
const { languageFor } = require('../out/core/languages');
const { plan } = require('../out/core/plan');
const rg = findRipgrep(
  '/Applications/Visual Studio Code.app/Contents/Resources/app',
  process.env.PINPOINT_RG,
);

async function project(t, files, settings = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pinpoint-unit-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const abs = (name) => path.join(root, name);
  async function write(file, text) {
    await fs.mkdir(path.dirname(abs(file)), { recursive: true });
    await fs.writeFile(abs(file), text);
  }
  for (const [file, text] of Object.entries(files)) await write(file, text);
  const analyzer = new WorkerAnalyzer();
  const deps = { analyzer, policyFor, search: new Ripgrep(rg), rules: [], ...settings };
  t.after(() => analyzer.dispose());
  const scope = await scopeFor(root, [], []);
  const query = (file, symbol, index = 0, overrides = {}) => {
    const text = overrides.text ?? files[file];
    let offset = -1;
    for (let i = 0; i <= index; i++) offset = text.indexOf(symbol, offset + 1);
    if (offset < 0) throw new Error('test symbol not found');
    return {
      ...scope,
      file: abs(file),
      text,
      language: languageFor(file),
      action: 'navigate',
      symbol,
      offset,
      dirty: new Map(),
      maxFiles: 120,
      maxBatches: 3,
      configStamp: 'fixtures',
      ...overrides,
    };
  };
  const run = (...args) => plan(query(...args), deps, new AbortController().signal);
  return { query, run, root, abs, write, deps };
}
module.exports = { project, rg };
