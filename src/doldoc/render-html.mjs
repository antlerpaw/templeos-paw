// HTML renderer: semantic markup for blocks, palette classes for colour,
// highlighted code, accessible tables/lists, and a standalone document
// export with an embedded TempleOS-flavoured stylesheet.

import { isDefaultStyle, paletteCss, styleClasses, styleToCss } from './colors.mjs';
import { escapeHtml, highlightCss, highlightToHtml, isPawLang } from './highlight.mjs';
import { inlineText, slugify } from './parser.mjs';

export { escapeHtml };

const SAFE_PROTOCOLS = /^(https?:|mailto:|ftp:|#|\/|\.\/|\.\.\/)/i;

export function safeHref(target) {
  const href = String(target ?? '').trim();
  if (!href) return '#';
  if (SAFE_PROTOCOLS.test(href)) return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return '#blocked';
  return href; // relative document reference like "other.DD" or "page#anchor"
}

function styleAttr(style) {
  if (!style || isDefaultStyle(style)) return '';
  const classes = styleClasses(style);
  return classes.length ? ` class="${classes.join(' ')}"` : '';
}

function inlineStyleAttr(style) {
  if (!style || isDefaultStyle(style)) return '';
  const css = styleToCss(style);
  return css ? ` style="${escapeHtml(css)}"` : '';
}

/** Render inline nodes. options: { inlineStyles, linkResolver, spriteResolver } */
export function renderInlineHtml(children = [], options = {}) {
  return children.map((child) => renderInlineNode(child, options)).join('');
}

function renderInlineNode(child, options) {
  const attr = options.inlineStyles ? inlineStyleAttr(child.style) : styleAttr(child.style);
  switch (child.type) {
    case 'text':
      return attr ? `<span${attr}>${escapeHtml(child.text)}</span>` : escapeHtml(child.text);
    case 'code':
      return `<code${attr}>${escapeHtml(child.text)}</code>`;
    case 'link': {
      const resolved = options.linkResolver
        ? options.linkResolver(child.target, child)
        : child.target;
      const href = escapeHtml(safeHref(resolved));
      const title = child.title ? ` title="${escapeHtml(child.title)}"` : '';
      const cls = child.kind === 'button' ? ' class="doldoc-button"'
        : child.kind === 'menu' ? ' class="doldoc-menu-link"' : '';
      const external = /^https?:/i.test(resolved) ? ' rel="noopener noreferrer"' : '';
      return `<a href="${href}"${title}${cls}${external}>${escapeHtml(child.text)}</a>`;
    }
    case 'sprite': {
      const src = options.spriteResolver
        ? options.spriteResolver(child.name, child)
        : null;
      const alt = escapeHtml(child.alt ?? child.name);
      if (src) {
        return `<img class="doldoc-sprite" src="${escapeHtml(src)}" alt="${alt}"`
          + ` width="${child.width ?? 16}" height="${child.height ?? 16}" loading="lazy">`;
      }
      return `<span class="doldoc-sprite-placeholder" role="img" aria-label="${alt}"`
        + ` data-sprite="${escapeHtml(child.name)}">✿ ${alt}</span>`;
    }
    case 'anchor':
      return `<a id="${escapeHtml(child.name)}" class="doldoc-anchor"></a>`;
    case 'linebreak':
      return '<br>';
    case 'pagebreak':
      return '<hr class="doldoc-pagebreak">';
    case 'unknown':
      return `<span class="doldoc-unknown" title="unknown DolDoc command">${escapeHtml(child.raw)}</span>`;
    default:
      return child.children ? renderInlineHtml(child.children, options) : '';
  }
}

export function renderBlockHtml(block, options = {}) {
  switch (block.type) {
    case 'heading': {
      const level = Math.min(6, Math.max(1, block.level));
      const id = slugify(inlineText(block.children));
      return `<h${level} id="${escapeHtml(id)}">${renderInlineHtml(block.children, options)}</h${level}>`;
    }
    case 'paragraph': {
      const align = block.align && block.align !== 'left'
        ? ` style="text-align:${block.align}"` : '';
      return `<p${align}>${renderInlineHtml(block.children, options)}</p>`;
    }
    case 'list':
      return renderListHtml(block, options);
    case 'table':
      return renderTableHtml(block, options);
    case 'code': {
      const lang = block.lang ?? 'text';
      const body = isPawLang(lang) || ['c', 'js', 'javascript', 'holyc'].includes(lang)
        ? highlightToHtml(block.text)
        : escapeHtml(block.text);
      const label = lang !== 'text'
        ? `<div class="doldoc-code-lang">${escapeHtml(lang)}</div>` : '';
      return `<div class="doldoc-code">${label}<pre><code class="language-${escapeHtml(lang)}">${body}</code></pre></div>`;
    }
    case 'quote':
      return `<blockquote>${block.children.map((b) => renderBlockHtml(b, options)).join('\n')}</blockquote>`;
    case 'hr':
      return '<hr>';
    case 'pagebreak':
      return '<hr class="doldoc-pagebreak">';
    case 'sprite': {
      const inner = renderInlineNode({ ...block, type: 'sprite' }, options);
      const caption = block.alt && block.alt !== block.name
        ? `<figcaption>${escapeHtml(block.alt)}</figcaption>` : '';
      return `<figure class="doldoc-figure">${inner}${caption}</figure>`;
    }
    case 'fold': {
      const open = block.expanded || options.expandFolds ? ' open' : '';
      const inner = block.children.map((b) => renderBlockHtml(b, options)).join('\n');
      return `<details class="doldoc-fold"${open}><summary>${escapeHtml(block.title)}</summary>\n${inner}\n</details>`;
    }
    case 'definitionList': {
      const items = block.items.map((item) => {
        const defs = item.definitions
          .map((d) => `<dd>${renderInlineHtml(d, options)}</dd>`).join('');
        return `<dt>${renderInlineHtml(item.term, options)}</dt>${defs}`;
      }).join('\n');
      return `<dl>\n${items}\n</dl>`;
    }
    default:
      return block.children
        ? block.children.map((b) => renderBlockHtml(b, options)).join('\n')
        : '';
  }
}

function renderListHtml(list, options) {
  const tag = list.ordered ? 'ol' : 'ul';
  const start = list.ordered && list.start && list.start !== 1
    ? ` start="${list.start}"` : '';
  const items = list.items.map((item) => {
    const own = item.children.filter((c) => c.type !== 'list');
    const nested = item.children.filter((c) => c.type === 'list')
      .map((child) => renderListHtml(child, options)).join('\n');
    let content = renderInlineHtml(own, options);
    if (item.checked !== null && item.checked !== undefined) {
      const checked = item.checked ? ' checked' : '';
      content = `<label><input type="checkbox" disabled${checked}> ${content}</label>`;
    }
    return `<li>${content}${nested ? `\n${nested}` : ''}</li>`;
  }).join('\n');
  return `<${tag}${start}>\n${items}\n</${tag}>`;
}

function renderTableHtml(block, options) {
  const alignAttr = (col) => {
    const align = block.aligns?.[col];
    return align && align !== 'left' ? ` style="text-align:${align}"` : '';
  };
  const head = block.header
    .map((cell, col) => `<th scope="col"${alignAttr(col)}>${renderInlineHtml(cell, options)}</th>`)
    .join('');
  const body = block.rows.map((row) => `<tr>${row
    .map((cell, col) => `<td${alignAttr(col)}>${renderInlineHtml(cell, options)}</td>`)
    .join('')}</tr>`).join('\n');
  return `<table class="doldoc-table">\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

/** Body fragment: <article class="doldoc">…</article> */
export function renderHtml(doc, options = {}) {
  const inner = doc.children.map((block) => renderBlockHtml(block, options)).join('\n');
  return `<article class="doldoc">\n${inner}\n</article>`;
}

export function doldocCss() {
  return [
    '.doldoc{font-family:ui-monospace,Menlo,Consolas,monospace;background:#000;color:#aaa;',
    '  padding:1.5rem;line-height:1.5;max-width:80ch;margin:0 auto}',
    '.doldoc h1{color:#ffff55;background:#0000aa;text-align:center;padding:.25rem}',
    '.doldoc h2{color:#55ffff;border-bottom:1px solid #00aaaa}',
    '.doldoc h3{color:#55ff55}.doldoc h4{color:#fff}',
    '.doldoc a{color:#5555ff;text-decoration:underline}',
    '.doldoc a:hover{color:#55ffff}',
    '.doldoc .doldoc-button{display:inline-block;border:1px solid #aaa;padding:.1rem .6rem;',
    '  background:#555;color:#fff;text-decoration:none}',
    '.doldoc code{background:#555;color:#55ff55;padding:0 .25rem}',
    '.doldoc .doldoc-code{background:#000;border:1px solid #555;margin:1rem 0}',
    '.doldoc .doldoc-code-lang{color:#555;border-bottom:1px solid #333;padding:.1rem .5rem}',
    '.doldoc pre{margin:0;padding:.75rem;overflow-x:auto}',
    '.doldoc pre code{background:none;padding:0;color:#aaa}',
    '.doldoc blockquote{border-left:3px solid #00aaaa;margin-left:0;padding-left:1rem;color:#00aaaa}',
    '.doldoc table{border-collapse:collapse;margin:1rem 0}',
    '.doldoc th,.doldoc td{border:1px solid #555;padding:.25rem .75rem}',
    '.doldoc th{background:#0000aa;color:#fff}',
    '.doldoc hr{border:none;border-top:1px solid #555}',
    '.doldoc .doldoc-pagebreak{border-top:2px dashed #aa5500}',
    '.doldoc .doldoc-sprite{image-rendering:pixelated;vertical-align:middle}',
    '.doldoc .doldoc-sprite-placeholder{color:#ffff55;border:1px dashed #aa5500;padding:0 .4rem}',
    '.doldoc .doldoc-figure{text-align:center}',
    '.doldoc details{border:1px solid #333;padding:.5rem 1rem;margin:1rem 0}',
    '.doldoc summary{color:#55ffff;cursor:pointer;font-weight:bold}',
    '.doldoc dt{font-weight:bold;color:#fff}.doldoc dd{margin-left:2rem}',
    '.doldoc .doldoc-unknown{color:#555}',
    paletteCss('.doldoc'),
    highlightCss('.doldoc'),
  ].join('\n');
}

/** Complete standalone HTML document with embedded CSS. */
export function renderHtmlDocument(doc, options = {}) {
  const title = escapeHtml(options.title ?? doc.meta?.title ?? 'DolDoc');
  const lang = escapeHtml(options.lang ?? 'en');
  const body = renderHtml(doc, options);
  return [
    '<!DOCTYPE html>',
    `<html lang="${lang}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    '<style>',
    'body{margin:0;background:#111}',
    doldocCss(),
    '</style>',
    '</head>',
    '<body>',
    body,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** Table of contents as nested HTML list from the heading outline. */
export function renderTocHtml(outlineItems) {
  if (!outlineItems.length) return '';
  const items = outlineItems.map((item) => {
    const indent = '  '.repeat(Math.max(0, item.level - 1));
    return `${indent}<li class="toc-level-${item.level}">`
      + `<a href="#${escapeHtml(item.anchor)}">${escapeHtml(item.text)}</a></li>`;
  }).join('\n');
  return `<nav class="doldoc-toc"><ul>\n${items}\n</ul></nav>`;
}
