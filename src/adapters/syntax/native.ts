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
const types = ['class_specifier', 'struct_specifier', 'union_specifier', 'enum_specifier'];
const wrappers = [
  'pointer_declarator',
  'reference_declarator',
  'parenthesized_declarator',
  'attributed_declarator',
];
const frames = ['compound_statement', 'for_statement', 'for_range_loop', 'if_statement', 'while_statement'];
export const native: Classifier = (node, t, input) => {
  let base = node;
  const parent = node.parent;
  if (!parent) return false;
  t.owner = owner(node, types);
  if (parent.type === 'qualified_identifier' && is(parent, 'name', node)) {
    base = unroll(parent, ['qualified_identifier']);
    receiver(t, field(parent, 'scope')?.text);
  }
  if (parent.type === 'field_expression' && is(parent, 'field', node)) {
    receiver(t, field(parent, 'argument')?.text);
    return callable(t, parent);
  }
  const outer = unroll(base, wrappers);
  const p = outer.parent;
  if (!p) return false;
  if (p.type === 'function_declarator' && is(p, 'declarator', outer)) {
    const context = ancestor(p, [
      'function_definition',
      'declaration',
      'field_declaration',
      'parameter_declaration',
    ]);
    if (context?.type === 'parameter_declaration')
      return parameter(t, ancestor(context, ['function_definition', 'lambda_expression']));
    if (context && input.language === 'c') {
      const header = input.text.slice(context.startIndex, Math.min(p.endIndex, context.startIndex + 500));
      if (p.endIndex - context.startIndex <= 500)
        t.signature = header
          .replace(/^extern\s+/, '')
          .replace(/\s+/g, ' ')
          .trim();
      if (
        context.type === 'function_definition' &&
        input.file.endsWith('.c') &&
        context.parent &&
        context.namedChildren.some(
          (part) => part.type === 'storage_class_specifier' && part.text === 'static',
        )
      ) {
        // Internal linkage in a translation unit cannot resolve an external call.
        return def(t, 'function', span(context.parent!));
      }
    }
    t.owner = t.receiver ?? t.owner;
    arity(t, field(p, 'parameters'));
    return def(t, context?.type === 'function_definition' ? (t.owner ? 'method' : 'function') : 'prototype');
  }
  if (
    (types.includes(p.type) || p.type === 'alias_declaration' || p.type === 'namespace_definition') &&
    is(p, 'name', outer)
  )
    return def(t, 'type');
  if (p.type === 'enumerator' && is(p, 'name', outer)) return def(t, 'field');
  if (['preproc_def', 'preproc_function_def'].includes(p.type) && is(p, 'name', outer))
    return def(t, 'variable');
  if (p.type === 'parameter_declaration' || p.type === 'optional_parameter_declaration') {
    if (is(p, 'declarator', outer)) {
      const fn = ancestor(p, [
        'lambda_expression',
        'function_definition',
        'declaration',
        'field_declaration',
      ]);
      return parameter(t, fn);
    }
  }
  if (p.type === 'type_definition' && is(p, 'declarator', outer)) return def(t, 'type');
  if (
    (['init_declarator', 'array_declarator', 'for_range_loop'].includes(p.type) &&
      is(p, 'declarator', outer)) ||
    (['declaration', 'field_declaration'].includes(p.type) &&
      !is(p, 'type', outer) &&
      outer.type !== 'type_identifier')
  ) {
    if (p.type === 'field_declaration') return def(t, 'field');
    const block = ancestor(outer, frames);
    return def(t, 'variable', block ? span(block, node.startIndex) : undefined);
  }
  if (node.type === 'type_identifier') t.separate = true;
  return callable(t, base);
};
