import path from 'node:path';
import type { LanguageSpec } from './contracts';

const ecma = /^\s*(?:import\b|export\s+.*\bfrom\b|.*\brequire\s*\()/;
const native = /^\s*(?:#\s*include\b|using\b|namespace\b)/;
export const languages: readonly LanguageSpec[] = [
  {
    id: 'lua',
    family: 'lua',
    label: 'Lua',
    extensions: ['lua'],
    context: /\b(?:require|\w*class\d*)\b/i,
    version: 1,
  },
  {
    id: 'python',
    family: 'python',
    label: 'Python',
    extensions: ['py', 'pyi', 'pyw'],
    grammar: 'python',
    context: /^\s*(from|import)\b/,
    version: 1,
  },
  {
    id: 'csharp',
    family: 'csharp',
    label: 'C#',
    extensions: ['cs'],
    grammar: 'c_sharp',
    context: /^\s*(?:global\s+)?(?:using|namespace)\b/,
    version: 1,
  },
  {
    id: 'javascript',
    family: 'ecma',
    label: 'JavaScript',
    extensions: ['js', 'cjs', 'mjs'],
    grammar: 'javascript',
    context: ecma,
    version: 1,
  },
  {
    id: 'javascriptreact',
    family: 'ecma',
    label: 'JSX',
    extensions: ['jsx'],
    grammar: 'javascript',
    context: ecma,
    version: 1,
  },
  {
    id: 'typescript',
    family: 'ecma',
    label: 'TypeScript',
    extensions: ['ts', 'cts', 'mts'],
    grammar: 'typescript',
    context: ecma,
    version: 1,
  },
  {
    id: 'typescriptreact',
    family: 'ecma',
    label: 'TSX',
    extensions: ['tsx'],
    grammar: 'tsx',
    context: ecma,
    version: 1,
  },
  {
    id: 'c',
    family: 'native',
    label: 'C',
    extensions: ['c', 'h'],
    grammar: 'c',
    context: native,
    version: 1,
  },
  {
    id: 'cpp',
    family: 'native',
    label: 'C++',
    extensions: ['cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'ipp', 'inl', 'h'],
    grammar: 'cpp',
    context: native,
    version: 1,
  },
];
export const supported = (id: string) => languages.some((s) => s.id === id);
export function spec(id: string): LanguageSpec {
  const result = languages.find((s) => s.id === id);
  if (!result) throw new Error('Unsupported language');
  return result;
}
export function extensions(language: string) {
  const { family } = spec(language);
  return [...new Set(languages.filter((s) => s.family === family).flatMap((s) => s.extensions))];
}
export function languageFor(file: string, preferred?: string): string | undefined {
  const ext = path.extname(file).slice(1);
  if (ext === 'C' || ext === 'H') return 'cpp';
  const matches = languages.filter((s) => s.extensions.includes(ext.toLowerCase()));
  return (matches.find((s) => s.id === preferred) ?? matches[0])?.id;
}
export function wordPattern(language: string) {
  return spec(language).family === 'ecma'
    ? /[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*/gu
    : language === 'lua'
      ? /[A-Za-z_]\w*/g
      : /[_\p{ID_Start}][\p{ID_Continue}]*/gu;
}
export function validSymbol(language: string, symbol: string) {
  return symbol.length > 0 && symbol.length <= 160 && wordPattern(language).exec(symbol)?.[0] === symbol;
}
