import path from 'node:path';
import type { Edge, NavigationPolicy, Occurrence, Scan, Snapshot, Candidate } from '../core/contracts';
import { spec } from '../core/languages';
import type { Source } from '../core/text';
import { directDefinition } from './lua/lua';
import { inspect } from './lua/navigation';
import { luaBindings, luaDefinitionPattern, luaRegistrations } from './lua/context';

function relativeModule(from: Snapshot, to: Snapshot, ref: string) {
  if (!ref.startsWith('.')) return false;
  if (from.language === 'python') {
    if (!/^\.+[\w.]+$/.test(ref)) return false;
    const depth = ref.match(/^\.+/)![0].length;
    const target = path.resolve(
      path.dirname(from.file),
      '../'.repeat(depth - 1),
      ...ref.slice(depth).split('.'),
    );
    return to.file === target + '.py' || to.file === path.join(target, '__init__.py');
  }
  if (!/^\.{1,2}\//.test(ref)) return false;
  const target = path.resolve(path.dirname(from.file), ref);
  const stem = to.file.slice(0, -path.extname(to.file).length);
  return target === to.file || target === stem || path.join(target, 'index') === stem;
}
function imported({ declaration, use, from, to }: Edge) {
  return (
    !!use.module &&
    declaration.owner === undefined &&
    (from.doc.language === 'python' || declaration.exported === true) &&
    relativeModule(from.doc, to.doc, use.module)
  );
}
function sameClass({ declaration: d, use: u, from, to }: Edge) {
  if (d.partial || u.partial || !d.owner || d.owner !== u.owner || from.doc.file !== to.doc.file)
    return false;
  if (!['method', 'field'].includes(d.kind)) return false;
  if (
    d.kind === 'method' &&
    u.kind === 'call' &&
    d.arity !== undefined &&
    u.arity !== undefined &&
    d.arity !== u.arity + Number(from.doc.language === 'python' && u.receiver === 'self')
  )
    return false;
  if (from.doc.language === 'python') return u.receiver === 'self' || u.receiver === 'cls';
  if (from.doc.language === 'csharp') return !u.receiver || u.receiver === 'this';
  return u.receiver === 'this';
}
function luaProof({ use, from, to, name, declaration }: Edge) {
  if (from.doc.file === to.doc.file) {
    if (use.verified) return true;
    if (use.kind === 'read' && declaration.kind === 'method') {
      const linked = inspect(to.doc.text, declaration.offset, name, undefined) as { calls?: number[] };
      return !!linked.calls?.includes(use.offset);
    }
  }
  if (use.kind !== 'call' || declaration.kind === 'field') return false;
  const origin = from.point(use.offset);
  return directDefinition(
    { ...origin, symbol: name, source: from.doc.text },
    to.point(declaration.offset),
    to.doc.text,
  );
}
function moduleProof(edge: Edge) {
  if (imported(edge) || sameClass(edge)) return true;
  const { declaration: d, use: u, from, to } = edge;
  // A bare call and a unique, file-level function in the same module.
  return (
    from.doc.file === to.doc.file &&
    !d.owner &&
    !u.receiver &&
    !u.module &&
    u.kind === 'call' &&
    d.kind === 'function' &&
    (from.doc.language !== 'python' || d.offset < u.offset)
  );
}
function nativeProof(edge: Edge) {
  if (sameClass(edge)) return true;
  const { declaration: d, use: u, from, to } = edge;
  return (
    from.doc.file === to.doc.file &&
    from.doc.language === 'c' &&
    d.kind === 'function' &&
    !u.receiver &&
    u.kind === 'call' &&
    d.offset < u.offset &&
    d.arity === u.arity
  );
}

const evidence: Record<ReturnType<typeof spec>['family'], (edge: Edge) => boolean> = {
  lua: luaProof,
  python: moduleProof,
  ecma: moduleProof,
  csharp: sameClass,
  native: nativeProof,
};
// A C header and an implementation can have identical signatures. Prefer
// the body, and keep forward declarations when no exact definition is present.
function cDefinitions(items: Candidate[]) {
  const implemented = new Set(
    items
      .filter((c) => c.occurrence.kind === 'function' && c.occurrence.signature)
      .map((c) => c.occurrence.signature),
  );
  return items.filter((c) => c.occurrence.kind !== 'prototype' || !implemented.has(c.occurrence.signature));
}
export function policyFor(language: string): NavigationPolicy {
  const { family } = spec(language);
  return {
    confirm: evidence[family],
    context: contextLines,
    definitions: language === 'c' ? cDefinitions : undefined,
    definitionPattern: family === 'lua' ? luaDefinitionPattern : undefined,
    registrations: family === 'lua' ? luaRegistrations : undefined,
    proofBudget: family === 'lua' ? 8 : undefined,
  };
}

/** Selected imports and receiver hints are context for a model, not binding proofs. */
export function contextLines(input: Scan, origin: Occurrence, source: Source) {
  const language = spec(input.language);
  const top: string[] = [];
  const receiver = origin.receiver;
  const { row } = source.point(origin.offset);
  for (let i = 0; i < source.starts.length; i++) {
    const line = source.line(i).trim();
    if (!line || line.length > 200 || /^(--|\/\/|\/\*)/.test(line)) continue;
    const binding =
      receiver && i <= row && line.includes(receiver) && /(?:\w\s+[$\w]+[ ,;=)]|=|:)/.test(line);
    if (binding || language.context.test(line)) top.push(line);
  }
  if (language.family === 'lua') {
    top.push(...luaBindings(origin, source).slice(0, -1));
    const prefix = input.text.slice(Math.max(0, origin.offset - 150), origin.offset);
    const chain = prefix.match(/([A-Za-z_]\w*)\s*\([^()]*\)\s*[:.]\s*$/)?.[1];
    if (chain) {
      for (let i = 0; i < source.starts.length; i++) {
        const accessor = source.line(i).match(/^\s*function\s+[\w.]+[:.](\w+)\s*\(/)?.[1];
        if (accessor && (chain === accessor || accessor.endsWith('Path'))) {
          top.push(
            [i, i + 1, i + 2]
              .map((j) => source.line(j))
              .join(' ')
              .slice(0, 200),
          );
        }
      }
    }
  }
  return [...new Set([...top.slice(0, 8), ...top.slice(-6)])];
}
