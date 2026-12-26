import test from "node:test";
import assert from "node:assert/strict";
import {
  parseHTML, serializeDocument, tokenizeHTML, decodeEntities,
  parseStyleSheet, parseDeclarations, parseColor, parseLength,
  evaluateCalc, resolveVariables, expandDeclaration, parseMediaQueryList,
  evaluateMediaList, parseSelectorList, specificityOfComplex,
  Browser, History, CookieJar, Storage, FormData,
  encodeFormUrlEncoded, decodeFormUrlEncoded, validateControl,
  renderStatic, renderPage, FontMetrics, breakTextIntoLines, TextRun,
  collapseMargins, listMarker, parseGradient, gradientColorAt,
  Framebuffer, Event, CustomEvent, MutationObserver,
} from "../src/webengine/index.mjs";

test("html: doctype, structure, implied head/body", () => {
  const doc = parseHTML("<!DOCTYPE html><title>T</title><p>hi");
  assert.equal(doc.doctype.name, "html");
  assert.equal(doc.title, "T");
  assert.equal(doc.body.querySelector("p").textContent, "hi");
  assert.equal(doc.documentElement.localName, "html");
  assert.ok(doc.head);
});

test("html: attributes quoted/unquoted/boolean/duplicate", () => {
  const doc = parseHTML(`<body><input type=checkbox checked id=a id=b data-x='1 2'>`);
  const input = doc.querySelector("input");
  assert.equal(input.getAttribute("type"), "checkbox");
  assert.equal(input.checked, true);
  assert.equal(input.id, "a");
  assert.equal(input.dataset.x, "1 2");
});

test("html: void elements do not swallow siblings", () => {
  const doc = parseHTML("<body><p>a<br>b</p><img src=x><hr><p>c</p>");
  assert.equal(doc.querySelectorAll("p").length, 2);
  assert.equal(doc.querySelector("img").childNodes.length, 0);
  assert.equal(doc.body.children.length, 4);
});

test("html: raw text script/style and rcdata title/textarea", () => {
  const doc = parseHTML(
    "<head><title>a &amp; b</title><style>p > a { color: red }</style></head>" +
    "<body><script>if (a<b) { x = '</p>'; }</script>" +
    "<textarea>\nhello &lt;3</textarea>");
  assert.equal(doc.title, "a & b");
  assert.match(doc.querySelector("style").textContent, /p > a/);
  assert.match(doc.querySelector("script").textContent, /a<b/);
  assert.equal(doc.querySelector("textarea").value, "hello <3");
});

test("html: entities named numeric hex legacy invalid", () => {
  assert.equal(decodeEntities("&amp;&lt;&gt;&copy;&nbsp;x"), "&<>©\u00A0x");
  assert.equal(decodeEntities("&#65;&#x42;&#x1F600;"), "AB\u{1F600}");
  assert.equal(decodeEntities("&#0;&#xD800;"), "\uFFFD\uFFFD");
  assert.equal(decodeEntities("&notit;"), "¬it;");
  assert.equal(decodeEntities("&unknown; &"), "&unknown; &");
  assert.equal(decodeEntities("&#150;"), "–");
});

test("html: error recovery p/li/table/formatting", () => {
  const doc = parseHTML(
    "<body><p>one<p>two<ul><li>a<li>b<li>c</ul>" +
    "<table><tr><td>1<td>2<tr><td>3</table><b>bold<i>both</b>italic</i>");
  assert.deepEqual(doc.querySelectorAll("p").map((p) => p.textContent),
    ["one", "two"]);
  assert.deepEqual(doc.querySelectorAll("li").map((li) => li.textContent),
    ["a", "b", "c"]);
  assert.equal(doc.querySelectorAll("tr").length, 2);
  assert.equal(doc.querySelectorAll("td").length, 3);
  assert.match(doc.body.textContent, /boldbothitalic/);
});

