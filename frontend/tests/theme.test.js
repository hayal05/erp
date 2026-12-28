import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postcss from 'postcss'; // Included by Vite; parse the actual screen-only stylesheet.
import { normalizeTheme, otherTheme, readTheme, saveTheme, applyTheme } from '../src/components/theme.js';
import { pageInfo, pageNumbers } from '../src/components/pagination.js';
import { toastsReducer, MAX_TOASTS } from '../src/components/toasts.js';

test('theme: dark is the default; only "light" selects light; toggle flips', () => {
  for (const v of [undefined, null, '', 'dark', 'blue', 5]) assert.equal(normalizeTheme(v), 'dark');
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(otherTheme('dark'), 'light');
  assert.equal(otherTheme('light'), 'dark');
});

test('theme storage: round trip, and blocked storage never throws', () => {
  const mem = new Map();
  const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(readTheme(store), 'dark');
  saveTheme('light', store);
  assert.equal(readTheme(store), 'light');
  const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(readTheme(blocked), 'dark');
  assert.doesNotThrow(() => saveTheme('light', blocked));
  assert.equal(readTheme(undefined), 'dark');
});

test('applyTheme sets data-theme on the root element', () => {
  const root = { dataset: {} };
  applyTheme('light', root); assert.equal(root.dataset.theme, 'light');
  applyTheme('nonsense', root); assert.equal(root.dataset.theme, 'dark');
  assert.doesNotThrow(() => applyTheme('light', null));
});

test('pageInfo: ranges, clamping and empty lists', () => {
  assert.deepEqual(pageInfo({ page: 1, pageSize: 20, total: 45 }), { page: 1, pages: 3, from: 1, to: 20, total: 45, hasPrev: false, hasNext: true });
  assert.deepEqual(pageInfo({ page: 3, pageSize: 20, total: 45 }), { page: 3, pages: 3, from: 41, to: 45, total: 45, hasPrev: true, hasNext: false });
  assert.deepEqual(pageInfo({ page: 9, pageSize: 20, total: 45 }).page, 3);      // beyond the end -> last page
  assert.deepEqual(pageInfo({ page: -2, pageSize: 20, total: 45 }).page, 1);
  assert.deepEqual(pageInfo({ page: 1, pageSize: 20, total: 0 }), { page: 1, pages: 1, from: 0, to: 0, total: 0, hasPrev: false, hasNext: false });
  assert.equal(pageInfo({ page: 'x', pageSize: 0, total: 'y' }).pages, 1);       // junk in, safe values out
  assert.equal(pageInfo({ page: 1, pageSize: 20, total: 40 }).pages, 2);          // exact multiple: no empty last page
});

test('toasts: add keeps newest, caps the stack, remove by id', () => {
  let list = [];
  for (let i = 1; i <= MAX_TOASTS + 2; i++) list = toastsReducer(list, { type: 'add', toast: { id: i } });
  assert.deepEqual(list.map((t) => t.id), [3, 4, 5, 6]);
  list = toastsReducer(list, { type: 'remove', id: 4 });
  assert.deepEqual(list.map((t) => t.id), [3, 5, 6]);
  assert.equal(toastsReducer(list, { type: 'unknown' }), list);
});

