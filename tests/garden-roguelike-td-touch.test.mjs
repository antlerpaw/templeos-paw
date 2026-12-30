import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(`../play/${p}.html`,import.meta.url),'utf8');
for (const page of ['garden','paw-garden']) {
  test(`${page}: item buttons at least 44x44`,()=>{
    assert.match(read(page),/\.item button\{min-height:44px;min-width:44px;padding:8px 12px\}/);
  });
}
test('roguelike: item buttons at least 44x44',()=>{
  assert.match(read('roguelike'),/\.item button\{min-height:44px;min-width:44px;padding:8px 12px/);
});
test('towerdefense: buttons and targeting at least 44px',()=>{
  const html=read('towerdefense');
  assert.match(html,/cursor:pointer;min-height:44px;min-width:44px\}/);
  assert.match(html,/\.targeting button\{[^}]*min-height:44px;min-width:44px\}/);
  assert.doesNotMatch(html,/min-height:(36|42)px/);
});
