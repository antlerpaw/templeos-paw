import { PdfDict, PdfString, name } from './objects.mjs';
import { colorArray } from './colors.mjs';
export function flattenOutline(items, depth = 0, out = []) {
  for (const item of items) {
    out.push({ item, depth });
    if (item.children && item.children.length) {
      flattenOutline(item.children, depth + 1, out);
    }
  }
  return out;
}
export function countOutlineItems(items) {
  let count = 0;
  for (const item of items) {
    count += 1;
    if (item.children) count += countOutlineItems(item.children);
  }
  return count;
}
export function visibleCount(items) {
  let count = 0;
  for (const item of items) {
    count += 1;
    if (item.open !== false && item.children) count += visibleCount(item.children);
  }
  return count;
}
function destFor(item, pageRefs) {
  if (item.dest) return item.dest;
  let pageRef = item.pageRef;
  if (!pageRef && item.page !== undefined) pageRef = pageRefs[item.page];
  if (!pageRef) throw new TypeError(`outline item "${item.title}" has no page`);
  const fit = item.fit || 'XYZ';
  if (fit === 'Fit') return [pageRef, name('Fit')];
  if (fit === 'FitH') return [pageRef, name('FitH'), item.y ?? null];
  return [pageRef, name('XYZ'), item.x ?? null, item.y ?? null, item.zoom ?? null];
}
export function buildOutline(writer, items, pageRefs) {
  if (!items || items.length === 0) return null;
  const outlinesRef = writer.allocate();
  const buildLevel = (levelItems, parentRef) => {
    const refs = levelItems.map(() => writer.allocate());
    levelItems.forEach((item, idx) => {
      const d = new PdfDict({
        Title: new PdfString(item.title || 'Untitled'),
        Parent: parentRef,
        Dest: destFor(item, pageRefs),
      });
      if (idx > 0) d.set('Prev', refs[idx - 1]);
      if (idx < levelItems.length - 1) d.set('Next', refs[idx + 1]);
      if (item.color) d.set('C', colorArray(item.color));
      let flags = 0;
      if (item.italic) flags |= 1;
      if (item.bold) flags |= 2;
      if (flags) d.set('F', flags);
      writer.setObject(refs[idx], d);
      if (item.children && item.children.length) {
        const childRefs = buildLevel(item.children, refs[idx]);
        d.set('First', childRefs[0]);
        d.set('Last', childRefs[childRefs.length - 1]);
        const open = item.open !== false;
        const count = visibleCount(item.children);
        d.set('Count', open ? count : -count);
        writer.setObject(refs[idx], d);
      }
    });
    return refs;
  };
  const topRefs = buildLevel(items, outlinesRef);
  const root = new PdfDict({
    Type: name('Outlines'),
    First: topRefs[0],
    Last: topRefs[topRefs.length - 1],
    Count: visibleCount(items),
  });
  writer.setObject(outlinesRef, root);
  return outlinesRef;
}
export function readOutline(getObject, outlinesRef) {
  if (!outlinesRef) return [];
  const root = getObject(outlinesRef);
  if (!root || !root.get) return [];
  const readLevel = (firstRef, guard = new Set()) => {
    const items = [];
    let current = firstRef;
    while (current && !guard.has(current.num)) {
      guard.add(current.num);
      const node = getObject(current);
      if (!node || !node.get) break;
      const title = node.get('Title');
      const dest = node.get('Dest');
      const count = node.get('Count');
      const item = {
        title: title ? title.value : '',
        dest,
        pageRef: Array.isArray(dest) ? dest[0] : undefined,
        open: count === undefined ? true : count >= 0,
        children: [],
      };
      const first = node.get('First');
      if (first) item.children = readLevel(first, guard);
      items.push(item);
      current = node.get('Next');
    }
    return items;
  };
  return readLevel(root.get('First'));
}
export function outlineToText(items, indent = 0) {
  const lines = [];
  for (const item of items) {
    lines.push('  '.repeat(indent) + '- ' + item.title);
    if (item.children && item.children.length) {
      lines.push(outlineToText(item.children, indent + 1));
    }
  }
  return lines.join('\n');
}
export function findOutlineItem(items, title) {
  for (const item of items) {
    if (item.title === title) return item;
    if (item.children) {
      const found = findOutlineItem(item.children, title);
      if (found) return found;
    }
  }
  return null;
}
export function sortOutlineByPage(items) {
  const sorted = [...items].sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
  for (const item of sorted) {
    if (item.children) item.children = sortOutlineByPage(item.children);
  }
  return sorted;
}
export function validateOutline(items, pageCount) {
  const problems = [];
  const walk = (list, path) => {
    list.forEach((item, i) => {
      const here = `${path}[${i}]`;
      if (!item.title) problems.push(`${here}: missing title`);
      if (item.page !== undefined && (item.page < 0 || item.page >= pageCount)) {
        problems.push(`${here}: page ${item.page} out of range 0..${pageCount - 1}`);
      }
      if (item.children) walk(item.children, here + '.children');
    });
  };
  walk(items, 'outline');
  return problems;
}
