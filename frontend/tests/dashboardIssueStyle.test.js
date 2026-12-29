import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import postcss from 'postcss';

const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
function rulesFor(selector){
 const rules=[];
 css.walkRules(rule=>{if(rule.selectors.includes(selector))rules.push(rule);});
 return rules;
}
function declarations(selector){
 const rules=rulesFor(selector);
 assert.ok(rules.length,`missing shared design rule for ${selector}`);
 for(const rule of rules)assert.equal(rule.parent.type,'root','issue design must not vary by theme or breakpoint');
 return Object.fromEntries(rules.flatMap(rule=>rule.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value])));
}
test('essential issues use one stacked surface with shared priority palette tokens',()=>{
 assert.equal(declarations('.dashboard-issue-summary')['grid-template-columns'],'minmax(0,1fr)');
 for(const [group,ink,fill,countFill,countInk] of [
  ['urgent','var(--danger)','var(--ui-danger-bg, var(--surface-2))','#991b1b','#ffffff'],
  ['pending','var(--warn)','var(--ui-warn-bg, var(--surface-2))','#eab308','#1f2937'],
  ['upcoming','var(--ui-accent-hover, var(--accent))','var(--ui-info-bg, var(--surface-2))','#1d4ed8','#ffffff'],
 ]){
  const style=declarations('.dashboard-issue-'+group);
  assert.equal(style['--issue-ink'],ink);
  assert.equal(style['--issue-fill'],fill);
  assert.equal(style['--issue-count-fill'],countFill);
  assert.equal(style['--issue-count-ink'],countInk);
 }
 assert.equal(declarations('.dashboard-issue-group h3')['background'],'var(--issue-fill)');
 assert.equal(declarations('.dashboard-issue-count-positive').background,'var(--issue-count-fill)');
 assert.equal(declarations('.dashboard-issue-count-positive').color,'var(--issue-count-ink)');
 assert.equal(declarations('.dashboard-issue-count-neutral').background,'var(--ui-neutral-bg, var(--surface-2))');
 assert.equal(declarations('.dashboard-issue-count-neutral').color,'var(--muted)');
});
test('issue rows preserve readable plain text and full-row keyboard and pointer targets',()=>{
 const link=declarations('.dashboard-issue-link');
 assert.equal(link.color,'var(--text)');
 assert.equal(link['text-decoration'],'none');
 assert.equal(declarations('.dashboard-issue-row')['min-height'],'var(--control-sm)');
 assert.equal(declarations('.dashboard-issue-link::after').inset,'0');
 assert.equal(declarations('.dashboard-issue-link:focus-visible::after').outline,'2px solid var(--accent)');
});


test('related issue disclosures reuse the existing rows and counter layout without adding markers',()=>{
 assert.equal(declarations('.dashboard-issue-cluster-header')['list-style'],'none');
 assert.equal(declarations('.dashboard-issue-cluster-header::-webkit-details-marker').display,'none');
 assert.equal(declarations('.dashboard-issue-cluster-count')['grid-template-columns'],'auto 14px');
 assert.equal(declarations('.dashboard-issue-cluster[open] .dashboard-issue-cluster-header .dashboard-issue-chevron').transform,'rotate(90deg)');
 assert.equal(declarations('.dashboard-issue-cluster-header:focus-visible')['outline-offset'],'-2px');
});

// Check contrast for the solid plates independently of the active theme.
function luminance(hex){
 const rgb=hex.slice(1).match(/../g).map(channel=>parseInt(channel,16)/255)
  .map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4);
 return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
}
test('all three priority plates meet 4.5:1 text contrast',()=>{
 for(const group of ['urgent','pending','upcoming']){
  const style=declarations('.dashboard-issue-'+group);
  const fill=luminance(style['--issue-count-fill']),ink=luminance(style['--issue-count-ink']);
  assert.ok((Math.max(fill,ink)+0.05)/(Math.min(fill,ink)+0.05)>=4.5,group);
 }
});
