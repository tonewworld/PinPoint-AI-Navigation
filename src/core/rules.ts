import path from 'node:path';
import { supported } from './languages';
import type { Payload } from './contracts';

const MAX_RULES = 32;
const MAX_SELECTED = 2;
const MAX_PROMPT = 768;
const filters = ['symbols', 'line', 'receiver', 'context', 'candidates'] as const;
type Filter = (typeof filters)[number];
type Segment = string | { prefix: string; suffix: string; name?: string };
type Vars = Record<string, string>;
interface Rule extends Partial<Record<Filter, string[]>> {
  profile?: 'general' | 'dataModel';
  index: number;
  name?: string;
  enabled?: boolean;
  mode?: string;
  languages?: string[];
  file?: Segment[];
  prompt: string;
  stop?: boolean;
}
interface Hit {
  profile?: Rule['profile'];
  index: number;
  name?: string;
  prompt: string;
}

const fields = new Set([
  'languages',
  'name',
  'enabled',
  'mode',
  'file',
  'prompt',
  'stop',
  'profile',
  ...filters,
]);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max && !!v.trim();

// Each segment has at most one wildcard or named capture. A single ** can
// consume directories in the middle. No user regex, glob expansion or I/O.
function parsePath(pattern: unknown): Segment[] | undefined {
  if (!text(pattern, 256) || pattern.includes('\\')) return;
  const parts = pattern.split('/');
  const names = new Set(['symbol', 'stem']);
  if (parts.indexOf('**') !== parts.lastIndexOf('**')) return;
  const segments: Segment[] = [];
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return;
    if (part === '**') {
      segments.push('**');
      continue;
    }
    const match = /^([^*{}]*)(?:([*]|\{([A-Za-z_]\w*)\})([^*{}]*))?$/.exec(part);
    if (!match) return;
    const [, prefix, wildcard, name, suffix] = match;
    if (name && names.has(name)) return;
    if (name) names.add(name);
    segments.push(wildcard ? { prefix, suffix, name } : part);
  }
  return segments;
}

function parseRule(raw: Record<string, unknown>, index: number): Rule | undefined {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !fields.has(k)) ||
    !text(raw.prompt, MAX_PROMPT) ||
    (raw.profile !== undefined && raw.profile !== 'general' && raw.profile !== 'dataModel') ||
    (raw.name !== undefined && !text(raw.name, 80)) ||
    (raw.mode !== undefined &&
      (typeof raw.mode !== 'string' || !['definition', 'references', 'both'].includes(raw.mode))) ||
    ['stop', 'enabled'].some((k) => raw[k] !== undefined && typeof raw[k] !== 'boolean')
  )
    return;
  if (
    raw.languages !== undefined &&
    (!Array.isArray(raw.languages) || !raw.languages.length || !raw.languages.every(supported))
  )
    return;
  const file = raw.file === undefined ? undefined : parsePath(raw.file);
  if (raw.file !== undefined && !file) return;
  // Never broaden an invalid condition into an unconditional match.
  if (!file && !filters.some((k) => raw[k] !== undefined)) return;
  for (const k of filters) {
    const list = raw[k];
    if (
      list !== undefined &&
      (!Array.isArray(list) ||
        !list.length ||
        list.length > 16 ||
        !list.every(
          (s) =>
            text(s, 160) && (k !== 'symbols' || /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u.test(s)),
        ))
    )
      return;
  }
  return { ...raw, file, index } as Rule;
}

export function compileRules(value: unknown, mode: string, language: string) {
  const rules: Rule[] = [],
    invalid: Array<number | string> = [];
  if (!Array.isArray(value)) return { rules, invalid: ['projectSemantics'] };
  for (const [i, raw] of value.slice(0, MAX_RULES).entries()) {
    if (raw?.enabled === false) continue;
    const rule = parseRule(raw, i + 1);
    if (!rule) invalid.push(i + 1);
    else if (rule.profile === 'dataModel' && language !== 'lua') continue;
    else if (rule.languages && !rule.languages.includes(language)) continue;
    else if (!rule.mode || rule.mode === 'both' || rule.mode === mode) rules.push(rule);
  }
  if (value.length > MAX_RULES) invalid.push('33+');
  return { rules, invalid };
}

