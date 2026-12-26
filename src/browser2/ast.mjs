import { PawSyntaxError } from './errors.mjs';
export const NODE_TYPES = new Set([
  'Program', 'Block', 'Empty', 'ExprStmt', 'VarDecl', 'Declarator', 'FunctionDecl',
  'ClassDecl', 'If', 'While', 'DoWhile', 'For', 'ForOf', 'ForIn', 'Return',
  'Break', 'Continue', 'Throw', 'Try', 'Switch', 'SwitchCase', 'Labeled',
  'Debugger', 'ImportDecl', 'ExportDecl', 'ExportList', 'ExportDefault',
  'Literal', 'Identifier', 'This', 'Super', 'ArrayLiteral', 'ObjectLiteral',
  'Property', 'FunctionExpr', 'ArrowFunction', 'ClassExpr', 'ClassBody',
  'MethodDef', 'FieldDef', 'Unary', 'Update', 'Binary', 'Logical', 'Conditional',
  'Assignment', 'Call', 'New', 'Member', 'Chain', 'TemplateLiteral',
  'TaggedTemplate', 'Spread', 'Sequence', 'ObjectPattern', 'ArrayPattern',
  'RestElement', 'AssignmentPattern', 'ImportExpr',
]);
export function makeNode(type, fields, token = null) {
  const node = { type, ...fields };
  node.line = token ? token.line : fields.line || 1;
  node.col = token ? token.col : fields.col || 1;
  return node;
}
export function isNode(value) {
  return Boolean(value && typeof value === 'object' && typeof value.type === 'string' && NODE_TYPES.has(value.type));
}
export function childNodes(node) {
  const out = [];
  if (!node || typeof node !== 'object') return out;
  for (const key of Object.keys(node)) {
    if (key === 'line' || key === 'col' || key === 'type') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) out.push(item);
        else if (item && typeof item === 'object') out.push(...childNodes(item));
      }
    } else if (isNode(value)) {
      out.push(value);
    }
  }
  return out;
}
export function walk(node, visitor, parent = null) {
  if (!isNode(node)) return;
  const action = visitor(node, parent);
  if (action === 'skip') return;
  for (const child of childNodes(node)) walk(child, visitor, node);
}
export function findNodes(root, type) {
  const out = [];
  walk(root, (node) => {
    if (node.type === type) out.push(node);
  });
  return out;
}
export function countNodes(root) {
  let count = 0;
  walk(root, () => {
    count += 1;
  });
  return count;
}
export function cloneAst(node) {
  if (Array.isArray(node)) return node.map((item) => cloneAst(item));
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const key of Object.keys(node)) out[key] = cloneAst(node[key]);
  return out;
}
export function printAst(node, indent = 0) {
  if (!isNode(node)) return '';
  const pad = '  '.repeat(indent);
  let label = node.type;
  if (node.type === 'Identifier') label += ` ${node.name}`;
  if (node.type === 'Literal') label += ` ${JSON.stringify(node.value)}`;
  if (node.type === 'Binary' || node.type === 'Logical' || node.type === 'Unary') label += ` ${node.operator}`;
  if (node.type === 'VarDecl') label += ` ${node.kind}`;
  if (node.type === 'Member') label += node.computed ? ' []' : ` .${node.property.name || ''}`;
  const lines = [`${pad}${label} @${node.line}:${node.col}`];
  for (const child of childNodes(node)) lines.push(printAst(child, indent + 1));
  return lines.join('\n');
}
export function validateAst(root, sourceName = '<anonymous>') {
  const problems = [];
  walk(root, (node) => {
    if (!NODE_TYPES.has(node.type)) problems.push(`unknown node type ${node.type}`);
    if (node.type === 'VarDecl' && node.kind === 'const') {
      for (const decl of node.declarations) {
        if (!decl.init && !node.inForHead) {
          problems.push(`const declaration without initializer at ${decl.line}:${decl.col}`);
        }
      }
    }
    if (node.type === 'Return' && node.argument && node.argument.type === 'Sequence') {
      void 0;
    }
  });
  const checkBlock = (statements) => {
    const seen = new Map();
    for (const stmt of statements || []) {
      const node = stmt.type === 'ExportDecl' ? stmt.declaration : stmt;
      if (!node) continue;
      if (node.type === 'VarDecl' && node.kind !== 'var') {
        for (const decl of node.declarations) {
          for (const name of patternNames(decl.id)) {
            if (seen.has(name)) problems.push(`duplicate lexical declaration '${name}' at ${node.line}:${node.col}`);
            seen.set(name, node);
          }
        }
      }
      if (node.type === 'ClassDecl' && node.id) {
        if (seen.has(node.id.name)) problems.push(`duplicate lexical declaration '${node.id.name}'`);
        seen.set(node.id.name, node);
      }
    }
  };
  walk(root, (node) => {
    if (node.type === 'Program' || node.type === 'Block') checkBlock(node.body);
  });
  if (problems.length > 0) {
    throw new PawSyntaxError(problems[0], root.line || 1, root.col || 1, sourceName);
  }
  return true;
}
export function patternNames(pattern, out = []) {
  if (!pattern) return out;
  if (pattern.type === 'Identifier') out.push(pattern.name);
  else if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties) {
      if (prop.type === 'RestElement') patternNames(prop.argument, out);
      else patternNames(prop.value, out);
    }
  } else if (pattern.type === 'ArrayPattern') {
    for (const el of pattern.elements) patternNames(el, out);
  } else if (pattern.type === 'RestElement') patternNames(pattern.argument, out);
  else if (pattern.type === 'AssignmentPattern') patternNames(pattern.left, out);
  return out;
}
export function freeVariables(root) {
  const declaredStack = [new Set()];
  const free = new Set();
  const declare = (name) => declaredStack[declaredStack.length - 1].add(name);
  const isDeclared = (name) => declaredStack.some((scope) => scope.has(name));
  const visitPattern = (pattern) => {
    for (const name of patternNames(pattern)) declare(name);
    walk(pattern, (node) => {
      if (node.type === 'AssignmentPattern') visit(node.right);
      if (node.type === 'Property' && node.computed) visit(node.key);
    });
  };
  function visit(node) {
    if (!isNode(node)) return;
    if (node.type === 'Identifier') {
      if (!isDeclared(node.name)) free.add(node.name);
      return;
    }
    if (node.type === 'FunctionDecl' || node.type === 'FunctionExpr' || node.type === 'ArrowFunction') {
      if (node.id) declare(node.id.name);
      declaredStack.push(new Set());
      for (const param of node.params) visitPattern(param);
      visit(node.body);
      declaredStack.pop();
      return;
    }
    if (node.type === 'VarDecl') {
      for (const decl of node.declarations) {
        if (decl.init) visit(decl.init);
        visitPattern(decl.id);
      }
      return;
    }
    if (node.type === 'ClassDecl' || node.type === 'ClassExpr') {
      if (node.id) declare(node.id.name);
      if (node.superClass) visit(node.superClass);
      for (const member of node.body.body) {
        if (member.computed) visit(member.key);
        if (member.value) visit(member.value);
      }
      return;
    }
    if (node.type === 'Member' && !node.computed) {
      visit(node.object);
      return;
    }
    if (node.type === 'Property' && !node.computed && node.value && node.value.type !== 'Identifier') {
      visit(node.value);
      return;
    }
    for (const child of childNodes(node)) visit(child);
  }
  visit(root);
  return [...free].sort();
}
export function collectStringLiterals(root) {
  const out = [];
  walk(root, (node) => {
    if (node.type === 'Literal' && typeof node.value === 'string') out.push(node.value);
    if (node.type === 'TemplateLiteral') out.push(...node.quasis);
  });
  return out;
}
export function maxDepth(root) {
  if (!isNode(root)) return 0;
  const children = childNodes(root);
  if (children.length === 0) return 1;
  return 1 + Math.max(...children.map((child) => maxDepth(child)));
}
export function summarizeAst(root) {
  const byType = {};
  let total = 0;
  walk(root, (node) => {
    total += 1;
    byType[node.type] = (byType[node.type] || 0) + 1;
  });
  return { total, byType, depth: maxDepth(root), freeVariables: freeVariables(root) };
}
