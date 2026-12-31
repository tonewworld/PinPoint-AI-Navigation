// On-demand macOS benchmark. No downloads, user extensions, user workspaces or model calls.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = fileURLToPath(new URL('../', import.meta.url));
const app = '/Applications/Visual Studio Code.app';
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

const [extensionPath, size = '10000', count = '3'] = process.argv.slice(2);
const files = Number(size);
const rounds = Number(count);
assert.ok(
  extensionPath &&
    Number.isInteger(files) &&
    files >= 2 &&
    files <= 50000 &&
    Number.isInteger(rounds) &&
    rounds >= 1 &&
    rounds <= 10,
  'Usage: node scripts/compare-lua.mjs PATH_TO_EMMYLUA [files] [rounds]',
);
assert.equal(process.platform, 'darwin');
const runtime = fs.readFileSync(path.join(app, 'Contents/Resources/app/out/mainImpl.js'), 'utf8');
for (const flag of ['hidden-window', 'use-inmemory-secretstorage']) {
  assert.ok(runtime.includes('"' + flag + '"'), 'VS Code lacks --' + flag + '. No editor was started.');
}
const emmy = fs.realpathSync(extensionPath);
const manifest = read(path.join(emmy, 'package.json'));
assert.equal(manifest.publisher + '.' + manifest.name, 'tangzx.emmylua');
const server = execFileSync(path.join(emmy, 'server/emmylua_ls'), ['--version'], { encoding: 'utf8' }).trim();
const pkg = read(path.join(base, 'package.json'));
const work = fs.realpathSync(fs.mkdtempSync('/tmp/pinpoint-compare-'));
const root = path.join(work, 'fixture');
const paths = { baseline: path.join(work, 'blank'), pinpoint: path.join(work, 'extension'), emmy };
const sessions = [];
const meta = {
  files,
  rounds,
  platform: os.release(),
  arch: process.arch,
  pinpoint: pkg.version,
  emmy: manifest.version,
  server,
};
function fixture() {
  fs.mkdirSync(root);
  let bytes = 0,
    lines = 0;
  const add = (name, text) => {
    fs.writeFileSync(path.join(root, name + '.lua'), text);
    bytes += Buffer.byteLength(text);
    lines += text.split('\n').length - 1;
  };
  add('Main', 'local palette = require("Palette")\nlocal shade = palette:blendSwatch(12, 5)\nreturn shade\n');
  add(
    'Palette',
    'local Palette = {}\nfunction Palette:blendSwatch(a, b)\n    return (a + b) / 2\nend\nreturn Palette\n',
  );
  for (let i = 0; i < files - 2; i++) {
    const folder = 'group' + Math.floor(i / 100);
    if (i % 100 === 0) fs.mkdirSync(path.join(root, folder));
    const name = 'Brush' + i;
    let text = 'local ' + name + ' = { width = ' + ((i % 32) + 1) + ' }\n';
    for (const verb of ['fade', 'paint', 'mix', 'lighten', 'blend', 'darken']) {
      text += [
        '',
        'function ' + name + ':' + verb + '(color, scale)',
        '    local amount = self.width * scale',
        '    local value = color + amount',
        '    return math.min(255, value)',
        'end',
        '',
      ].join('\n');
    }
    add(folder + '/' + name, text + 'return ' + name + '\n');
  }
  Object.assign(meta, { bytes, lines });
}
function run(kind, round) {
  const dir = path.join(work, kind + round);
  const profile = path.join(dir, 'profile');
  const extensions = path.join(dir, 'extensions');
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.mkdirSync(extensions);
  write(path.join(profile, 'User', 'settings.json'), {
    'git.enabled': false,
    'workbench.startupEditor': 'none',
    'telemetry.telemetryLevel': 'off',
    'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false,
    'extensions.ignoreRecommendations': true,
    'workbench.enableExperiments': false,
    'update.mode': 'none',
    'chat.disableAIFeatures': true,
    'task.allowAutomaticTasks': 'off',
  });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.EMMY_DEV;
  delete env.EMMYLUALS_CONFIG;
  const args = [
    '-n',
    '-g',
    '-j',
    '-W',
    '-a',
    app,
    '--env',
    'PINPOINT_BENCH_DIR=' + dir,
    '--env',
    'PINPOINT_BENCH_KIND=' + kind,
    '--stdout',
    path.join(dir, 'stdout'),
    '--stderr',
    path.join(dir, 'stderr'),
    '--args',
    '--hidden-window',
    '--use-inmemory-secretstorage',
    '--user-data-dir=' + profile,
    '--extensions-dir=' + extensions,
    '--disable-extensions',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-updates',
    '--disable-experiments',
    '--disable-telemetry',
    // Keep gallery/alert fetches out of the disposable test window's startup.
    '--proxy-server=http://127.0.0.1:1',
    '--disable-backgrounding-occluded-windows',
    '--extensionDevelopmentPath=' + paths[kind],
    '--extensionTestsPath=' + path.join(base, 'scripts/compare-lua-host.cjs'),
    root,
  ];
  console.error(new Date().toISOString(), 'Measuring', files, round + 1, kind);
  execFileSync('/usr/bin/open', args, { env, timeout: 300000 });
  const failure = path.join(dir, 'failure.txt');
  if (fs.existsSync(failure)) throw new Error(fs.readFileSync(failure, 'utf8'));
  const result = read(path.join(dir, 'result.json'));
  assert.equal(result.kind, kind);
  sessions.push(result);
  console.error(
    kind,
    'idle MiB',
    result.samples.idle.map((s) => Math.round((s.hostBytes + s.workerBytes) / 1048576)),
    'first ms',
    result.jumps[0] ?? '-',
  );
}
try {
  execFileSync('/usr/bin/cc', [
    '-Wall',
    '-Wextra',
    '-Os',
    path.join(base, 'scripts/macos-footprint.c'),
    '-o',
    path.join(work, 'footprint'),
  ]);
  fs.mkdirSync(paths.baseline);
  write(path.join(paths.baseline, 'package.json'), {
    name: 'empty-control',
    publisher: 'example',
    version: '1.0.0',
    engines: { vscode: '^1.100.0' },
  });
  const vsix = path.join(base, 'dist', pkg.name + '-' + pkg.version + '.vsix');
  execFileSync('/usr/bin/unzip', ['-q', vsix, '-d', work]);
  fixture();
  for (let round = 0; round < rounds; round++) {
    const kinds = ['emmy', 'pinpoint', 'baseline'];
    for (let i = 0; i < 3; i++) run(kinds[(i + round) % 3], round);
  }
  console.log(JSON.stringify({ meta, sessions }, null, 2));
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
