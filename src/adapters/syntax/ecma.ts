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
} from './nodes';
const funcs = [
  'function_declaration',
  'function_expression',
  'method_definition',
  'arrow_function',
  'generator_function',
  'generator_function_declaration',
  'method_signature',
  'function_signature',
  'function_type',
];
const classes = ['class_declaration', 'class', 'abstract_class_declaration', 'interface_declaration'];
const blocks = ['statement_block', 'for_statement', 'for_in_statement', 'switch_body', 'catch_clause'];
function local(node: Node, hoist = false) {
  const scope = ancestor(node, hoist ? funcs : blocks);
  return scope ? span(scope) : undefined;
}
function exported(node: Node) {
  const stmt = ancestor(node, ['export_statement', 'statement_block', 'class_body', 'program']);
  return stmt?.type === 'export_statement' && !/^\s*export\s+default\b/.test(stmt.text.slice(0, 40));
}
export function importMap(root: Node, symbol: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const stmt of root.namedChildren) {
    if (stmt.type !== 'import_statement' || !stmt.text.includes(symbol)) continue;
    const module = field(stmt, 'source')?.text.slice(1, -1);
    if (!module) continue;
    for (const part of stmt.descendantsOfType('import_specifier')) {
      const name = field(part, 'name')?.text;
      if (name === symbol && !field(part, 'alias')) map.set(name, module);
    }
  }
  return map;
}
export const ecma: Classifier = (node, t) => {
  let outer = unroll(node, ['rest_pattern', 'object_pattern', 'array_pattern']);
  let p = outer.parent;
  if (!p) return false;
  t.owner = owner(node, classes);
  if (p.type === 'pair_pattern' && is(p, 'key', outer)) return false;
  if (
    (p.type === 'assignment_pattern' && is(p, 'left', outer)) ||
    (p.type === 'pair_pattern' && is(p, 'value', outer))
  ) {
    outer = unroll(p, ['rest_pattern', 'object_pattern', 'array_pattern']);
    p = outer.parent;
    if (!p) return false;
  }
  if (p.type === 'variable_declarator' && is(p, 'name', outer)) {
    t.exported = exported(p);
    const init = field(p, 'value');
    const fn = !!init && funcs.includes(init.type);
    if (fn) arity(t, field(init, 'parameters'));
    return def(t, fn ? 'function' : 'variable', local(p, p.parent?.type === 'variable_declaration'));
  }
  if (p.type === 'import_specifier' || p.type === 'import_clause' || p.type === 'namespace_import') {
    if (is(p, 'alias', node) || p.type !== 'import_specifier')
      return def(t, 'variable', span(ancestor(node, ['program'])!));
    t.kind = 'import';
    t.separate = true;
    return true;
  }
  if (
    (p.type === 'arrow_function' && is(p, 'parameter', outer)) ||
    p.type === 'formal_parameters' ||
    (['required_parameter', 'optional_parameter'].includes(p.type) && is(p, 'pattern', outer))
  ) {
    return parameter(t, ancestor(outer, funcs));
  }
  if (p.type === 'catch_clause' && is(p, 'parameter', outer)) return parameter(t, p);
  if (p.type === 'for_in_statement' && is(p, 'left', outer) && field(p, 'kind'))
    return def(t, 'variable', span(p));
  if (is(p, 'name', node)) {
    if (
      classes.includes(p.type) ||
      ['type_alias_declaration', 'enum_declaration', 'internal_module'].includes(p.type)
    ) {
      t.exported = exported(p);
      t.owner = undefined;
      return def(t, 'type', local(p));
    }
    if (funcs.includes(p.type) || p.type === 'abstract_method_signature') {
      const method = p.type.includes('method');
      t.exported = !method && exported(p);
      arity(t, field(p, 'parameters'));
      return def(
        t,
        method ? 'method' : 'function',
        method ? undefined : p.type === 'function_expression' ? span(p) : local(p, true),
      );
    }
    if (['public_field_definition', 'property_signature', 'enum_assignment'].includes(p.type))
      return def(t, 'field');
  }
  if (p.type === 'field_definition' && is(p, 'property', node)) return def(t, 'field');
  if (p.type === 'pair' && is(p, 'key', node)) return def(t, 'field');
  if (p.type === 'member_expression' && is(p, 'property', node)) {
    receiver(t, field(p, 'object')?.text);
    return callable(t, p);
  }
  if (p.type === 'jsx_attribute') return false;
  if (node.type === 'type_identifier' || node.type === 'property_identifier') t.separate = true;
  return callable(t, node);
};
