import type { Node } from 'web-tree-sitter';
import type { Occurrence, Scan } from '../../core/contracts';

/** Extra structure lives only while analyzing a single spelling in one syntax tree. */
export interface Span {
  start: number;
  end: number;
}
export interface Token extends Occurrence {
  scope?: Span;
  /** Property names and type positions do not bind to local variables. */
  separate?: boolean;
  /** Python name assignment has function scope and may repeat. */
  rebind?: boolean;
}
export type Classifier = (node: Node, token: Token, scan: Scan) => boolean;
export const field = (node: Node | null, key: string) => node?.childForFieldName(key) ?? null;
export const is = (node: Node | null, key: string, child: Node) => field(node, key)?.id === child.id;
export function ancestor(node: Node | null, types: string[]): Node | null {
  for (let p = node?.parent; p; p = p.parent) if (types.includes(p.type)) return p;
  return null;
}
export const span = (node: Node, from = node.startIndex): Span => ({ start: from, end: node.endIndex });
export function unroll(node: Node, wrappers: string[]): Node {
  let current = node;
  for (let p = node.parent; p && wrappers.includes(p.type); p = p.parent) current = p;
  return current;
}
export function def(token: Token, kind: Token['kind'], scope?: Span) {
  token.kind = kind;
  token.definition = true;
  if (scope) token.scope = scope;
  return true;
}
export function owner(node: Node, types: string[]) {
  const type = ancestor(node, types);
  return field(type, 'name')?.text;
}
export function receiver(token: Token, text: string | undefined) {
  token.separate = true;
  if (text) token.receiver = text.slice(-100);
}
export function arity(token: Token, node: Node | null) {
  if (node) token.arity = node.namedChildren.filter((child) => child.type !== 'comment').length;
}
export function callable(token: Token, node: Node) {
  const parent = node.parent;
  if (
    parent &&
    [
      'call',
      'call_expression',
      'invocation_expression',
      'new_expression',
      'object_creation_expression',
    ].includes(parent.type) &&
    (is(parent, 'function', node) || is(parent, 'constructor', node) || is(parent, 'type', node))
  ) {
    token.kind = 'call';
    arity(token, field(parent, 'arguments'));
  }
  return true;
}
export function parameter(token: Token, fn: Node | null) {
  return !!fn && def(token, 'parameter', span(fn));
}
