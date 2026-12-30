import type { Scan } from '../../core/contracts';
import type { Node } from 'web-tree-sitter';
import {
  ancestor,
  arity,
  callable,
  def,
  field,
  is,
  owner,
  parameter,
  receiver,
  span,
  unroll,
  type Classifier,
  type Token,
} from './nodes';
const frames = [
  'function_definition',
  'lambda',
  'class_definition',
  'module',
  'list_comprehension',
  'dictionary_comprehension',
  'set_comprehension',
  'generator_expression',
];
function assign(t: Token, node: Node, kind: Token['kind']) {
  const frame = ancestor(node, frames);
  if (frame?.type === 'module' || !frame) return def(t, kind);
  if (frame.type === 'class_definition')
    return def(t, kind === 'function' ? 'method' : kind === 'variable' ? 'field' : kind);
  t.rebind = true;
  return def(t, kind, span(frame));
}
export function importMap(root: Node, symbol: string) {
  const map = new Map<string, string>();
  for (const stmt of root.namedChildren) {
    if (stmt.type !== 'import_from_statement') continue;
    const module = field(stmt, 'module_name');
    if (
      module &&
      stmt.namedChildren.some((c) => c.id !== module.id && c.type === 'dotted_name' && c.text === symbol)
    ) {
      map.set(symbol, module.text);
    }
  }
  return map;
}
export const python: Classifier = (node, t) => {
  const outer = unroll(node, [
    'pattern_list',
    'tuple_pattern',
    'list_pattern',
    'list_splat_pattern',
    'dictionary_splat_pattern',
  ]);
  const p = outer.parent;
  if (!p) return false;
  t.owner = owner(node, ['class_definition']);
  if (p.type === 'attribute' && is(p, 'attribute', node)) {
    receiver(t, field(p, 'object')?.text);
    if (
      (t.receiver === 'self' || t.receiver === 'cls') &&
      p.parent?.type === 'assignment' &&
      is(p.parent, 'left', p)
    )
      return def(t, 'field');
    return callable(t, p);
  }
  if ((p.type === 'function_definition' || p.type === 'class_definition') && is(p, 'name', node)) {
    if (p.type === 'function_definition') arity(t, field(p, 'parameters'));
    else t.owner = undefined;
    return assign(t, p, p.type === 'function_definition' ? 'function' : 'type');
  }
  if (
    p.type === 'parameters' ||
    p.type === 'lambda_parameters' ||
    (p.type === 'typed_parameter' && p.firstNamedChild?.id === outer.id) ||
    (['typed_default_parameter', 'default_parameter'].includes(p.type) && is(p, 'name', outer))
  ) {
    t.rebind = true;
    return parameter(t, ancestor(outer, ['function_definition', 'lambda']));
  }
  if (
    (['assignment', 'for_statement', 'for_in_clause'].includes(p.type) && is(p, 'left', outer)) ||
    (p.type === 'named_expression' && is(p, 'name', outer)) ||
    p.type === 'as_pattern_target'
  ) {
    return assign(t, p, 'variable');
  }
  if (p.type === 'keyword_argument' && is(p, 'name', node)) return false;
  if (p.type === 'aliased_import' && is(p, 'alias', node)) {
    const root = ancestor(node, ['function_definition', 'module']);
    return root ? def(t, 'variable', span(root)) : false;
  }
  if (p.type === 'dotted_name' && ancestor(p, ['import_statement', 'import_from_statement'])) {
    t.kind = 'import';
    t.separate = true;
  }
  return callable(t, node);
};

export function refinePython(root: Node, { symbol, text }: Scan, tokens: Token[]) {
  if (!/\b(?:global|nonlocal)\b/.test(text)) return;
  // Avoid treating global and nonlocal writes as declarations in a Python function.
  if (tokens.some((t) => !t.definition)) {
    for (const statement of root.descendantsOfType(['global_statement', 'nonlocal_statement'])) {
      if (!statement.namedChildren.some((n) => n.text === symbol)) continue;
      let parent = statement.parent;
      while (parent && parent.type !== 'function_definition') parent = parent.parent;
      if (!parent) continue;
      for (const t of tokens)
        if (t.scope?.start === parent.startIndex) {
          t.scope = undefined;
          t.definition = false;
          t.kind = 'read';
          if (statement.type === 'global_statement') t.separate = true;
        }
    }
  }
}
