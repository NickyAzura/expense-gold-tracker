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
const oklab = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
};

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS ${name}`); } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

for (const [name, c] of [['light', light], ['dark', dark]]) {
  t(`${name} mode text is easy to read`, () => {
    const pairs = ['text', 'muted', 'accent', 'danger', 'ok', 'warn'].flatMap(ink => ['bg', 'surface', 'surface-2', 'accent-soft'].map(paper => [ink, paper]));
    for (const [ink, paper] of [...pairs, ['btn-ink', 'btn'], ['toast-ink', 'toast']]) {
      const value = contrast(c[ink], c[paper]);
      assert.ok(value >= 4.5, `${ink} on ${paper}: ${value.toFixed(2)}`);
    }
  });
}
for (const [name, c] of [['light', light], ['dark', dark]]) {
  t(`${name} mode chart colours show up on cards and are easy to tell apart`, () => {
    const block = html.slice(html.indexOf('const DEFAULT_CATEGORIES = ['), html.indexOf('const EXTRA_COLORS'));
    const used = [...block.matchAll(/color: '#([0-9a-f]{6})'/g)].map(m => m[1]);
    assert.strictEqual(used.length, 13);
    for (const k of Object.keys(c).filter(k => k.startsWith('chart-'))) {
      for (const paper of ['surface', 'surface-2']) assert.ok(contrast(c[k], c[paper]) >= 3, `${k} on ${paper}: ${contrast(c[k], c[paper]).toFixed(2)}`);
    }
    used.forEach((a, i) => used.slice(0, i).forEach(b => {
      const [x, y] = [oklab(c[`chart-${a}`]), oklab(c[`chart-${b}`])], gap = Math.hypot(...x.map((v, n) => v - y[n]));
      assert.ok(gap >= 0.14, `${a} and ${b}: ${gap.toFixed(3)}`);
    }));
  });
}
t('colours are only set in the theme block', () => {
  const literal = /#[0-9a-f]{3,8}\b|rgba?\(/gi, rest = css.slice(css.indexOf(':root[data-large]'));
  assert.deepStrictEqual(rest.match(literal), null);
  assert.ok(!/style="[^"]*#[0-9a-f]{3}/i.test(html));
  const vars = new Set([...css.matchAll(/(--[a-z0-9-]+):/g)].map(m => m[1]));
  assert.deepStrictEqual([...new Set([...html.matchAll(/var\((--[a-z0-9-]+)[,)]/g)].map(m => m[1]))].filter(v => !vars.has(v) && v !== '--c'), []);
  const stored = [...html.slice(html.indexOf('const ACCOUNT_TYPES'), html.indexOf('const chartColor')).matchAll(/'#([0-9a-f]{6})'/g)].map(m => m[1]);
  assert.deepStrictEqual(stored.filter(k => !light[`chart-${k}`] || !dark[`chart-${k}`]), []);
});
t('the launch screen and privacy page match the theme', () => {
  const m = JSON.parse(read('manifest.json')), privacy = read('privacy.html');
  assert.deepStrictEqual([m.background_color, m.theme_color], [dark.bg, dark.bg]);
  assert.ok(html.includes(`name="theme-color" content="${dark.bg}"`));
  for (const c of [light, dark]) assert.ok(privacy.includes(`--bg: ${c.bg}; --surface: ${c.surface}; --text: ${c.text}; --border: ${c.border}; --link: ${c.accent};`));
});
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
