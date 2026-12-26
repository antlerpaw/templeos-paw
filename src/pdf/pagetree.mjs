import { PdfDict, name, dictGet, nameValue } from './objects.mjs';
import { normalizeRect } from './geometry.mjs';
export const INHERITABLE_KEYS = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
export function buildPageTree(writer, pageRefs, options = {}) {
  const fanout = options.fanout || 8;
  if (pageRefs.length === 0) throw new RangeError('page tree needs at least one page');
  if (pageRefs.length <= fanout && !options.forceIntermediate) {
    const rootRef = writer.allocate();
    const root = new PdfDict({
      Type: name('Pages'),
      Kids: [...pageRefs],
      Count: pageRefs.length,
    });
    if (options.mediaBox) root.set('MediaBox', options.mediaBox);
    writer.setObject(rootRef, root);
    for (const pageRef of pageRefs) setParent(writer, pageRef, rootRef);
    return rootRef;
  }
  let level = pageRefs.map((ref) => ({ ref, count: 1, isPage: true }));
  while (level.length > 1) {
    const nextLevel = [];
    for (let i = 0; i < level.length; i += fanout) {
      const chunk = level.slice(i, i + fanout);
      const nodeRef = writer.allocate();
      const count = chunk.reduce((sum, c) => sum + c.count, 0);
      const node = new PdfDict({
        Type: name('Pages'),
        Kids: chunk.map((c) => c.ref),
        Count: count,
      });
      if (options.mediaBox && level.length <= fanout) node.set('MediaBox', options.mediaBox);
      writer.setObject(nodeRef, node);
      for (const child of chunk) setParent(writer, child.ref, nodeRef);
      nextLevel.push({ ref: nodeRef, count, isPage: false });
    }
    level = nextLevel;
    if (level.length === 1) break;
  }
  return level[0].ref;
}
function setParent(writer, childRef, parentRef) {
  const obj = writer.getObject(childRef);
  if (obj instanceof PdfDict) obj.set('Parent', parentRef);
  else if (obj && obj.dict) obj.dict.set('Parent', parentRef);
}
export function traversePageTree(getObject, pagesRootRef) {
  const pages = [];
  const visited = new Set();
  const walk = (ref, inherited) => {
    if (!ref || visited.has(ref.num)) return;
    visited.add(ref.num);
    const node = getObject(ref);
    if (!node) return;
    const dictObj = node.dict || node;
    const merged = { ...inherited };
    for (const key of INHERITABLE_KEYS) {
      const v = dictObj.get ? dictObj.get(key) : undefined;
      if (v !== undefined) merged[key] = v;
    }
    const type = nameValue(dictObj.get ? dictObj.get('Type') : undefined);
    const kids = dictObj.get ? dictObj.get('Kids') : undefined;
    if (type === 'Page' || !kids) {
      pages.push(makePageInfo(ref, dictObj, merged, pages.length));
      return;
    }
    for (const kid of kids) walk(kid, merged);
  };
  walk(pagesRootRef, {});
  return pages;
}
function makePageInfo(ref, dictObj, inherited, index) {
  const mediaBox = dictObj.get('MediaBox') || inherited.MediaBox || [0, 0, 612, 792];
  const cropBox = dictObj.get('CropBox') || inherited.CropBox || mediaBox;
  const rotate = dictObj.get('Rotate') ?? inherited.Rotate ?? 0;
  const rect = normalizeRect(mediaBox);
  const crop = normalizeRect(cropBox);
  return {
    index,
    ref,
    dict: dictObj,
    mediaBox,
    cropBox,
    width: rect.width,
    height: rect.height,
    cropWidth: crop.width,
    cropHeight: crop.height,
    rotate: ((rotate % 360) + 360) % 360,
    resources: dictObj.get('Resources') || inherited.Resources,
    contents: dictObj.get('Contents'),
    annots: dictObj.get('Annots'),
  };
}
export function pageCountFromTree(getObject, pagesRootRef) {
  const root = getObject(pagesRootRef);
  const dictObj = root && (root.dict || root);
  if (dictObj && typeof dictObj.get('Count') === 'number') return dictObj.get('Count');
  return traversePageTree(getObject, pagesRootRef).length;
}
export function findPage(getObject, pagesRootRef, index) {
  const pages = traversePageTree(getObject, pagesRootRef);
  if (index < 0 || index >= pages.length) {
    throw new RangeError(`page ${index} out of range 0..${pages.length - 1}`);
  }
  return pages[index];
}
export function effectiveBox(page, boxName = 'MediaBox') {
  const value = page.dict.get(boxName);
  if (value) return normalizeRect(value);
  if (boxName === 'CropBox') return normalizeRect(page.cropBox);
  return normalizeRect(page.mediaBox);
}
export function displaySize(page) {
  const rotated = page.rotate === 90 || page.rotate === 270;
  return rotated
    ? { width: page.height, height: page.width }
    : { width: page.width, height: page.height };
}
