import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const name = pkg.name + '-' + pkg.version + '.vsix';
await mkdir('dist', { recursive: true });
const output = path.join('dist', name);
const result = spawnSync(
  process.execPath,
  [
    path.resolve('node_modules/@vscode/vsce/vsce'),
    'package',
    '--no-dependencies',
    '--allow-missing-repository',
    '--no-rewrite-relative-links',
    '--out',
    output,
  ],
  { stdio: 'inherit' },
);
if (result.status !== 0) process.exit(result.status || 1);
const digest = createHash('sha256')
  .update(await readFile(output))
  .digest('hex');
await writeFile(output + '.sha256', digest + '  ' + name + '\n');
console.log('SHA-256', digest);