// ---- WCAG contrast of the colour tokens, in both themes ----
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const screenCss = readFileSync(new URL('../src/screen-theme.css', import.meta.url), 'utf8');
const block = (selector, source = css) => {
  const m = source.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `block ${selector} not found`);
  return Object.fromEntries([...m[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((x) => [x[1], x[2]]));
};
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const themes = {
  dark: block(':root, :root[data-theme="dark"]'),
  light: block(':root[data-theme="light"]'),
  dayScreen: { ...block(':root[data-theme="light"]'), ...block(':root[data-theme="light"]', screenCss) },
  nightScreen: { ...block(':root, :root[data-theme="dark"]'), ...block(':root:not([data-theme]), :root[data-theme="dark"]', screenCss) },
};
// [foreground, background, minimum ratio]: 4.5 for text, 3 for control borders (WCAG 1.4.11)
const PAIRS = [
  ['text', 'bg', 4.5], ['text', 'surface', 4.5], ['text', 'surface-2', 4.5],
  ['muted', 'bg', 4.5], ['muted', 'surface', 4.5], ['muted', 'surface-2', 4.5],
  ['accent', 'bg', 4.5], ['accent', 'surface', 4.5],
  ['on-accent', 'accent', 4.5],
  ['danger', 'bg', 4.5], ['danger', 'surface', 4.5], ['warn', 'surface', 4.5], ['ok', 'surface', 4.5],
  ['text', 'input-bg', 4.5], ['input-border', 'input-bg', 3], ['input-border', 'surface', 3],
];
for (const [name, tokens] of Object.entries(themes)) {
  test(`contrast (${name} theme): text, status colours and control borders meet WCAG AA`, () => {
    const bad = [];
    for (const [fg, bg, min] of PAIRS) {
      assert.ok(tokens[fg] && tokens[bg], `missing token ${fg}/${bg} in ${name}`);
      const r = ratio(tokens[fg], tokens[bg]);
      if (r < min) bad.push(`${fg} on ${bg}: ${r.toFixed(2)} < ${min}`);
    }
    assert.deepEqual(bad, []);
  });
}

for(const [name,tokens] of Object.entries({day:themes.dayScreen,night:themes.nightScreen})){
test(`${name} mode: navigation, table surfaces, focus and status fills meet contrast targets`, () => {
  const pairs = [
    ['ui-nav-text', 'ui-nav-bg', 4.5], ['ui-nav-active-text', 'ui-nav-hover', 4.5],
    ['ui-nav-active-text', 'ui-nav-active', 4.5], ['ui-nav-indicator', 'ui-nav-bg', 3],
    ['ui-nav-indicator', 'ui-nav-active', 3], ['ui-nav-indicator', 'ui-nav-hover', 3],
    ['on-accent', 'ui-accent-hover', 4.5], ['ok', 'ui-ok-bg', 4.5],
    ['warn', 'ui-warn-bg', 4.5], ['danger', 'ui-danger-bg', 4.5],
    ['ui-accent-hover', 'ui-info-bg', 4.5], ['muted', 'ui-neutral-bg', 4.5],
    ['accent', 'surface-2', 4.5], ['accent', 'ui-info-bg', 3],
    ...['ui-table-head', 'ui-table-stripe', 'ui-row-hover'].flatMap(bg =>
      ['text', 'muted', 'ui-accent-hover'].map(fg => [fg, bg, 4.5])),
    ['input-border', 'ui-table-stripe', 3], ['text', 'ui-info-bg', 4.5],
  ];
  for (const [fg, bg, min] of pairs) {
    assert.ok(tokens[fg] && tokens[bg], `missing token ${fg}/${bg}`);
    const r = ratio(tokens[fg], tokens[bg]);
    assert.ok(r >= min, `${fg} on ${bg}: ${r.toFixed(2)} < ${min}`);
  }
});
}

test('screen theme: shared component design except the approved light dashboard, with no print changes',()=>{
  const stylesheet=postcss.parse(screenCss);
  const shared=':root:is([data-theme="light"], [data-theme="dark"], :not([data-theme]))';
  const palettes=new Map();
  // The explicit exception is confined to the dashboard approved by the user.
  // All other component geometry must still be shared across both modes.
  const dayDashboard=new Map(Object.entries({
    '.hr-shell > .content:has(> .dashboard)':{background:'#e9eef5'},
    '.dashboard .card':{background:'#ffffff','border-color':'#cbd5e1','border-radius':'var(--radius-sm)','box-shadow':'0 2px 6px rgba(23, 43, 77, .08)'},
    '.dashboard .dashboard-workforce :is(a.dashboard-stat, a.dashboard-mini):hover':{'border-color':'var(--accent)'},
    '.dashboard .dashboard-stat > .dashboard-number':{'font-size':'clamp(2rem, 2.4vw, 2.25rem)','line-height':'1.15'},
    '.dashboard :is(.dashboard-mini, .dashboard-retirement-counts) .dashboard-number':{'font-size':'clamp(1.5rem, 2vw, 1.75rem)','line-height':'1.15'},
    '.dashboard .dashboard-mini:has(.day-metric-warn) .dashboard-number':{color:'var(--warn)'},
    '.dashboard .dashboard-mini:has(.day-metric-danger) .dashboard-number':{color:'var(--danger)'},
    '.dashboard .dashboard-mini:has(.day-metric-info) .dashboard-number':{color:'var(--ui-accent-hover)'},
  }).map(([selector,decls])=>[':root[data-theme="light"] '+selector,decls]));
  const seenDayDashboard=new Set();
  let sharedRules=0;
  stylesheet.walkRules(rule=>{
    assert.equal(rule.parent.type,'atrule');
    assert.equal(rule.parent.name,'media');
    assert.match(rule.parent.params,/^screen(?:$| and )/);
    if(dayDashboard.has(rule.selector)){
      assert.equal(rule.parent.params,'screen');
      assert.ok(!seenDayDashboard.has(rule.selector),'duplicate light dashboard rule');
      seenDayDashboard.add(rule.selector);
      assert.deepEqual(Object.fromEntries(rule.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value])),dayDashboard.get(rule.selector));
    }else if(rule.selector===shared||rule.selectors.every(selector=>selector.startsWith(shared+' '))){
      sharedRules++;
    }else{
      assert.ok(rule.selector===':root[data-theme="light"]'||rule.selector===':root:not([data-theme]), :root[data-theme="dark"]',rule.selector);
      assert.equal(rule.parent.params,'screen');
      const tokens=new Set();
      rule.walkDecls(d=>{
        assert.ok(d.prop.startsWith('--')||d.prop==='color-scheme',`theme-specific component geometry: ${d.prop}`);
        if(d.prop.startsWith('--ui-'))tokens.add(d.prop);
        if(d.prop==='color-scheme')assert.equal(d.value,'light');
      });
      palettes.set(rule.selector,tokens);
    }
  });
  assert.equal(seenDayDashboard.size,dayDashboard.size,'all approved light dashboard rules must be present');
  assert.ok(sharedRules>=30,'shared component rules must be present');
  assert.equal(palettes.size,2,'both palettes must be defined');
  const [light,night]=palettes.values();
  assert.deepEqual([...light].sort(),[...night].sort(),'both modes must define the same companion tokens');
  // All shared palette token references must be supplied by both modes.
  const references=[...screenCss.matchAll(/var\((--ui-[\w-]+)\)/g)].map(m=>m[1]);
  for(const token of references)assert.ok(light.has(token)&&night.has(token),token);
  stylesheet.walkAtRules(at=>assert.equal(at.name,'media','no unscoped imports or other at-rules'));
  const main=readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8');
  assert.match(main,/import '\.\/styles\.css';\s*import '\.\/screen-theme\.css';/);
  assert.match(screenCss,/@media screen and \(min-width: 769px\) and \(hover: hover\) and \(pointer: fine\)/);
  const findRule=(suffix,media='screen')=>{
    let found;
    stylesheet.walkRules(rule=>{if(rule.selectors.includes(shared+' '+suffix)&&rule.parent.params===media)found=rule;});
    assert.ok(found,`missing common rule ${suffix}`);
    return Object.fromEntries(found.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value]));
  };
  for(const suffix of ['.btn','.icon-btn','.user-chip','.sidebar .nav-item']){
    assert.equal(findRule(suffix)['border-radius'],'var(--radius-sm)',suffix);
  }
  assert.equal(findRule('.dashboard-mini .day-metric-icon','screen and (max-width: 480px)').display,'none');
  assert.equal(findRule('.day-metric-icon').display,'inline-flex');
  assert.equal(findRule('.table thead th')['font-weight'],'600');
  assert.equal(findRule('.modal-head')['border-bottom'],'1px solid var(--border)');
  assert.equal(findRule('.portal-tabs .tab','screen and (min-width: 769px) and (hover: hover) and (pointer: fine)')['border-radius'],'var(--radius-sm)');
});

