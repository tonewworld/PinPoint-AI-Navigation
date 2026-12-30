import { inspect } from './navigation';
import { codeOnly, isDispatch } from './lua';
import type { LanguageAdapter, Occurrence, Binding } from '../../core/contracts';

const keywords = new Set(
  'and break do else elseif end false for function goto if in local nil not or repeat return then true until while'.split(
    ' ',
  ),
);
export const lua: LanguageAdapter = {
  async analyze({ text, symbol, offset }) {
    if (keywords.has(symbol)) return { occurrences: [] };
    const code = codeOnly(text, false, undefined);
    const locals = new Set<number>();
    const current = inspect(text, offset ?? -1, symbol, locals) as {
      method?: boolean;
      selected?: Binding;
      calls?: number[];
    };
    if (current.selected) return { occurrences: [], binding: current.selected };
    const confirmed = new Set(current.calls);
    const occurrences: Occurrence[] = [];
    const tokens = new RegExp('\\b' + symbol + '\\b', 'g');
    for (const match of text.matchAll(tokens)) {
      const pos = match.index;
      if (locals.has(pos)) continue;
      if (code[pos] !== text[pos]) {
        if (
          /^["']$/.test(text[pos - 1]) &&
          text[pos + symbol.length] === text[pos - 1] &&
          isDispatch(code.slice(Math.max(0, pos - 100), pos - 1))
        ) {
          occurrences.push({ offset: pos, definition: false, kind: 'dispatch' });
        }
        continue;
      }
      const prefix = code.slice(Math.max(0, pos - 250), pos);
      const after = code.slice(pos + symbol.length, pos + symbol.length + 90);
      const owner = prefix.match(/\bfunction\s+(?:([\w.]+)\s*[.:]\s*)?$/);
      const receiver = prefix.match(/([\w.]+)\s*[.:]\s*$/)?.[1];
      const assign = /^\s*=(?!=)/.test(after);
      const fn = !!owner || (assign && /^\s*=\s*function\b/.test(after));
      const definition = fn || assign;
      const item: Occurrence = {
        offset: pos,
        definition,
        kind: fn
          ? receiver
            ? 'method'
            : 'function'
          : assign
            ? 'field'
            : /^\s*[(\{]/.test(after)
              ? 'call'
              : 'read',
      };
      if (receiver) {
        if (definition) item.owner = receiver;
        else item.receiver = receiver;
      }
      if (confirmed.has(pos)) item.verified = true;
      occurrences.push(item);
    }
    return { occurrences };
  },
};