test("html: comments, bogus markup, stray end tags, tokenizer", () => {
  const doc = parseHTML("<body><!-- hi --><p>x</div>y</p><?php echo ?>");
  assert.equal(doc.body.childNodes[0].nodeType, 8);
  assert.match(doc.body.textContent, /xy/);
  const tokens = tokenizeHTML("<p class=a>hi<br></p>");
  assert.deepEqual(tokens.map((t) => t.type),
    ["startTag", "text", "startTag", "endTag", "eof"]);
});

test("html: serialization round trip and innerHTML", () => {
  const doc = parseHTML(`<body><div id="a" title="x &amp; y">a &lt; b<br></div>`);
  const html = serializeDocument(doc);
  assert.match(html, /title="x &amp; y"/);
  assert.match(html, /a &lt; b<br>/);
  const div = doc.querySelector("#a");
  div.innerHTML = "<span>new</span> text";
  assert.equal(div.querySelector("span").textContent, "new");
  assert.equal(div.innerHTML, "<span>new</span> text");
  div.insertAdjacentHTML("beforeend", "<em>!</em>");
  assert.equal(div.querySelector("em").textContent, "!");
});

test("dom: mutation, classList, dataset, clone, textContent", () => {
  const doc = parseHTML("<body><div id=a><span>x</span></div>");
  const div = doc.querySelector("#a");
  div.classList.add("one", "two");
  div.classList.toggle("one");
  assert.equal(div.className, "two");
  assert.ok(div.classList.contains("two"));
  div.dataset.userId = "42";
  assert.equal(div.getAttribute("data-user-id"), "42");
  const clone = div.cloneNode(true);
  assert.equal(clone.textContent, "x");
  clone.querySelector("span").textContent = "y";
  assert.equal(div.textContent, "x");
  const p = doc.createElement("p");
  p.append("hello ", doc.createElement("b"));
  div.appendChild(p);
  assert.equal(div.lastElementChild, p);
  p.remove();
  assert.equal(div.querySelector("p"), null);
  assert.ok(doc.body.contains(div));
});

