export * from "./dom.mjs";
export * from "./selectors.mjs";
export * from "./html.mjs";
export * from "./css.mjs";
export * from "./style.mjs";
export * from "./text.mjs";
export * from "./layout.mjs";
export * from "./paint.mjs";
export * from "./browser.mjs";
import { Browser } from "./browser.mjs";
import { parseHTML } from "./html.mjs";
import { StyleEngine } from "./style.mjs";
import { LayoutEngine } from "./layout.mjs";
import { Painter } from "./paint.mjs";
export async function renderPage(html, options = {}) {
  const browser = new Browser(options);
  await browser.loadHTML(html, options.url || "https://example.test/");
  const { displayList, framebuffer } = browser.paint();
  return { browser, document: browser.document, rootBox: browser.rootBox,
    styles: browser.styles, displayList, framebuffer };
}
export function renderStatic(html, options = {}) {
  const width = options.width ?? 1024;
  const height = options.height ?? 768;
  const document = parseHTML(html, options.url || "https://example.test/");
  const styleEngine = new StyleEngine({ width, height });
  const styles = styleEngine.computeDocument(document);
  const layoutEngine = new LayoutEngine({ width, height, styles });
  const rootBox = layoutEngine.layoutDocument(document);
  const painter = new Painter({ width, height });
  const { displayList, framebuffer } = painter.paint(rootBox);
  return { document, styles, rootBox, displayList, framebuffer,
    styleEngine, layoutEngine, painter };
}