function matchPath(pattern: Segment[], parts: string[], vars: Vars) {
  const extra = parts.length - pattern.length;
  if (pattern.includes('**') ? extra < -1 : extra !== 0) return false;
  let pos = 0;
  for (const segment of pattern) {
    if (segment === '**') {
      pos += extra + 1;
      continue;
    }
    const actual = parts[pos++];
    if (typeof segment === 'string') {
      if (actual !== segment) return false;
    } else {
      const { prefix, suffix, name } = segment;
      const end = actual.length - suffix.length;
      if (!actual.startsWith(prefix) || !actual.endsWith(suffix) || end < prefix.length) return false;
      if (name) {
        if (end === prefix.length) return false;
        vars[name] = actual.slice(prefix.length, end);
      }
    }
  }
  return true;
}

function expand(str: string, vars: Vars) {
  return str.replace(/\{([A-Za-z_]\w*)\}/g, (all, k) => (Object.hasOwn(vars, k) ? vars[k] : all));
}

// Follow only the receiver at the cursor, using the existing bounded snippets.
// Two simple assignments cover a local alias of an injected field. Do not
// treat unrelated nearby assignments as evidence about this receiver.
function receiverEvidence(before: string, top: string[], preceding: string[]) {
  let expr = before.match(
    /([$_\p{ID_Start}][$\p{ID_Continue}]*(?:[.:]\w+)*(?:\s*\([^()]*\))?)\s*(?:\?\.|::|->|[.:])\s*$/u,
  )?.[1];
  if (!expr) return [];
  const values = [expr];
  const prior = [...top, ...preceding, before.slice(0, before.lastIndexOf(';') + 1)];
  for (let i = prior.length - 1; i >= 0 && values.length < 3; i--) {
    if (!/^[A-Za-z_]\w*(?:\.\w+)*$/.test(expr)) break;
    const binding = prior[i].match(/^\s*(?:(?:local|const|let|var)\s+)?([\w.]+)\s*=\s*(?!=)([^;]+)/);
    if (binding?.[1] !== expr) continue;
    expr = binding[2].split('--')[0].trim();
    values.push(expr);
  }
  // contextOf already extracts a few lines of a chained accessor, if present.
  const accessor = expr.match(/(\w+)\s*\([^()]*\)$/)?.[1];
  if (accessor)
    values.push(...top.filter((s) => s.match(/^\s*function\s+[\w.]+[:.](\w+)\s*\(/)?.[1] === accessor));
  return values;
}

export function matchRules(payload: Payload, rules: Rule[], cursor: { index: number; offset: number }) {
  const { file, symbol, candidates, top, around } = payload;
  // The first segment is the source-root label added by search.prepare.
  const parts = file.split('/').slice(1);
  const mark = '⟦' + symbol + '⟧';
  // A comment or string may contain a literal ⟦name⟧. Use the actual cursor
  // coordinates in the bounded snippet, never a marker found in the source.
  const { index, offset } = cursor;
  const before = around[index].slice(0, offset);
  const after = around[index].slice(offset + mark.length);
  const line = before + symbol + after;
  const context = [...top, ...around.map((s, i) => (i === index ? line : s))];
  const snippets = candidates.map(([, , s]) => s.replace(mark, symbol));
  const matches: Hit[] = [],
    prompts = new Set<string>();
  let receiver: string[] | undefined;
  let skipped = 0;
  for (const rule of rules) {
    if (rule.symbols && !rule.symbols.includes(symbol)) continue;
    const vars: Vars = Object.assign(Object.create(null), { symbol, stem: path.posix.parse(file).name });
    if (rule.file && !matchPath(rule.file, parts, vars)) continue;
    if (
      rule.line &&
      !rule.line.some((s) => {
        const parts = s.split('{symbol}');
        if (parts.length === 1) return line.includes(expand(s, vars));
        return (
          parts.length === 2 &&
          before.endsWith(expand(parts[0], vars)) &&
          after.startsWith(expand(parts[1], vars))
        );
      })
    )
      continue;
    const contains = (needles: string[] | undefined, lines: string[]) =>
      !needles ||
      needles.some((s) => {
        const pattern = expand(s, vars);
        return lines.some((l) => l.includes(pattern));
      });
    if (
      rule.receiver &&
      !contains(rule.receiver, (receiver ??= receiverEvidence(before, top, around.slice(0, index))))
    )
      continue;
    if (!contains(rule.context, context) || !contains(rule.candidates, snippets)) continue;

    const prompt = expand(rule.prompt, vars).trim();
    if (prompt.length > MAX_PROMPT) {
      skipped++;
      continue;
    }
    if (!prompts.has(prompt)) {
      if (matches.length >= MAX_SELECTED) skipped++;
      else {
        matches.push({ index: rule.index, name: rule.name, profile: rule.profile, prompt });
        prompts.add(prompt);
      }
    }
    if (rule.stop) break;
  }
  return { matches, skipped, prompt: [...prompts].join('\n') };
}
