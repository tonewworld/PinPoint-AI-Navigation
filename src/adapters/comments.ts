import { documentation } from './lua/documentation';

export interface Detail {
  signature: string;
  comments: string;
}
export function describe(
  language: string,
  at: (row: number) => string | undefined,
  row: number,
  col: number,
  symbol: string,
): Detail | undefined {
  const current = at(row);
  if (current === undefined || current.length > 8192 || current.slice(col, col + symbol.length) !== symbol)
    return;
  if (language === 'lua') return documentation(at, row, col, symbol);
  const notes: string[] = [];
  const py = language === 'python';
  const multiline =
    !py &&
    at(row - 1)
      ?.trim()
      .endsWith('*/');
  for (let i = row - 1; i >= 0 && i >= row - 20; i--) {
    const line = at(i)?.trim();
    if (!line || line.length > 2048) break;
    if (multiline) {
      notes.unshift(
        line
          .replace(/^\/\*+|\*\/$/g, '')
          .replace(/^\*\s?/, '')
          .trim(),
      );
      if (line.startsWith('/*')) break;
    } else {
      if (!(py ? /^#/ : /^\/\//).test(line)) break;
      notes.unshift(
        line
          .replace(/^(?:#+|\/{2,})\s*/, '')
          .replace(/<\/?summary>/gi, '')
          .trim(),
      );
    }
  }
  let signature = current.trim();
  if (/^\s*\(/.test(current.slice(col + symbol.length))) {
    let text = current;
    for (let j = row + 1; j <= row + 5 && !text.includes(')') && at(j); j++) text += ' ' + at(j)!.trim();
    const close = text.indexOf(')', col + symbol.length);
    if (close !== -1)
      signature =
        text.slice(0, close + 1).trim() +
        text
          .slice(close + 1)
          .split(/\{|=>|;|\/\//)[0]
          .trimEnd()
          .slice(0, 85);
  }
  if (py) {
    const start = at(row + 1)
      ?.trim()
      .match(/^([rRuU]?)(["']{3})(.*)$/);
    if (start) {
      for (let i = row + 1; i <= row + 15; i++) {
        const text = i === row + 1 ? start[3] : at(i)?.trim();
        if (text === undefined) break;
        const end = text.indexOf(start[2]);
        notes.push((end < 0 ? text : text.slice(0, end)).trim());
        if (end >= 0) break;
      }
    }
  }
  return { signature: signature.slice(0, 320), comments: notes.filter(Boolean).join('\n').slice(0, 1600) };
}
