import { isDeepStrictEqual } from 'node:util';
import { compileRules } from './rules';
import { validPaths, type LanguagePaths } from './scope';

export type Preferences = Record<string, unknown>;
export type Scope = 'user' | 'workspace' | 'folder';
const shared = ['projectSemantics', 'projectSemanticsEnabled'];
const machine = [
  'provider',
  'magpieBaseUrl',
  'magpieModel',
  'externalBaseUrl',
  'externalModel',
  'model',
  'effort',
  'codexPath',
  'ripgrepPath',
  'cache',
  'cacheDays',
  'hover',
  'timeoutMs',
  'confidenceThreshold',
];
export const legacyKeys = [...machine, ...shared, 'sourceRoots', 'exclude', 'mouseNavigation'];
export const destinationKeys = [
  ...machine,
  ...shared,
  'languagePaths',
  'mouseLanguages',
  'f12Languages',
  'crossFolderLanguages',
];

const object = (v: unknown): v is Preferences => !!v && typeof v === 'object' && !Array.isArray(v);
function mergeRules(previous: unknown, current: unknown, keepDisabled: boolean) {
  if (!Array.isArray(previous) || !Array.isArray(current))
    throw new Error('Expected a list of project rules.');
  const result = [...current];
  for (const rule of previous) {
    if (!object(rule)) throw new Error('Invalid Lua Pinpoint rule.');
    const next = { ...rule, languages: ['lua'], ...(keepDisabled ? { enabled: false } : {}) };
    const validation = compileRules([{ ...next, enabled: true }], 'references', 'lua');
    if (validation.invalid.length || (rule.enabled !== undefined && typeof rule.enabled !== 'boolean'))
      throw new Error('Invalid Lua Pinpoint rule. Check the original settings before importing.');
    if (!result.some((r) => isDeepStrictEqual(r, next))) result.push(next);
  }
  if (result.length > 32)
    throw new Error('Import would exceed the limit of 32 rules. No rules were dropped.');
  return result;
}

/** Accept explicit values from one settings layer only. Never promote workspace
 * values into user paths, service configuration, executable paths or permissions. */
export function migrateSettings(
  scope: Scope,
  legacy: Preferences,
  current: Preferences,
  options: {
    includeShortcuts?: boolean;
    crossFolder?: boolean;
  } = {},
) {
  const patch: Preferences = {};
  const add = (key: string, value: unknown) => {
    if (current[key] === undefined && value !== undefined) patch[key] = value;
  };
  if (scope === 'user') {
    for (const key of machine) add(key, legacy[key]);
    if (options.includeShortcuts) {
      add('f12Languages', ['lua']);
      if (legacy.mouseNavigation === false) add('mouseLanguages', []);
    }
    if (legacy.sourceRoots !== undefined || legacy.exclude !== undefined) {
      const paths: LanguagePaths = {};
      if (legacy.sourceRoots !== undefined)
        paths.sourceRoots = legacy.sourceRoots as LanguagePaths['sourceRoots'];
      if (legacy.exclude !== undefined) paths.exclude = legacy.exclude as string[];
      if (!validPaths(paths)) throw new Error('Invalid Lua source roots or exclusions.');
      const existing = current.languagePaths ?? {};
      if (!object(existing)) throw new Error('Invalid Pinpoint language paths.');
      if (!Object.hasOwn(existing, 'lua')) patch.languagePaths = { ...existing, lua: paths };
    }
  }
  if (scope === 'workspace' && options.crossFolder) add('crossFolderLanguages', ['lua']);
  if (legacy.projectSemantics !== undefined) {
    const existing = current.projectSemantics ?? [];
    const keepDisabled =
      legacy.projectSemanticsEnabled === false &&
      current.projectSemanticsEnabled !== false &&
      (current.projectSemanticsEnabled === true || (Array.isArray(existing) && existing.length > 0));
    const rules = mergeRules(legacy.projectSemantics, existing, keepDisabled);
    if (!isDeepStrictEqual(rules, existing)) patch.projectSemantics = rules;
  }
  if (
    typeof legacy.projectSemanticsEnabled === 'boolean' &&
    !(Array.isArray(current.projectSemantics) && current.projectSemantics.length)
  )
    add('projectSemanticsEnabled', legacy.projectSemanticsEnabled);
  return patch;
}
