import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../play/school.html", import.meta.url), "utf8");

test("school-BLK #1885: costs shown before action, GPA explained", () => {
  assert.match(html, /idź na lekcje \(energia −6,5\/lekcję\)/);
  assert.match(html, /ucz się 40 min \(energia −6\)/);
  assert.match(html, /GPA to średnia ocen z quizów/);
  assert.match(html, /Energia poniżej 35 obniża skupienie/);
  assert.match(html, /pex i senis/i);
});

test("school-BLK #1885: lessons once per day survives refresh", () => {
  assert.match(html, /LESSONS_KEY/);
  assert.match(html, /savedLessons\.day === sim\.day/);
  assert.match(html, /localStorage\.setItem\(LESSONS_KEY/);
});

test("school-BLK #1885: no null club, no raw minigame kinds, no tofu stamp glyph", () => {
  assert.match(html, /brak kółka/);
  assert.doesNotMatch(html, /\?\? n\.clubId/);
  assert.match(html, /MINI_LABELS/);
  assert.match(html, /sekwencje/);
  assert.doesNotMatch(html, /印/);
  assert.doesNotMatch(html, /position:sticky;bottom/);
  assert.match(html, /nav class="toc"/);
});
