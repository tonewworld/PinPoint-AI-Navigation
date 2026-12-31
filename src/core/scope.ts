import path from 'node:path';
import type { SearchScope } from './contracts';
import { scopeFor, within, ignoredDirectories } from './workspace';
import { fingerprint } from './text';

export interface LanguagePaths {
  sourceRoots?: Record<string, string[]>;
  exclude?: string[];
}
export interface FolderPaths {
  folder: string;
  roots: string[];
  exclude: string[];
  paths?: LanguagePaths;
}

export function validPaths(paths: LanguagePaths): boolean {
  const relative = (list: unknown, max: number) =>
    Array.isArray(list) &&
    list.length <= max &&
    list.every(
      (s) =>
        typeof s === 'string' &&
        s.trim() &&
        !s.includes('\0') &&
        !path.isAbsolute(s) &&
        !path.win32.parse(s).root &&
        !s.split(/[\\/]/).includes('..'),
    );
  const roots = paths?.sourceRoots;
  return (
    !!paths &&
    typeof paths === 'object' &&
    !Array.isArray(paths) &&
    Object.keys(paths).every((k) => k === 'sourceRoots' || k === 'exclude') &&
    (roots === undefined ||
      (!!roots &&
        typeof roots === 'object' &&
        !Array.isArray(roots) &&
        Object.entries(roots).every(
          ([folder, list]) => !!folder && !/[\\/]/.test(folder) && relative(list, 16),
        ))) &&
    (paths.exclude === undefined || relative(paths.exclude, 64))
  );
}

/** Combine already selected VS Code folders. A language profile can only narrow
 * a folder's configured roots. Exclusions stay relative to their own roots. */
export async function workspaceScope(
  folders: FolderPaths[],
  boundaries = folders.map((f) => f.folder),
): Promise<SearchScope> {
  const roots = new Set<string>(),
    excluded = new Set<string>();
  for (const { folder, roots: dirs, exclude, paths } of folders) {
    if (
      !validPaths({ sourceRoots: { folder: dirs }, exclude }) ||
      (paths !== undefined && !validPaths(paths))
    )
      throw new Error('Check relative paths in Pinpoint settings.');
    const base = await scopeFor(folder, dirs, exclude);
    const name = path.basename(folder);
    const byName = paths?.sourceRoots;
    const requested = byName && Object.hasOwn(byName, name) ? byName[name] : [];
    const specific = requested.length ? await scopeFor(folder, requested, []) : base;
    for (const dir of base.excluded) excluded.add(dir);
    for (const dir of specific.roots) {
      for (const entry of paths?.exclude ?? []) excluded.add(path.resolve(dir, entry));
      for (const other of base.roots) {
        const root = dir === other || within(other, dir) ? dir : within(dir, other) ? other : undefined;
        if (!root || boundaries.some((b) => within(folder, b) && (root === b || within(b, root)))) continue;
        for (const entry of [...exclude, ...(paths?.exclude ?? [])]) excluded.add(path.resolve(root, entry));
        roots.add(root);
      }
    }
  }
  if (!roots.size) throw new Error('No source directories match the selected language.');
  return { roots: [...roots], excluded: [...excluded], ignored: ignoredDirectories, boundaries };
}

/** Never reuse outbound permission after broadening the search or changing providers. */
export function permissionKey(scope: SearchScope, service: string) {
  return fingerprint([scope.roots, scope.excluded, scope.ignored, scope.boundaries, service]);
}
