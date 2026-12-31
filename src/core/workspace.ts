import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import type { Query, SearchPattern, SearchScope, Snapshot } from './contracts';
import { extensions, languageFor, spec } from './languages';
import { fingerprint, normalized } from './text';

const run = promisify(execFile);
export const MAX_SEARCH_BYTES = 16 * 1024 * 1024;
export const MAX_BYTES = 2 * 1024 * 1024;
export const ignoredDirectories = [
  '.git',
  '.svn',
  '.hg',
  '.venv',
  'venv',
  'node_modules',
  '__pycache__',
  'vendor',
  'bin',
  'obj',
  'dist',
  'build',
  'coverage',
  'Library',
  'Temp',
  'target',
  'out',
  'DerivedData',
  '.cache',
];
export const configNames = [
  'tsconfig.json',
  'jsconfig.json',
  'package.json',
  'pyproject.toml',
  'pyrightconfig.json',
  'Directory.Build.props',
  'global.json',
  'compile_commands.json',
  'CMakeLists.txt',
  '.gitignore',
  '.ignore',
  '.rgignore',
];
export const configExtensions = ['csproj', 'asmdef', 'asmref', 'props'];
export const within = (root: string, file: string) => {
  const rel = path.relative(root, file);
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
};
function child(root: string, relative: string) {
  if (
    typeof relative !== 'string' ||
    !relative.trim() ||
    path.isAbsolute(relative) ||
    relative.split(/[\\/]/).includes('..') ||
    relative.includes('\0')
  )
    throw new Error('Source paths must be relative to the workspace.');
  const resolved = path.resolve(root, relative);
  if (root !== resolved && !within(root, resolved))
    throw new Error('Source paths must be relative to the workspace.');
  return resolved;
}
/** Refuse symlinked source roots as well as symlinked files, including intermediate folders. */
export async function scopeFor(
  workspace: string,
  folders: string[],
  exclude: string[],
): Promise<SearchScope> {
  const root = await fs.realpath(workspace);
  const roots = [...new Set(folders.length ? folders.map((p) => child(workspace, p)) : [workspace])];
  for (const dir of roots) {
    const actual = await fs.realpath(dir);
    if (
      path.relative(root, actual) !== path.relative(workspace, dir) ||
      !(await fs.stat(dir)).isDirectory()
    ) {
      throw new Error('Source roots must be real directories inside this workspace.');
    }
  }
  return {
    roots,
    excluded: roots.flatMap((r) => exclude.map((p) => child(r, p))),
    ignored: ignoredDirectories,
  };
}
export function rootOf(file: string, scope: SearchScope) {
  const root = scope.roots.find(
    (r) => within(r, file) && !scope.boundaries?.some((b) => within(r, b) && within(b, file)),
  );
  if (!root || scope.excluded.some((e) => e === file || within(e, file))) return;
  const parts = path.relative(root, file).split(path.sep);
  if (
    parts.some((part) => part.startsWith('.') || scope.ignored.includes(part)) ||
    /(\.min\.[cm]?js|\.g(?:enerated)?\.cs|\.designer\.cs|\.pb\.(cc|h)|\.generated\.\w+)$/i.test(file)
  )
    return;
  return root;
}
export function inScope(file: string, scope: SearchScope, language: string) {
  const actual = languageFor(file, language);
  return !!actual && spec(actual).family === spec(language).family && !!rootOf(file, scope);
}
export function label(file: string, scope: SearchScope) {
  const root = rootOf(file, scope);
  if (!root) throw new Error('Path outside the selected source roots.');
  return 'root' + (scope.roots.indexOf(root) + 1) + '/' + path.relative(root, file).split(path.sep).join('/');
}
export async function safeFile(file: string, scope: SearchScope) {
  const root = rootOf(file, scope);
  if (!root) return false;
  try {
    const [base, real] = await Promise.all([fs.realpath(root), fs.realpath(file)]);
    if (path.relative(base, real) !== path.relative(root, file)) return false;
    const stat = await fs.stat(real);
    return stat.isFile() && stat.size <= MAX_BYTES;
  } catch {
    return false;
  }
}
export async function readSource(file: string, q: Query, signal: AbortSignal): Promise<Snapshot | undefined> {
  if (!inScope(file, q, q.language) || !(await safeFile(file, q))) return;
  const pending = q.dirty.get(file);
  if (pending === null) return;
  const text = pending ?? normalized(await fs.readFile(file, { encoding: 'utf8', signal }));
  if (text.includes('\0') || Buffer.byteLength(text) > MAX_BYTES) return;
  return { file, text, language: languageFor(file, q.language)! };
}
export function findRipgrep(appRoot: string, custom = '') {
  if (custom && !path.isAbsolute(custom)) throw new Error('Use an absolute ripgrep path.');
  if (custom) return custom;
  const exe = process.platform === 'win32' ? 'rg.exe' : 'rg';
  const paths = ['node_modules.asar.unpacked', 'node_modules'].flatMap((parent) => {
    const prefix = path.join(appRoot, parent, '@vscode');
    return [
      path.join(prefix, 'ripgrep-universal', 'bin', process.platform + '-' + process.arch, exe),
      path.join(prefix, 'ripgrep', 'bin', exe),
    ];
  });
  return paths.find((p) => require('node:fs').existsSync(p)) ?? exe;
}
export interface FileSearch {
  find(q: Query, signal: AbortSignal, pattern?: SearchPattern): Promise<string[]>;
}
export class Ripgrep implements FileSearch {
  constructor(private readonly executable: string) {}
  async find(q: Query, signal: AbortSignal, pattern?: SearchPattern) {
    const args = [
      '--no-config',
      '--no-follow',
      '--files-with-matches',
      '--null',
      ...extensions(q.language).flatMap((ext) => ['--iglob', '*.' + ext]),
      ...q.ignored.flatMap((dir) => ['-g', '!**/' + dir + '/**']),
    ];
    if (pattern) args.push('--multiline');
    else {
      args.push('--fixed-strings');
      if (!q.symbol.includes('$')) args.push('--word-regexp');
    }
    args.push('-e', pattern?.regex ?? q.symbol, '--', ...q.roots);
    let stdout = '';
    try {
      ({ stdout } = await run(this.executable, args, {
        encoding: 'utf8',
        signal,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      }));
    } catch (err) {
      signal.throwIfAborted();
      const code = (err as NodeJS.ErrnoException).code;
      if (Number(code) !== 1)
        throw new Error(
          code === 'ENOENT'
            ? 'ripgrep was not found. Set pinpoint.ripgrepPath.'
            : code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
              ? 'Too many files. Narrow the source roots.'
              : 'Local search failed. Check the search roots and access permissions.',
        );
    }
    const files = new Set(
      stdout.split('\0').filter((f) => f && inScope(f, q, q.language) && !q.dirty.has(f)),
    );
    for (const [file, text] of q.dirty)
      if (
        text &&
        (pattern ? pattern.includes(text) : text.includes(q.symbol)) &&
        inScope(file, q, q.language)
      )
        files.add(file);
    files.delete(q.file);
    return [...files];
  }
}

/** Metadata only. Never execute project code, load plugins or evaluate build files. */
export async function configStamp(file: string, workspace: string) {
  const dirs: string[] = [];
  for (let dir = path.dirname(file); within(workspace, dir) && dirs.length < 24; dir = path.dirname(dir))
    dirs.push(dir);
  dirs.push(workspace);
  const records = await Promise.all(
    dirs.map(async (dir) => {
      const names = await fs.readdir(dir).catch(() => [] as string[]);
      return Promise.all(
        names
          .filter((n) => configNames.includes(n) || configExtensions.includes(path.extname(n).slice(1)))
          .sort()
          .slice(0, 64)
          .map(async (name) => {
            const stat = await fs.lstat(path.join(dir, name)).catch(() => undefined);
            return [name, stat?.size, stat?.mtimeMs];
          }),
      );
    }),
  );
  return fingerprint(records);
}