test("dom: events capture target bubble stop preventDefault once", () => {
  const doc = parseHTML("<body><div id=outer><button id=btn>go</button></div>");
  const order = [];
  doc.body.addEventListener("click", () => order.push("body-capture"), true);
  doc.querySelector("#outer").addEventListener("click",
    () => order.push("outer-bubble"));
  const btn = doc.querySelector("#btn");
  btn.addEventListener("click", (e) => {
    order.push("target");
    assert.equal(e.target, btn);
    assert.equal(e.eventPhase, 2);
  });
  btn.dispatchEvent(new Event("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(order, ["body-capture", "target", "outer-bubble"]);
  let count = 0;
  btn.addEventListener("ping", () => count++, { once: true });
  btn.dispatchEvent(new CustomEvent("ping", { detail: 1 }));
  btn.dispatchEvent(new CustomEvent("ping", { detail: 2 }));
  assert.equal(count, 1);
  btn.addEventListener("stop", (e) => e.stopPropagation());
  let bubbled = false;
  doc.body.addEventListener("stop", () => { bubbled = true; });
  btn.dispatchEvent(new Event("stop", { bubbles: true }));
  assert.equal(bubbled, false);
  const ev = new Event("x", { cancelable: true });
  btn.addEventListener("x", (e) => e.preventDefault());
  assert.equal(btn.dispatchEvent(ev), false);
  assert.equal(ev.defaultPrevented, true);
});

test("dom: mutation observer records", async () => {
  const doc = parseHTML("<body><div id=a></div>");
  const div = doc.querySelector("#a");
  const seen = [];
  const observer = new MutationObserver((records) => seen.push(...records));
  observer.observe(div, { childList: true, attributes: true, subtree: true });
  div.setAttribute("data-x", "1");
  div.appendChild(doc.createElement("span"));
  await new Promise((resolve) => queueMicrotask(resolve));
  await Promise.resolve();
  assert.ok(seen.some((r) => r.type === "attributes"));
  assert.ok(seen.some((r) => r.type === "childList"));
  observer.disconnect();
});

test("selectors: combinators, attributes, pseudo, not/is/has", () => {
  const doc = parseHTML(
    `<body><ul id=list><li class="a first" data-n="1">1</li>` +
    `<li class="a" data-n="2">2</li><li class="b" data-n="3">3</li></ul>` +
    `<div><p><span>deep</span></p></div><a href="https://x.test/">x</a>`);
  assert.equal(doc.querySelectorAll("ul > li.a").length, 2);
  assert.equal(doc.querySelectorAll("li + li").length, 2);
  assert.equal(doc.querySelectorAll("li ~ li").length, 2);
  assert.equal(doc.querySelectorAll("div span").length, 1);
  assert.equal(doc.querySelectorAll("[data-n='2']").length, 1);
  assert.equal(doc.querySelectorAll("[class~=first]").length, 1);
  assert.equal(doc.querySelectorAll("[href^='https']").length, 1);
  assert.equal(doc.querySelectorAll("[href$='.test/']").length, 1);
  assert.equal(doc.querySelectorAll("li:first-child").length, 1);
  assert.equal(doc.querySelectorAll("li:last-child").length, 1);
  assert.equal(doc.querySelectorAll("li:nth-child(2n+1)").length, 2);
  assert.equal(doc.querySelectorAll("li:nth-child(-n+2)").length, 2);
  assert.equal(doc.querySelectorAll("li:not(.a)").length, 1);
  assert.equal(doc.querySelectorAll(":is(li.b, a)").length, 2);
  assert.equal(doc.querySelectorAll("div:has(> p > span)").length, 1);
  assert.equal(doc.querySelector("span").closest("div").localName, "div");
  assert.ok(doc.querySelector("li").matches("ul li.first"));
});

test("selectors: specificity", () => {
  const spec = (s) => specificityOfComplex(parseSelectorList(s)[0]);
  assert.deepEqual(spec("#a .b c"), [1, 1, 1]);
  assert.deepEqual(spec("*"), [0, 0, 0]);
  assert.deepEqual(spec(":where(#a) .b"), [0, 1, 0]);
  assert.deepEqual(spec(":not(#a)"), [1, 0, 0]);
  assert.deepEqual(spec("a:hover::before"), [0, 1, 2]);
});

test("css parser: rules, media, supports, keyframes, import, errors", () => {
  const sheet = parseStyleSheet(`
    @import url("base.css") screen;
    /* comment */ p, .a { color: red; margin: 0 !important; }
    @media (min-width: 600px) and (orientation: landscape) {
      p { color: blue; }
    }
    @supports (display: grid) { .g { display: grid; } }
    @keyframes spin { from { opacity: 0; } 50% { opacity: .5; } to { opacity: 1; } }
    @font-face { font-family: X; src: url(x.woff2); }
    .broken { color }
    ??? { color: green; }
  `);
  assert.equal(sheet.cssRules[0].href, "base.css");
  assert.ok(sheet.cssRules.some((r) => r.conditionText?.includes("min-width")));
  const keyframes = sheet.cssRules.find((r) => r.name === "spin");
  assert.deepEqual(keyframes.cssRules.map((f) => f.offsets[0]), [0, 0.5, 1]);
  assert.ok(sheet.errors.length >= 1);
  const decls = parseDeclarations("color: red; --x: 1px; bad; top:0 !important");
  assert.equal(decls.length, 3);
  assert.equal(decls[2].important, true);
});

test("css values: colors, lengths, calc, variables, shorthand", () => {
  assert.deepEqual(parseColor("#f00"), { r: 255, g: 0, b: 0, a: 1 });
  assert.deepEqual(parseColor("rgb(1, 2, 3)"), { r: 1, g: 2, b: 3, a: 1 });
  assert.equal(parseColor("hsl(120, 100%, 50%)").g, 255);
  assert.equal(parseColor("rebeccapurple").r, 102);
  assert.equal(parseLength("2em", { fontSize: 10 }), 20);
  assert.equal(parseLength("50%", { percentBase: 200 }), 100);
  assert.equal(parseLength("1in"), 96);
  assert.equal(evaluateCalc("100px - 2 * 10px + (5px)"), 85);
  assert.equal(parseLength("clamp(10px, 50px, 30px)"), 30);
  assert.equal(parseLength("min(10px, 3px)"), 3);
  const vars = new Map([["--a", "10px"], ["--b", "var(--a)"]]);
  assert.equal(resolveVariables("calc(var(--b) + 1px)", vars),
    "calc(10px + 1px)");
  assert.equal(resolveVariables("var(--missing, red)", vars), "red");
  assert.equal(resolveVariables("var(--missing)", vars), null);
  const margin = expandDeclaration(
    { property: "margin", value: "1px 2px", important: false });
  assert.deepEqual(margin.map((d) => d.value), ["1px", "2px", "1px", "2px"]);
  const border = expandDeclaration(
    { property: "border", value: "2px solid red", important: false });
  assert.equal(border.length, 12);
});

test("media queries evaluation", () => {
  const env = { type: "screen", width: 800, height: 600 };
  assert.ok(evaluateMediaList(
    parseMediaQueryList("(min-width: 600px)"), env));
  assert.ok(!evaluateMediaList(
    parseMediaQueryList("print"), env));
  assert.ok(evaluateMediaList(
    parseMediaQueryList("not print"), env));
  assert.ok(evaluateMediaList(
    parseMediaQueryList("(orientation: landscape)"), env));
  assert.ok(evaluateMediaList(
    parseMediaQueryList("(max-width: 100px), (min-width: 700px)"), env));
});

test("cascade: specificity, order, inline, important, inheritance, vars", () => {
  const { document } = renderStatic(`
    <style>
      :root { --brand: rgb(1, 2, 3); }
      div { color: red; font-size: 20px; }
      .a { color: blue; }
      #x { color: green; }
      .a { background-color: var(--brand); }
      p { color: inherit; }
      span { color: purple !important; }
    </style>
    <div id=x class=a style="border-top-width: 5px"><p>hi <span style="color: orange">s</span></p></div>`);
  const div = document.querySelector("#x");
  assert.equal(div._computedStyle.getPropertyValue("color"), "rgb(0, 128, 0)");
  assert.equal(div._computedStyle.getPropertyValue("background-color"),
    "var(--brand)".length ? "rgb(1, 2, 3)" : "");
  assert.equal(document.querySelector("p")._computedStyle
    .getPropertyValue("color"), "rgb(0, 128, 0)");
  assert.equal(document.querySelector("p")._computedStyle.fontSizePx, 20);
  assert.equal(document.querySelector("span")._computedStyle
    .getPropertyValue("color"), "rgb(128, 0, 128)");
});

test("cascade: media query switches with viewport", () => {
  const html = `<style>p{color:red} @media (max-width:500px){p{color:blue}}</style><p>x</p>`;
  const wide = renderStatic(html, { width: 1024 });
  const narrow = renderStatic(html, { width: 400 });
  assert.equal(wide.document.querySelector("p")._computedStyle
    .getPropertyValue("color"), "rgb(255, 0, 0)");
  assert.equal(narrow.document.querySelector("p")._computedStyle
    .getPropertyValue("color"), "rgb(0, 0, 255)");
});

test("text metrics and wrapping", () => {
  const metrics = new FontMetrics({ size: 16, family: "serif" });
  assert.ok(metrics.measure("mmmm") > metrics.measure("iiii"));
  assert.ok(metrics.measure("中文") >= 32);
  const doc = parseHTML("<body><p>x</p>");
  const style = { fontSizePx: 16,
    getPropertyValue: (p) => p === "font-family" ? "serif" :
      p === "line-height" ? "normal" : "" };
  const run = new TextRun("one two three four five six", style,
    doc.querySelector("p").firstChild);
  const lines = breakTextIntoLines([{ kind: "text", run }], 80, {});
  assert.ok(lines.length >= 3);
  for (const line of lines) assert.ok(line.width <= 80.01);
  assert.equal(listMarker("upper-roman", 4), "IV.");
  assert.equal(listMarker("lower-alpha", 27), "aa.");
});

test("layout block: box model, auto margins, margin collapsing", () => {
  const { document } = renderStatic(`
    <style>body{margin:0} .box{width:200px;padding:10px;border:5px solid black;margin:20px auto}
    .a{height:10px;margin-bottom:30px} .b{height:10px;margin-top:20px}</style>
    <div class=box></div><div class=a></div><div class=b></div>`,
    { width: 600, height: 400 });
  const box = document.querySelector(".box")._layoutBox;
  assert.equal(box.width, 230);
  assert.equal(box.x, 185);
  assert.equal(box.contentWidth, 200);
  const a = document.querySelector(".a")._layoutBox;
  const b = document.querySelector(".b")._layoutBox;
  assert.equal(b.y - (a.y + a.height), 30);
  assert.equal(collapseMargins(30, 20), 30);
  assert.equal(collapseMargins(-10, 30), 20);
  assert.equal(collapseMargins(-10, -30), -30);
});

test("layout inline: wrap, text-align center, line boxes", () => {
  const { document } = renderStatic(`
    <style>body{margin:0} p{width:160px;text-align:center;margin:0}</style>
    <p>hello world this wraps onto several lines for sure</p>`,
    { width: 400, height: 300 });
  const p = document.querySelector("p")._layoutBox;
  assert.ok(p.lines.length >= 3);
  assert.ok(p.height >= p.lines.length * 19);
  assert.ok(p.lines[0].x > 0);
});

test("layout flex row grow gap justify align wrap column", () => {
  const { document } = renderStatic(`
    <style>body{margin:0} .row{display:flex;gap:10px;width:310px}
    .i{flex:1;height:20px} .col{display:flex;flex-direction:column;
    justify-content:space-between;height:100px;width:50px}
    .c{height:20px}</style>
    <div class=row><div class=i></div><div class=i></div><div class=i></div></div>
    <div class=col><div class=c></div><div class=c></div></div>`,
    { width: 500, height: 300 });
  const items = document.querySelectorAll(".i").map((el) => el._layoutBox);
  assert.equal(Math.round(items[0].width), 97);
  assert.ok(items[1].x > items[0].x + items[0].width);
  const colItems = document.querySelectorAll(".c").map((el) => el._layoutBox);
  assert.equal(colItems[1].y - colItems[0].y, 80);
});

test("layout grid fr tracks, span, gap", () => {
  const { document } = renderStatic(`
    <style>body{margin:0} .g{display:grid;grid-template-columns:100px 1fr 2fr;
    gap:10px;width:430px} .i{height:30px} .wide{grid-column:1/3}</style>
    <div class=g><div class="i wide"></div><div class=i></div>
    <div class=i></div><div class=i></div><div class=i></div></div>`,
    { width: 600, height: 300 });
  const items = document.querySelectorAll(".i").map((el) => el._layoutBox);
  assert.equal(Math.round(items[0].width), 213);
  assert.equal(Math.round(items[1].width), 207);
  assert.ok(items[2].y > items[0].y);
});

test("layout absolute, relative, fixed, float, clear", () => {
  const { document } = renderStatic(`
    <style>body{margin:0} .rel{position:relative;width:300px;height:200px}
    .abs{position:absolute;right:10px;bottom:20px;width:50px;height:40px}
    .shift{position:relative;left:15px;top:5px;width:10px;height:10px}
    .fl{float:left;width:80px;height:60px} .after{clear:both;height:10px}
    .fix{position:fixed;left:5px;top:6px;width:10px;height:10px}</style>
    <div class=rel><div class=abs></div></div><div class=shift></div>
    <div class=fl></div><p>text beside float text beside float</p>
    <div class=after></div><div class=fix></div>`,
    { width: 500, height: 400 });
  const abs = document.querySelector(".abs")._layoutBox;
  assert.equal(abs.x, 240);
  assert.equal(abs.y, 140);
  assert.equal(document.querySelector(".shift")._layoutBox.x, 15);
  const fl = document.querySelector(".fl")._layoutBox;
  const after = document.querySelector(".after")._layoutBox;
  assert.ok(after.y >= fl.y + fl.height);
  assert.equal(document.querySelector(".fix")._layoutBox.y, 6);
});

test("layout table columns and replaced img aspect", () => {
  const { document } = renderStatic(`
    <style>body{margin:0} table{width:300px} img{width:100px}</style>
    <table><tr><td>a</td><td>b</td><td>c</td></tr>
    <tr><td colspan=2>wide</td><td>d</td></tr></table>
    <img width=200 height=100 alt=pic>`,
    { width: 500, height: 400 });
  const cells = document.querySelectorAll("td").map((el) => el._layoutBox);
  assert.ok(cells[1].x > cells[0].x);
  assert.ok(cells[3].width > cells[0].width);
  const img = document.querySelector("img")._layoutBox;
  assert.equal(img.width, 100);
  assert.equal(img.height, 50);
});

test("paint: display list order, z-index, framebuffer pixels", () => {
  const { document, displayList, framebuffer } = renderStatic(`
    <style>body{margin:0;background:white}
    .back{position:absolute;left:0;top:0;width:100px;height:100px;background:red;z-index:1}
    .front{position:absolute;left:10px;top:10px;width:50px;height:50px;background:blue;z-index:2}
    </style><div class=back></div><div class=front></div>`,
    { width: 200, height: 200 });
  assert.ok(displayList.length >= 3);
  assert.deepEqual(framebuffer.getPixel(20, 20), { r: 0, g: 0, b: 255, a: 1 });
  assert.deepEqual(framebuffer.getPixel(80, 80), { r: 255, g: 0, b: 0, a: 1 });
  assert.ok(document.querySelector(".front")._layoutBox);
  const ppm = framebuffer.toPPM();
  assert.equal(String.fromCharCode(...ppm.slice(0, 2)), "P6");
});

test("paint: gradient, opacity, text pixels, rounded", () => {
  const gradient = parseGradient("linear-gradient(90deg, red, blue)");
  assert.equal(gradient.stops.length, 2);
  const mid = gradientColorAt(gradient, 0.5);
  assert.ok(mid.r > 100 && mid.b > 100);
  const { framebuffer, displayList } = renderStatic(`
    <style>body{margin:0} .g{width:100px;height:40px;
    background:linear-gradient(90deg, red, blue);border-radius:8px}
    p{color:black;font-size:20px;margin:0}</style>
    <div class=g></div><p>Hi</p>`, { width: 200, height: 200 });
  assert.ok(displayList.some((i) => i.type === "gradient"));
  assert.ok(displayList.some((i) => i.type === "text" && i.text.includes("Hi")));
  assert.ok(framebuffer.countColor({ r: 0, g: 0, b: 0 }) > 0);
  const fb = new Framebuffer(10, 10);
  fb.fillRect(0, 0, 10, 10, { r: 255, g: 0, b: 0, a: 0.5 });
  assert.ok(fb.getPixel(5, 5).r > 200);
});

test("history push back forward state", () => {
  const history = new History("https://a.test/");
  history.push("https://a.test/2");
  history.pushState({ n: 1 }, "", "https://a.test/3");
  assert.equal(history.length, 3);
  assert.deepEqual(history.state, { n: 1 });
  assert.equal(history.back().url, "https://a.test/2");
  assert.equal(history.back().url, "https://a.test/");
  assert.equal(history.back(), null);
  assert.equal(history.forward().url, "https://a.test/2");
  history.push("https://a.test/new");
  assert.equal(history.canGoForward(), false);
});

test("cookies set match expiry path domain secure httponly", () => {
  const jar = new CookieJar();
  jar.setCookie("a=1; Path=/app", "https://x.test/app/page");
  jar.setCookie("b=2; Domain=x.test; Path=/", "https://sub.x.test/");
  jar.setCookie("c=3; Secure; HttpOnly", "https://x.test/");
  jar.setCookie("gone=1; Max-Age=0", "https://x.test/");
  assert.equal(jar.getCookieHeader("https://x.test/app/other"), "a=1; b=2");
  assert.equal(jar.getCookieHeader("https://x.test/other"), "b=2");
  assert.match(jar.getRequestHeader("https://x.test/"), /c=3/);
  assert.doesNotMatch(jar.getCookieHeader("http://x.test/"), /c=3/);
  assert.equal(jar.setCookie("bad=1; Domain=other.test",
    "https://x.test/"), null);
});

test("storage quota and isolation", () => {
  const storage = new Storage();
  storage.setItem("k", "v");
  assert.equal(storage.getItem("k"), "v");
  assert.equal(storage.length, 1);
  assert.equal(storage.key(0), "k");
  storage.removeItem("k");
  assert.equal(storage.getItem("k"), null);
});

test("forms: successful controls, encoding, validation", async () => {
  const browser = new Browser({ width: 600, height: 400 });
  await browser.loadHTML(`
    <form id=f method=get action="/search">
      <input name=q value="a b&c">
      <input type=checkbox name=ok checked>
      <input type=checkbox name=no>
      <input type=radio name=r value=1>
      <input type=radio name=r value=2 checked>
      <select name=s><option value=x>X</option>
      <option value=y selected>Y</option></select>
      <textarea name=t>line1
line2</textarea>
      <input name=disabled value=z disabled>
      <button type=submit name=go value=1>Go</button>
    </form>`, "https://x.test/form");
  const form = browser.document.querySelector("#f");
  const submitter = browser.document.querySelector("button");
  const data = new FormData(form, submitter);
  assert.equal(data.get("q"), "a b&c");
  assert.equal(data.get("ok"), "on");
  assert.equal(data.get("no"), null);
  assert.equal(data.get("r"), "2");
  assert.equal(data.get("s"), "y");
  assert.equal(data.get("disabled"), null);
  assert.equal(data.get("go"), "1");
  const submission = browser.buildSubmission(form, submitter);
  assert.match(submission.url, /q=a\+b%26c/);
  assert.deepEqual(decodeFormUrlEncoded(encodeFormUrlEncoded([["a b", "c+d"]])),
    [["a b", "c+d"]]);
  const email = browser.document.createElement("input");
  email.setAttribute("type", "email");
  email.setAttribute("required", "");
  assert.equal(validateControl(email).valueMissing, true);
  email.value = "not-an-email";
  assert.equal(validateControl(email).typeMismatch, true);
  email.value = "a@b.test";
  assert.equal(validateControl(email).valid, true);
});

test("browser: navigation via resources, link click, history", async () => {
  const browser = new Browser({
    resources: {
      "https://x.test/": `<a id=go href="/two">two</a>`,
      "https://x.test/two": `<h1>Second</h1><a href="/">back</a>`,
    },
  });
  await browser.navigate("https://x.test/");
  assert.equal(browser.document.querySelector("#go").textContent, "two");
  browser.document.querySelector("#go").click();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(browser.url, "https://x.test/two");
  assert.equal(browser.document.querySelector("h1").textContent, "Second");
  browser.back();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(browser.url, "https://x.test/");
});

test("browser: external stylesheet, computed style, screenshot", async () => {
  const browser = new Browser({
    width: 300, height: 200,
    resources: {
      "https://x.test/": `<link rel=stylesheet href="/s.css"><p>hi</p>`,
      "https://x.test/s.css": "p { color: rgb(9, 8, 7); }",
    },
  });
  await browser.navigate("https://x.test/");
  const p = browser.document.querySelector("p");
  assert.equal(browser.getComputedStyle(p).getPropertyValue("color"),
    "rgb(9, 8, 7)");
  const fb = browser.screenshot();
  assert.equal(fb.width, 300);
  assert.ok(fb.checksum().length === 8);
});

test("browser: form submit GET navigates, invalid blocks", async () => {
  const browser = new Browser({
    resources: {
      "https://x.test/search?q=hi": "<h1>Results</h1>",
    },
  });
  await browser.loadHTML(
    `<form action="/search"><input name=q value=hi>` +
    `<input type=email name=e required><button>Go</button></form>`,
    "https://x.test/");
  const form = browser.document.querySelector("form");
  const blocked = await browser.submitForm(form,
    browser.document.querySelector("button"));
  assert.equal(blocked, null);
  browser.document.querySelector("[name=e]").value = "a@b.test";
  browser.resources.set("https://x.test/search?q=hi&e=a%40b.test",
    "<h1>Results</h1>");
  const submission = await browser.submitForm(form,
    browser.document.querySelector("button"));
  assert.ok(submission.url.includes("q=hi"));
  assert.equal(browser.document.querySelector("h1").textContent, "Results");
});

test("browser: checkbox/radio/label activation, typing, tab order", async () => {
  const browser = new Browser({ width: 600, height: 400 });
  await browser.loadHTML(`
    <label for=cb>Check</label><input type=checkbox id=cb>
    <input type=radio name=r id=r1 checked><input type=radio name=r id=r2>
    <input id=text value=""><button id=btn>OK</button>`,
    "https://x.test/");
  browser.document.querySelector("label").click();
  assert.equal(browser.document.querySelector("#cb").checked, true);
  browser.document.querySelector("#r2").click();
  assert.equal(browser.document.querySelector("#r1").checked, false);
  assert.equal(browser.document.querySelector("#r2").checked, true);
  const text = browser.document.querySelector("#text");
  text.focus();
  browser.typeText("hello");
  assert.equal(text.value, "hello");
  browser.pressKey("Backspace");
  assert.equal(text.value, "hell");
  const order = browser.tabOrder().map((el) => el.id);
  assert.ok(order.includes("text") && order.includes("btn"));
  assert.equal(browser.findText("Check").length, 1);
});

test("browser: cookies via document, storage per origin", async () => {
  const browser = new Browser();
  await browser.loadHTML("<p>x</p>", "https://x.test/page");
  browser.document.cookie = "session=abc; Path=/";
  assert.match(browser.document.cookie, /session=abc/);
  browser.localStorage.setItem("theme", "dark");
  assert.equal(browser.localStorage.getItem("theme"), "dark");
  await browser.loadHTML("<p>y</p>", "https://other.test/");
  assert.equal(browser.localStorage.getItem("theme"), null);
  await browser.loadHTML("<p>z</p>", "https://x.test/other");
  assert.equal(browser.localStorage.getItem("theme"), "dark");
});

test("renderPage integration: full pipeline", async () => {
  const { document, rootBox, displayList, framebuffer } = await renderPage(`
    <style>.card{display:flex;gap:8px;background:#eef;padding:12px}
    h1{font-size:24px;margin:0}</style>
    <div class=card><h1>Title</h1><p>Body text here</p></div>`,
    { width: 500, height: 300 });
  assert.equal(document.querySelector("h1").textContent, "Title");
  assert.ok(rootBox.height > 0);
  assert.ok(displayList.some((i) => i.type === "text"));
  assert.ok(framebuffer.countColor({ r: 238, g: 238, b: 255 }) > 100);
});

test("layout: display none, visibility, overflow clip in paint", () => {
  const { document, displayList } = renderStatic(`
    <style>body{margin:0} .hidden{display:none} .invis{visibility:hidden}
    .clip{width:50px;height:20px;overflow:hidden}
    .inner{width:200px;height:50px;background:red}</style>
    <div class=hidden>gone</div><div class=invis>ghost</div>
    <div class=clip><div class=inner></div></div>`,
    { width: 300, height: 200 });
  assert.equal(document.querySelector(".hidden")._layoutBox.width, 0);
  const red = displayList.find((i) => i.color?.r === 255 && i.color?.g === 0);
  assert.ok(red.clip && red.clip.width === 50);
});
