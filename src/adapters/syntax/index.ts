import path from 'node:path';
import type { Parser, Node } from 'web-tree-sitter';
import type { Analysis, Family, LanguageAdapter, Scan } from '../../core/contracts';
import { spec } from '../../core/languages';
import { csharp } from './csharp';
import { native } from './native';
import { ecma, importMap as importsJS } from './ecma';
import { python, importMap as importsPy, refinePython } from './python';
import { bind } from './bindings';
import type { Token, Classifier } from './nodes';

interface SyntaxDriver {
  classify: Classifier;
  imports?: (root: Node, symbol: string) => Map<string, string>;
  refine?: (root: Node, input: Scan, tokens: Token[]) => void;
}
const drivers: Record<Exclude<Family, 'lua'>, SyntaxDriver> = {
  csharp: { classify: csharp },
  native: { classify: native },
  ecma: { classify: ecma, imports: importsJS },
  python: { classify: python, imports: importsPy, refine: refinePython },
};
const identifiers = new Set([
  'identifier',
  'property_identifier',
  'type_identifier',
  'field_identifier',
  'private_property_identifier',
  'namespace_identifier',
  'shorthand_property_identifier_pattern',
  'shorthand_property_identifier',
  'implicit_parameter',
]);
const runtimePath = path.resolve(__dirname, '../../runtime');
const parsers = new Map<string, Parser>();
let initialized: Promise<void> | undefined;

async function getParser(grammar: string) {
  const existing = parsers.get(grammar);
  if (existing) return existing;
  const runtime: typeof import('web-tree-sitter') = require(path.join(runtimePath, 'web-tree-sitter.cjs'));
  await (initialized ??= runtime.Parser.init({ locateFile: (name: string) => path.join(runtimePath, name) }));
  const language = await runtime.Language.load(path.join(runtimePath, 'tree-sitter-' + grammar + '.wasm'));
  const parser = new runtime.Parser();
  parser.setLanguage(language);
  parsers.set(grammar, parser);
  return parser;
}
// Visit the syntax path for each exact occurrence instead of walking every syntax node.
function visit(root: Node, scan: Scan): Analysis {
  const { language, text, symbol, offset } = scan;
  const family = spec(language).family;
  if (family === 'lua') throw new Error('Missing grammar for the selected language.');
  const driver = drivers[family];
  const imports = driver.imports?.(root, symbol);
  const tokens: Token[] = [];
  let count = 0;
  for (let pos = text.indexOf(symbol); pos !== -1; pos = text.indexOf(symbol, pos + symbol.length)) {
    if (++count > 12000 || tokens.length >= 4096) {
      if (offset !== undefined) throw new Error('Too many occurrences in this document.');
      return { occurrences: [], limited: true };
    }
    const node = root.namedDescendantForIndex(pos, pos + symbol.length);
    if (
      !node ||
      !identifiers.has(node.type) ||
      (node.text !== symbol && node.text !== '@' + symbol && node.text !== '#' + symbol)
    )
      continue;
    const token: Token = { offset: pos, kind: 'read', definition: false };
    if (driver.classify(node, token, scan)) {
      if (!token.definition && !token.receiver && imports?.has(symbol)) token.module = imports.get(symbol);
      tokens.push(token);
    }
  }
  driver.refine?.(root, scan, tokens);
  return bind(tokens, offset);
}
export const syntax: LanguageAdapter = {
  async analyze(input) {
    const parser = await getParser(spec(input.language).grammar!);
    const tree = parser.parse(input.text);
    if (!tree) throw new Error('Cannot parse this document.');
    try {
      return visit(tree.rootNode, input);
    } finally {
      tree.delete();
    }
  },
};
