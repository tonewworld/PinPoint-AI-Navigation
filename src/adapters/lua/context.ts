import type { Occurrence, SearchPattern, Snapshot } from '../../core/contracts';
import type { Source } from '../../core/text';
import { codeOnly } from './lua';

// Restrict a definition search to possible declarations. Keep split declarations,
// comments between tokens, assignments and CRLF. The lexer makes the decision.
export function luaDefinitionPattern(symbol: string): SearchPattern {
  const name = '\\b' + symbol + '\\b';
  const before = '(?:\\bfunction\\b|\\]=*\\]|--[^\\r\\n]*\\r?\\n)\\s*(?:(?:[\\w.]+\\s*)?[.:]\\s*)?';
  return { regex: before + name + '|' + name + '\\s*(?:=|--)', includes: (text) => text.includes(symbol) };
}

const injection = /\b(?:resolve|inject|[a-zA-Z_]\w*Bean)\s*\(\s*(['"])([A-Za-z_]\w{0,95})\1\s*\)/g;
const field =
  /\b(class|path|module|implementation|target)\s*=\s*(?:require\s*\(?\s*)?(['"])([\w./-]{1,150})\2/g;

/** Follow only the receiver at the caret, including local aliases of injected
 * fields. Preserve actual source offsets when filtering comments and strings. */
export function luaBindings(focus: Occurrence, source: Source) {
  const { row, col } = source.point(focus.offset);
  const prefix = source.line(row).slice(Math.max(0, col - 240), col);
  const receiver = /\b([\w.]+(?:[.:]\w+)?\s*(?:\([^()]*\))?)\s*[.:]\s*$/.exec(prefix)?.[1]?.trim();
  if (!receiver || receiver === 'self') return [];
  let masked: string | undefined;
  const lines = [receiver];
  let key = receiver;
  for (let i = row; i >= 0 && lines.length < 4 && /^[A-Za-z_]\w*(?:\.\w+)*$/.test(key); i--) {
    let raw = source.line(i);
    if (i === row) raw = raw.slice(0, col).split(';').slice(0, -1).join(';');
    if (raw.length > 500 || !raw.includes(key)) continue;
    const binding = raw.match(/^\s*(?:local\s+)?([\w.]+)\s*=\s*(?!=)([^;]+)/);
    if (binding?.[1] !== key) continue;
    const start = source.starts[i] + raw.indexOf(key);
    masked ??= codeOnly(source.doc.text, true, undefined);
    if (masked.slice(start, start + key.length) !== key) continue;
    key = binding[2].split('--')[0].trim();
    lines.unshift(binding[0].trim().slice(0, 200));
  }
  return lines;
}

export function luaRegistrations(focus: Occurrence, source: Source) {
  if (focus.definition || focus.kind === 'dispatch') return;
  const expressions = luaBindings(focus, source);
  const ids = new Set<string>();
  for (const expr of expressions) {
    for (const match of expr.matchAll(injection)) {
      const code = codeOnly(expr, true, undefined);
      if (code[match.index!] === expr[match.index!]) ids.add(match[2]);
    }
  }
  if (!ids.size) return;
  // IDs are bounded identifiers, not search expressions supplied by a workspace.
  const pattern = '\\bid[ \\t]*=[ \\t]*["\\x27](?:' + [...ids].join('|') + ')["\\x27]';
  const snippets = (doc: Snapshot) => {
    const found: string[] = [];
    const code = codeOnly(doc.text, true, undefined);
    for (const m of doc.text.matchAll(new RegExp(pattern, 'g'))) {
      const at = m.index!;
      if (code.slice(at, at + 2) !== 'id') continue;
      const tail = doc.text
        .slice(at + m[0].length, at + m[0].length + 384)
        .split('\n')
        .slice(0, 3)
        .join('\n')
        .split(/}|\bid\s*=/, 1)[0];
      for (const entry of tail.matchAll(field)) {
        const start = at + m[0].length + entry.index!;
        if (code.slice(start, start + entry[1].length) !== entry[1]) continue;
        found.push(m[0].trim() + ', ' + entry[1] + ' = "' + entry[3] + '"');
        break;
      }
      if (found.length === 8) break;
    }
    return found;
  };
  const match = new RegExp(pattern);
  return { pattern: { regex: pattern, includes: (text: string) => match.test(text) }, snippets };
}
