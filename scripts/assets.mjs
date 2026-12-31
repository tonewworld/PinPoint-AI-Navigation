// Distribute only the WebAssembly runtime and the grammars used by Pinpoint.
// Native bindings, compilers and packaging dependencies stay on the build machine.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const directory = 'out/runtime';
await mkdir(directory, { recursive: true });
const assets = {
  'web-tree-sitter': ['web-tree-sitter.cjs', 'web-tree-sitter.wasm'],
  ...Object.fromEntries(
    ['c', 'cpp', 'c-sharp', 'javascript', 'python', 'typescript'].map((key) => [
      'tree-sitter-' + key,
      ['tree-sitter-' + key.replace('-', '_') + '.wasm'],
    ]),
  ),
};
assets['tree-sitter-typescript'].push('tree-sitter-tsx.wasm');
const notices = ['Pinpoint · Third-party software notices\n'];
for (const [pkg, files] of Object.entries(assets)) {
  const from = join('node_modules', pkg);
  for (const file of files) await copyFile(join(from, file), join(directory, file));
  const license = await readFile(join(from, 'LICENSE'), 'utf8');
  notices.push(pkg + ' ' + manifest.devDependencies[pkg] + '\n\n' + license.trim() + '\n');
}
await writeFile(join(directory, 'ThirdPartyNotices.txt'), notices.join('\n'));
await mkdir('out/models', { recursive: true });
for (const name of [
  'definition.txt',
  'references.txt',
  'lua-definition.txt',
  'lua-references.txt',
  'lua-data-model.txt',
  'choice.json',
]) {
  await copyFile(join('src/models', name), join('out/models', name));
}