test('numbered directory pagination keeps page windows bounded and includes the current page',()=>{
  assert.deepEqual(pageNumbers(pageInfo({page:1,total:1000,pageSize:20})),[1,2,3,null,50]);
  assert.deepEqual(pageNumbers(pageInfo({page:25,total:1000,pageSize:20})),[1,null,24,25,26,null,50]);
  assert.deepEqual(pageNumbers(pageInfo({page:50,total:1000,pageSize:20})),[1,null,48,49,50]);
  assert.deepEqual(pageNumbers(pageInfo({page:2,total:80,pageSize:20})),[1,2,3,4]);
  assert.deepEqual(pageNumbers(pageInfo({page:4,total:1000,pageSize:20})),[1,2,3,4,5,null,50]);
  for(let page=1;page<=50;page++){
    const nums=pageNumbers(pageInfo({page,total:1000,pageSize:20})).filter(n=>n!==null);
    assert.ok(nums.includes(page)&&nums[0]===1&&nums.at(-1)===50);
    assert.deepEqual(nums,[...new Set(nums)].sort((a,b)=>a-b));
    assert.ok(nums.length<=7);
  }
});

test('design primitives: common typography, spacing and control sizes are independent of the theme', () => {
  const base = postcss.parse(css);
  const geometry = base.nodes.filter(n => n.type === 'rule' && n.selector === ':root')
    .flatMap(n => n.nodes.filter(d => d.type === 'decl'));
  const tokens = Object.fromEntries(geometry.map(d => [d.prop, d.value]));
  assert.deepEqual(['--space-xs','--space-sm','--space-md','--space-lg'].map(t => tokens[t]),
    ['4px','8px','12px','16px']);
  assert.equal(tokens['--radius-sm'], '8px');
  assert.equal(tokens['--radius'], '12px');
  assert.equal(tokens['--tap'], '36px');
  assert.equal(tokens['--control-sm'], '32px');
  assert.equal(tokens['--type-control'], '.9rem');
  const touch = base.nodes.find(n => n.type === 'atrule' && n.name === 'media' && n.params === '(max-width: 700px), (pointer: coarse)');
  assert.ok(touch);
  const touchTokens = Object.fromEntries(touch.nodes[0].nodes.filter(d => d.type === 'decl').map(d => [d.prop,d.value]));
  assert.equal(touchTokens['--tap'], '44px');
  assert.equal(touchTokens['--control-sm'], '44px');
  const common = postcss.parse(screenCss).nodes.find(n => n.type === 'atrule' && n.params === 'screen')
    .nodes.find(n => n.type === 'rule' && n.selector === ':root:is([data-theme="light"], [data-theme="dark"], :not([data-theme]))');
  assert.ok(common);
  const commonTokens = Object.fromEntries(common.nodes.filter(d => d.type === 'decl').map(d => [d.prop,d.value]));
  assert.equal(commonTokens['--button-type'], 'var(--type-control)');
  assert.equal(commonTokens['--control-inline'], 'var(--space-md)');
  assert.equal(commonTokens['--control-line-height'], '1.4');
  const rule = selector => base.nodes.find(n => n.type === 'rule' && n.selector === selector);
  const value = (selector, prop) => rule(selector).nodes.find(n => n.type === 'decl' && n.prop === prop).value;
  assert.equal(value('.btn', 'font-size'), 'var(--button-type, inherit)');
  assert.equal(value('.btn.sm', 'font-size'), 'var(--type-control)');
  assert.equal(value('.field', 'font-size'), 'var(--type-control)');
  assert.equal(value('.btn', 'line-height'), 'var(--control-line-height, inherit)');
  assert.equal(value('.field input, .field select, .field textarea, .password-row input','line-height'), 'var(--control-line-height, inherit)');
  assert.equal(value('.table', 'font-size'), 'var(--type-table)');
  assert.equal(value('.badge', 'font-size'), 'var(--type-status)');
});
