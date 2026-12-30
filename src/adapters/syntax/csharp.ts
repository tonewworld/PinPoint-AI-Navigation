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
const types = [
  'class_declaration',
  'interface_declaration',
  'enum_declaration',
  'record_declaration',
  'struct_declaration',
];
const functions = [
  'method_declaration',
  'local_function_statement',
  'constructor_declaration',
  'lambda_expression',
  'anonymous_method_expression',
  'delegate_declaration',
  'operator_declaration',
  'indexer_declaration',
  ...types,
];
const blocks = [
  'block',
  'for_statement',
  'foreach_statement',
  'using_statement',
  'fixed_statement',
  'switch_section',
];
export const csharp: Classifier = (node, t, input) => {
  const outer = unroll(node, ['generic_name']);
  const p = outer.parent;
  if (!p) return false;
  t.owner = owner(node, types);
  if (t.owner && input.text.includes('partial')) {
    const type = ancestor(node, types);
    if (type?.namedChildren.some((part) => part.type === 'modifier' && part.text === 'partial'))
      t.partial = true;
  }
  if (is(p, 'name', outer)) {
    if (types.includes(p.type) || p.type === 'delegate_declaration') {
      t.owner = undefined;
      return def(t, 'type');
    }
    if (
      [
        'method_declaration',
        'constructor_declaration',
        'destructor_declaration',
        'local_function_statement',
      ].includes(p.type)
    ) {
      arity(t, field(p, 'parameters'));
      const block = p.type === 'local_function_statement' ? ancestor(p, blocks) : null;
      return def(t, block ? 'function' : 'method', block ? span(block) : undefined);
    }
    if (p.type === 'parameter') return parameter(t, ancestor(p, functions));
    if (p.type === 'catch_declaration') return parameter(t, ancestor(p, ['catch_clause']));
    if (p.type === 'variable_declarator') {
      const declaration = ancestor(p, [
        'field_declaration',
        'event_field_declaration',
        'local_declaration_statement',
        ...blocks,
      ]);
      if (declaration?.type.includes('field')) return def(t, 'field');
      const block = ancestor(p, blocks);
      return def(t, 'variable', block ? span(block, outer.startIndex) : undefined);
    }
    if (['property_declaration', 'event_declaration', 'enum_member_declaration'].includes(p.type))
      return def(t, 'field');
    if (['member_access_expression', 'member_binding_expression', 'qualified_name'].includes(p.type)) {
      const object =
        field(p, 'expression') ??
        field(p, 'qualifier') ??
        field(ancestor(p, ['conditional_access_expression']), 'condition');
      receiver(t, object?.text);
      return callable(t, p);
    }
    if (p.type === 'argument') return false;
    if (p.type === 'declaration_expression' || p.type === 'declaration_pattern') {
      const block = ancestor(p, blocks);
      return def(t, 'variable', block ? span(block, node.startIndex) : undefined);
    }
  }
  if (p.type === 'foreach_statement' && is(p, 'left', node)) return parameter(t, field(p, 'body'));
  if (p.type === 'lambda_expression' && is(p, 'parameters', node)) return parameter(t, p);
  if (is(p, 'type', outer) || is(p, 'returns', outer) || p.type === 'type_argument_list') t.separate = true;
  return callable(t, outer);
};
