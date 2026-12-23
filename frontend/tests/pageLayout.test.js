import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { nextSectionValue } from '../src/components/pageLayout.js';

test('section navigation wraps within the available sections and supports Home and End', () => {
  const visible = ['employees','roles','approvals'];
  assert.equal(nextSectionValue(visible,'employees','ArrowLeft'),'approvals');
  assert.equal(nextSectionValue(visible,'approvals','ArrowRight'),'employees');
  assert.equal(nextSectionValue(visible,'employees','ArrowRight'),'roles');
  assert.equal(nextSectionValue(visible,'roles','ArrowLeft'),'employees');
  assert.equal(nextSectionValue(visible,'roles','Home'),'employees');
  assert.equal(nextSectionValue(visible,'roles','End'),'approvals');
});

test('section navigation never selects an unavailable section and ignores other keys', () => {
  assert.equal(nextSectionValue(['employees'],'employees','ArrowRight'),'employees');
  assert.equal(nextSectionValue(['employees'],'restricted','ArrowLeft'),'employees');
  assert.equal(nextSectionValue([],undefined,'Home'),null);
  for (const key of ['Tab','Enter',' ','ArrowDown','Escape']) assert.equal(nextSectionValue(['a','b'],'a',key),null);
});

test('shared page layout wraps within content, preserves touch targets and uses theme tokens', () => {
  const stylesheet = postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  const declarations = selector => {
    let rule;
    stylesheet.walkRules(r=>{if(r.selector===selector && r.parent.name==='media' && r.parent.params==='screen')rule=r;});
    assert.ok(rule,selector);
    return Object.fromEntries(rule.nodes.filter(d=>d.type==='decl').map(d=>[d.prop,d.value]));
  };
  for (const selector of ['.page-heading','.page-toolbar']) {
    const d=declarations(selector);
    assert.equal(d.display,'flex');
    assert.equal(d['flex-wrap'],'wrap');
    assert.equal(d['min-width'],'0');
    assert.equal(d.gap,'var(--space-sm)');
  }
  assert.equal(declarations('.page-toolbar > .btn')['min-height'],'var(--tap)');
  assert.equal(declarations('.section-tabs > button')['min-height'],'var(--control-sm)');
  assert.equal(declarations('.section-tabs')['overflow-x'],'auto');
  const selected=declarations('.section-tabs > button:is([aria-selected="true"], [aria-pressed="true"])');
  assert.equal(selected.background,'var(--accent)');
  assert.equal(selected.color,'var(--on-accent)');
});
