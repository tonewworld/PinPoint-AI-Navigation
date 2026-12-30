import type { Analysis, Binding, Occurrence } from '../../core/contracts';
import type { Token } from './nodes';

/**
 * Each scan covers exactly one spelling. Keep the nearest enclosing lexical binding.
 * An unresolved identifier is still a candidate. A proven local never escapes this file.
 */
export function bind(tokens: Token[], offset?: number): Analysis {
  const locals = tokens.filter((t) => t.scope);
  const scopes = new Map<string, Binding>();
  const declared = new Map<number, Binding>();
  for (const t of locals) {
    const { start, end } = t.scope!;
    const key = start + '-' + end;
    const binding = (t.rebind ? scopes.get(key) : undefined) ?? { declaration: t.offset, uses: [] };
    if (binding.declaration !== t.offset) binding.uses.push(t.offset);
    scopes.set(key, binding);
    declared.set(t.offset, binding);
  }
  locals.sort((a, b) => b.scope!.start - a.scope!.start || a.scope!.end - b.scope!.end);
  let binding: Binding | undefined;
  const occurrences: Occurrence[] = [];
  for (const token of tokens) {
    const { scope, separate, rebind: _, ...item } = token;
    const target = scope
      ? token
      : !separate && !token.definition
        ? locals.find((t) => {
            const s = t.scope!;
            return s.start <= item.offset && item.offset < s.end;
          })
        : undefined;
    if (target) {
      const id = declared.get(target.offset)!;
      if (!scope) id.uses.push(item.offset);
      if (item.offset === offset) binding = id;
    } else occurrences.push(item);
  }
  if (binding) binding.uses.sort((a, b) => a - b);
  return { occurrences, binding };
}
