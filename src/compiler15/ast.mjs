import { describeValue, selectorArity, selectorKind } from './values.mjs';
export const NODE_TYPES = Object.freeze([
  'Sequence', 'Literal', 'Variable', 'Self', 'Super', 'Assignment',
  'Message', 'Cascade', 'Block', 'Return', 'ArrayLiteral',
  'ByteArrayLiteral', 'DynamicArray', 'Method',
]);
export function sequenceNode(temps, statements, position = null) {
  return { type: 'Sequence', temps, statements, position };
}
export function literalNode(value, position = null) {
  return { type: 'Literal', value, position };
}
export function variableNode(name, position = null) {
  return { type: 'Variable', name, position };
}
export function selfNode(position = null) {
  return { type: 'Self', position };
}
export function superNode(position = null) {
  return { type: 'Super', position };
}
export function assignmentNode(name, value, position = null) {
  return { type: 'Assignment', name, value, position };
}
export function messageNode(receiver, selector, args, position = null) {
  return {
    type: 'Message',
    receiver,
    selector,
    args,
    kind: selectorKind(selector),
    position,
  };
}
export function cascadeNode(receiver, messages, position = null) {
  return { type: 'Cascade', receiver, messages, position };
}
export function cascadeMessage(selector, args, position = null) {
  return { selector, args, kind: selectorKind(selector), position };
}
export function blockNode(params, temps, body, position = null) {
  return { type: 'Block', params, temps, body, position };
}
export function returnNode(value, position = null) {
  return { type: 'Return', value, position };
}
export function arrayLiteralNode(elements, position = null) {
  return { type: 'ArrayLiteral', elements, position };
}
export function byteArrayLiteralNode(bytes, position = null) {
  return { type: 'ByteArrayLiteral', bytes, position };
}
export function dynamicArrayNode(elements, position = null) {
  return { type: 'DynamicArray', elements, position };
}
export function methodNode(selector, params, temps, body, options = {}) {
  return {
    type: 'Method',
    selector,
    params,
    temps,
    body,
    pragmas: options.pragmas ?? [],
    source: options.source ?? null,
    position: options.position ?? null,
  };
}
export function isNode(value) {
  return Boolean(value && typeof value === 'object' && NODE_TYPES.includes(value.type));
}
export function childNodes(node) {
  if (!isNode(node)) return [];
  switch (node.type) {
    case 'Sequence':
      return [...node.statements];
    case 'Assignment':
      return [node.value];
    case 'Message':
      return [node.receiver, ...node.args];
    case 'Cascade': {
      const children = [node.receiver];
      for (const message of node.messages) {
        children.push(...message.args);
      }
      return children;
    }
    case 'Block':
      return [node.body];
    case 'Return':
      return [node.value];
    case 'ArrayLiteral':
      return node.elements.filter((element) => isNode(element));
    case 'DynamicArray':
      return [...node.elements];
    case 'Method':
      return [node.body];
    default:
      return [];
  }
}
export function walk(node, visitor, parent = null) {
  if (!isNode(node)) return;
  const decision = visitor(node, parent);
  if (decision === false) return;
  for (const child of childNodes(node)) {
    walk(child, visitor, node);
  }
}
export function walkWithDepth(node, visitor, depth = 0, parent = null) {
  if (!isNode(node)) return;
  const decision = visitor(node, depth, parent);
  if (decision === false) return;
  for (const child of childNodes(node)) {
    walkWithDepth(child, visitor, depth + 1, node);
  }
}
export function collectNodes(node, predicate) {
  const result = [];
  walk(node, (current) => {
    if (predicate(current)) {
      result.push(current);
    }
  });
  return result;
}
export function countNodes(node) {
  let count = 0;
  walk(node, () => {
    count += 1;
  });
  return count;
}
export function countNodesByType(node) {
  const counts = {};
  walk(node, (current) => {
    counts[current.type] = (counts[current.type] ?? 0) + 1;
  });
  return counts;
}
export function maxDepth(node) {
  let deepest = 0;
  walkWithDepth(node, (current, depth) => {
    if (depth > deepest) deepest = depth;
  });
  return deepest;
}
export function selectorsUsed(node) {
  const selectors = new Set();
  walk(node, (current) => {
    if (current.type === 'Message') {
      selectors.add(current.selector);
    }
    if (current.type === 'Cascade') {
      for (const message of current.messages) {
        selectors.add(message.selector);
      }
    }
  });
  return [...selectors].sort();
}
export function variablesUsed(node) {
  const names = new Set();
  walk(node, (current) => {
    if (current.type === 'Variable') names.add(current.name);
    if (current.type === 'Assignment') names.add(current.name);
  });
  return [...names].sort();
}
export function assignedVariables(node) {
  const names = new Set();
  walk(node, (current) => {
    if (current.type === 'Assignment') names.add(current.name);
  });
  return [...names].sort();
}
export function literalsUsed(node) {
  const values = [];
  walk(node, (current) => {
    if (current.type === 'Literal') values.push(current.value);
  });
  return values;
}
export function containsReturn(node) {
  return collectNodes(node, (current) => current.type === 'Return').length > 0;
}
export function containsSuperSend(node) {
  return collectNodes(
    node,
    (current) => current.type === 'Message' && current.receiver.type === 'Super',
  ).length > 0;
}
export function containsBlock(node) {
  return collectNodes(node, (current) => current.type === 'Block').length > 0;
}
export function freeVariables(node, bound = new Set()) {
  const free = new Set();
  const visit = (current, scope) => {
    if (!isNode(current)) return;
    if (current.type === 'Variable') {
      if (!scope.has(current.name) && !['true', 'false', 'nil'].includes(current.name)) {
        free.add(current.name);
      }
      return;
    }
    if (current.type === 'Sequence') {
      const inner = new Set(scope);
      for (const temp of current.temps) inner.add(temp);
      for (const statement of current.statements) visit(statement, inner);
      return;
    }
    if (current.type === 'Block') {
      const inner = new Set(scope);
      for (const param of current.params) inner.add(param);
      visit(current.body, inner);
      return;
    }
    if (current.type === 'Method') {
      const inner = new Set(scope);
      for (const param of current.params) inner.add(param);
      visit(current.body, inner);
      return;
    }
    if (current.type === 'Assignment') {
      if (!scope.has(current.name)) free.add(current.name);
      visit(current.value, scope);
      return;
    }
    for (const child of childNodes(current)) {
      visit(child, scope);
    }
  };
  visit(node, new Set(bound));
  return [...free].sort();
}
export function cloneNode(node) {
  if (!isNode(node)) return node;
  switch (node.type) {
    case 'Sequence':
      return sequenceNode([...node.temps], node.statements.map(cloneNode), node.position);
    case 'Literal':
      return literalNode(Array.isArray(node.value) ? [...node.value] : node.value, node.position);
    case 'Variable':
      return variableNode(node.name, node.position);
    case 'Self':
      return selfNode(node.position);
    case 'Super':
      return superNode(node.position);
    case 'Assignment':
      return assignmentNode(node.name, cloneNode(node.value), node.position);
    case 'Message':
      return messageNode(cloneNode(node.receiver), node.selector, node.args.map(cloneNode), node.position);
    case 'Cascade':
      return cascadeNode(
        cloneNode(node.receiver),
        node.messages.map((message) => cascadeMessage(message.selector, message.args.map(cloneNode), message.position)),
        node.position,
      );
    case 'Block':
      return blockNode([...node.params], [...node.temps], cloneNode(node.body), node.position);
    case 'Return':
      return returnNode(cloneNode(node.value), node.position);
    case 'ArrayLiteral':
      return arrayLiteralNode(node.elements.map((element) => (isNode(element) ? cloneNode(element) : element)), node.position);
    case 'ByteArrayLiteral':
      return byteArrayLiteralNode([...node.bytes], node.position);
    case 'DynamicArray':
      return dynamicArrayNode(node.elements.map(cloneNode), node.position);
    case 'Method':
      return methodNode(node.selector, [...node.params], [...node.temps], cloneNode(node.body), {
        pragmas: [...node.pragmas],
        source: node.source,
        position: node.position,
      });
    default:
      return { ...node };
  }
}
export function nodesEqual(left, right) {
  if (!isNode(left) || !isNode(right)) return left === right;
  if (left.type !== right.type) return false;
  switch (left.type) {
    case 'Literal':
      return describeValue(left.value) === describeValue(right.value);
    case 'Variable':
      return left.name === right.name;
    case 'Self':
    case 'Super':
      return true;
    case 'Assignment':
      return left.name === right.name && nodesEqual(left.value, right.value);
    case 'Message':
      return left.selector === right.selector
        && nodesEqual(left.receiver, right.receiver)
        && left.args.length === right.args.length
        && left.args.every((arg, index) => nodesEqual(arg, right.args[index]));
    case 'Sequence':
      return left.statements.length === right.statements.length
        && left.statements.every((statement, index) => nodesEqual(statement, right.statements[index]));
    case 'Block':
      return left.params.join(',') === right.params.join(',') && nodesEqual(left.body, right.body);
    case 'Return':
      return nodesEqual(left.value, right.value);
    case 'Cascade':
      return nodesEqual(left.receiver, right.receiver)
        && left.messages.length === right.messages.length
        && left.messages.every((message, index) => message.selector === right.messages[index].selector);
    case 'DynamicArray':
      return left.elements.length === right.elements.length
        && left.elements.every((element, index) => nodesEqual(element, right.elements[index]));
    default:
      return JSON.stringify(left) === JSON.stringify(right);
  }
}
export function transformNode(node, transformer) {
  if (!isNode(node)) return node;
  let current = node;
  switch (node.type) {
    case 'Sequence':
      current = sequenceNode([...node.temps], node.statements.map((s) => transformNode(s, transformer)), node.position);
      break;
    case 'Assignment':
      current = assignmentNode(node.name, transformNode(node.value, transformer), node.position);
      break;
    case 'Message':
      current = messageNode(
        transformNode(node.receiver, transformer),
        node.selector,
        node.args.map((arg) => transformNode(arg, transformer)),
        node.position,
      );
      break;
    case 'Cascade':
      current = cascadeNode(
        transformNode(node.receiver, transformer),
        node.messages.map((message) => cascadeMessage(
          message.selector,
          message.args.map((arg) => transformNode(arg, transformer)),
          message.position,
        )),
        node.position,
      );
      break;
    case 'Block':
      current = blockNode([...node.params], [...node.temps], transformNode(node.body, transformer), node.position);
      break;
    case 'Return':
      current = returnNode(transformNode(node.value, transformer), node.position);
      break;
    case 'DynamicArray':
      current = dynamicArrayNode(node.elements.map((e) => transformNode(e, transformer)), node.position);
      break;
    case 'Method':
      current = methodNode(node.selector, [...node.params], [...node.temps], transformNode(node.body, transformer), {
        pragmas: [...node.pragmas],
        source: node.source,
        position: node.position,
      });
      break;
    default:
      current = cloneNode(node);
      break;
  }
  return transformer(current) ?? current;
}
export function renameVariable(node, from, to) {
  return transformNode(node, (current) => {
    if (current.type === 'Variable' && current.name === from) {
      return variableNode(to, current.position);
    }
    if (current.type === 'Assignment' && current.name === from) {
      return assignmentNode(to, current.value, current.position);
    }
    return current;
  });
}
export function nodeToSExpression(node) {
  if (!isNode(node)) return String(node);
  switch (node.type) {
    case 'Literal':
      return describeValue(node.value);
    case 'Variable':
      return node.name;
    case 'Self':
      return 'self';
    case 'Super':
      return 'super';
    case 'Assignment':
      return `(assign ${node.name} ${nodeToSExpression(node.value)})`;
    case 'Message':
      return `(send ${node.selector} ${nodeToSExpression(node.receiver)}${node.args.map((arg) => ` ${nodeToSExpression(arg)}`).join('')})`;
    case 'Cascade':
      return `(cascade ${nodeToSExpression(node.receiver)} ${node.messages.map((m) => m.selector).join(' ')})`;
    case 'Block':
      return `(block (${node.params.join(' ')}) ${nodeToSExpression(node.body)})`;
    case 'Return':
      return `(return ${nodeToSExpression(node.value)})`;
    case 'Sequence':
      return `(sequence ${node.statements.map(nodeToSExpression).join(' ')})`;
    case 'DynamicArray':
      return `(array ${node.elements.map(nodeToSExpression).join(' ')})`;
    case 'ArrayLiteral':
      return `#(${node.elements.map((e) => (isNode(e) ? nodeToSExpression(e) : describeValue(e))).join(' ')})`;
    case 'ByteArrayLiteral':
      return `#[${node.bytes.join(' ')}]`;
    case 'Method':
      return `(method ${node.selector} (${node.params.join(' ')}) ${nodeToSExpression(node.body)})`;
    default:
      return `(${node.type})`;
  }
}
export function validateNode(node, problems = []) {
  if (!isNode(node)) {
    problems.push('not an AST node');
    return problems;
  }
  if (node.type === 'Message') {
    const expected = selectorArity(node.selector);
    if (node.args.length !== expected) {
      problems.push(`selector ${node.selector} expects ${expected} args, got ${node.args.length}`);
    }
  }
  if (node.type === 'Block') {
    const duplicates = node.params.filter((param, index) => node.params.indexOf(param) !== index);
    if (duplicates.length > 0) {
      problems.push(`duplicate block parameters: ${duplicates.join(', ')}`);
    }
  }
  if (node.type === 'Assignment' && ['self', 'super', 'true', 'false', 'nil'].includes(node.name)) {
    problems.push(`cannot assign to ${node.name}`);
  }
  for (const child of childNodes(node)) {
    validateNode(child, problems);
  }
  return problems;
}
export function isValidNode(node) {
  return validateNode(node).length === 0;
}
