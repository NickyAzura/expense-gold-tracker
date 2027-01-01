// Tests for the colours, text sizes, scripts and app name in index.html and manifest.json.
// Run with:  node tests/look.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('index.html');
const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
const colours = selector => {
  const at = css.indexOf(`  ${selector} {\n    --bg`);
  return Object.fromEntries([...css.slice(at, css.indexOf('}', at)).matchAll(/--([a-z0-9-]+): (#[0-9a-f]{6});/g)].map(m => [m[1], m[2]]));
};
const light = colours(':root'), dark = { ...light, ...colours(':root[data-theme="dark"]') };
const lum = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

for (const [name, c] of [['light', light], ['dark', dark]]) {
  t(`${name} mode text is easy to read`, () => {
    for (const [ink, paper] of [['text', 'bg'], ['text', 'surface'], ['muted', 'bg'], ['muted', 'surface'], ['gold', 'bg'], ['gold', 'surface'], ['danger', 'surface'], ['btn-ink', 'btn'], ['gold-ink', 'coin']]) {
      const value = contrast(c[ink], c[paper]);
      assert.ok(value >= 4.5, `${ink} on ${paper}: ${value.toFixed(2)}`);
    }
  });
}
t('every font size follows the Large text setting', () => {
  const sizes = [...css.matchAll(/font(?:-size)?: ([^;]*)/g)].map(m => m[1]).filter(v => /\dpx/.test(v));
  assert.ok(sizes.length > 60);
  assert.deepStrictEqual(sizes.filter(v => !v.includes('var(--fs)')), []);
});
t('every script in the page parses', () => {
  const scripts = [...html.matchAll(/<script(?: id="app")?>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(scripts.length >= 2);
  scripts.forEach(code => new Function(code));
});
t('the home-screen name is Gold & Spend', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepStrictEqual([m.name, m.short_name], ['Gold & Spend', 'Gold & Spend']);
  assert.ok(html.includes('name="apple-mobile-web-app-title" content="Gold &amp; Spend"'));
});

console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
