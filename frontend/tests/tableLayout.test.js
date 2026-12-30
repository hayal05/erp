import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { actionPresentation, tableCellClass, nextMenuIndex } from '../src/components/tableLayout.js';
import { pageInfo, pageNumbers } from '../src/components/pagination.js';

test('numeric and action alignment preserve additional classes', () => {
  assert.equal(tableCellClass({align:'num',className:'nowrap'}),'nowrap num');
  assert.equal(tableCellClass({align:'action',className:'employee-row-actions'}),'employee-row-actions table-action-cell');
  assert.equal(tableCellClass({className:'attachment-type'}),'attachment-type');
  assert.equal(tableCellClass({}),undefined);
});

test('action presentation preserves permission-filtered actions, and a visible primary', () => {
  const view={label:'View'},edit={label:'Edit'},remove={label:'Delete',danger:true};
  assert.deepEqual(actionPresentation([edit,false]),{primary:edit,menu:[]});
  assert.deepEqual(actionPresentation([edit,remove]),{primary:null,menu:[edit,remove]});
  assert.deepEqual(actionPresentation([false,remove],view),{primary:view,menu:[remove]});
  assert.deepEqual(actionPresentation([false]),{primary:null,menu:[]});
});

test('action menu keyboard navigation wraps among enabled items only', () => {
  assert.equal(nextMenuIndex(3,0,'ArrowUp'),2);
  assert.equal(nextMenuIndex(3,2,'ArrowDown'),0);
  assert.equal(nextMenuIndex(3,1,'Home'),0);
  assert.equal(nextMenuIndex(3,1,'End'),2);
  assert.equal(nextMenuIndex(3,-1,'ArrowDown'),0);
  assert.equal(nextMenuIndex(3,-1,'ArrowUp'),2);
  assert.equal(nextMenuIndex(0,0,'ArrowDown'),-1);
  assert.equal(nextMenuIndex(3,0,'Tab'),-1);
});

test('numbered page windows remain bounded for large employee lists and clamped totals', () => {
  const info=pageInfo({page:50,pageSize:20,total:1000});
  assert.deepEqual(pageNumbers(info),[1,null,48,49,50]);
  const middle=pageInfo({page:400,pageSize:20,total:25000});
  assert.ok(pageNumbers(middle).length<=7);
  assert.ok(pageNumbers(middle).includes(400));
  assert.equal(pageInfo({page:50,total:4,pageSize:20}).page,1);
});

test('compact tables, embedded tables, action menus and numbered pagers share screen-only tokens', () => {
  const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  function rule(selector){
    let result;css.walkRules(r=>{if(r.selector===selector&&r.parent.name==='media'&&r.parent.params==='screen')result=r;});
    assert.ok(result,selector);
    return Object.fromEntries(result.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value]));
  }
  assert.equal(rule('.table[data-density="compact"]')['--cell-y'],'var(--table-compact-y)');
  assert.equal(rule('.table[data-density="compact"]')['--cell-x'],'var(--table-compact-x)');
  assert.equal(rule('.table[data-density="embedded"]')['--cell-y'],'var(--table-embedded-y)');
  assert.equal(rule('.table .table-action-cell')['text-align'],'right');
  assert.equal(rule('.row-actions-trigger')['min-height'],'var(--control-sm)');
  assert.equal(rule('.pager-controls')['flex-wrap'],'wrap');
});


test('desktop pagination uses half-height controls without shrinking touch or standard buttons', () => {
  const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  const media='screen and (min-width: 701px) and (hover: hover) and (pointer: fine)';
  function rule(selector,query){
    let result;css.walkRules(r=>{if(r.selector===selector&&(query?r.parent.name==='media'&&r.parent.params===query:r.parent.type==='root'))result=r;});
    assert.ok(result,selector);
    return Object.fromEntries(result.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value]));
  }
  const compact=rule('.pager .pager-controls > .btn.sm',media);
  const normal=rule('.btn.sm');
  assert.equal(normal['min-height'],'var(--control-sm)');
  assert.equal(rule(':root','(max-width: 700px), (pointer: coarse)')['--control-sm'],'44px');
  assert.equal(compact['min-height'],'16px');
  assert.equal(compact['min-width'],'16px');
  assert.equal(compact.padding,'0 4px');
  assert.equal(compact['font-size'],'.6875rem');
  assert.equal(rule('.pager .pager-controls',media).gap,'8px');
  assert.equal(rule('.pager .pager-controls > .btn.pager-page',media)['padding-inline'],'2px');
});

test('screen tables scroll within their wrapper and size columns to unwrapped content', () => {
  const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  const rule=(selector,media='screen')=>{
    let result;css.walkRules(r=>{if(r.selector===selector&&(media?r.parent.name==='media'&&r.parent.params===media:r.parent.type==='root'))result=r;});
    assert.ok(result,selector);
    return Object.fromEntries(result.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value]));
  };
  const wrapper=rule('.table-wrap');
  assert.equal(wrapper.width,'100%');
  assert.equal(wrapper['min-width'],'0');
  assert.equal(wrapper['max-width'],'100%');
  assert.equal(wrapper['overflow-x'],'auto');
  assert.equal(wrapper['overscroll-behavior-inline'],'contain');
  assert.equal(rule('.table',null).width,'100%');
  assert.equal(rule('.table-wrap > .table:not(.allowance-edit-table)')['table-layout'],'auto');
  const cells=rule('.table-wrap > .table :is(th, td):not(.state)');
  assert.equal(cells['white-space'],'nowrap');
  assert.equal(cells['overflow-wrap'],'normal');
  assert.equal(cells['word-break'],'normal');
  assert.equal(rule('.table-wrap > .table :is(th, td) :is(.row, .request-id-cell)')['flex-wrap'],'nowrap');
  assert.equal(rule('.table-wrap > .table .state')['white-space'],'normal');
  // Old page rules with higher specificity must no longer override screen cells.
  for (const selector of [
    '.employees-page > .table-wrap .table td:not(.nowrap):not(.employee-row-actions)',
    '.dashboard-issues .table :is(th,td)',
    '.dashboard-issues .table .nowrap',
    '.per-diem-register > .table-wrap td:not(.nowrap):not(.num):not(.table-action-cell)',
  ]) {
    rule(selector,'print');
    css.walkRules(r=>{if(r.selector===selector)assert.equal(r.parent.params,'print',selector);});
  }
});

test('embedded attachment and compensation tables keep controls usable without wrapping data', () => {
  const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  function rule(selector){
    let result;css.walkRules(r=>{if(r.selector===selector&&r.parent.name==='media'&&r.parent.params==='screen')result=r;});
    assert.ok(result,selector);
    return Object.fromEntries(result.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value]));
  }
  assert.equal(rule('.table-wrap > .table :is(.department-request-text, .attachment-name, .attachment-selected)')['white-space'],'nowrap');
  assert.equal(rule('.table .attachment-name').flex,'0 0 auto');
  assert.equal(rule('.table .attachment-upload > .field')['min-width'],'10rem');
  const editor=rule('.table-wrap > .allowance-edit-table');
  assert.equal(editor['table-layout'],'fixed');
  assert.equal(editor['min-width'],'420px');
  // Allowance reports still have automatic layout, and print stays unchanged.
  css.walkRules(r=>{if(r.selector==='.table-wrap > .table:not(.allowance-edit-table)')assert.equal(r.parent.params,'screen');});
});

test('all screen tables have compact typography and rectangular edges, independently of theme', () => {
  const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  const rule=(selector,media='screen')=>{
    let result;css.walkRules(r=>{if(r.selector===selector&&(media?r.parent.name==='media'&&r.parent.params===media:r.parent.type==='root'))result=r;});
    assert.ok(result,selector);
    return Object.fromEntries(result.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value]));
  };
  const tokens=rule(':root');
  assert.equal(tokens['--type-table'],'.8125rem');
  assert.equal(tokens['--table-standard-y'],'4px');
  assert.equal(tokens['--table-compact-y'],'3px');
  assert.equal(tokens['--table-embedded-y'],'2px');
  assert.equal(rule('.table-wrap, .report-results, .analytics-analysis-table')['border-radius'],'0');
  assert.equal(rule('.table')['--type-status'],'.75rem');
  assert.equal(rule('.table')['line-height'],'1.4');
  assert.equal(rule('.table')['--cell-y'],'var(--table-compact-y)');
  assert.equal(rule('.table[data-density="standard"]')['--cell-y'],'var(--table-standard-y)');
  assert.equal(rule('.allowance-table :is(th,td), .allowance-table .allowance-header')['padding-block'],'var(--table-compact-y)');
  // Headers have the same density as body rows, not an independent large padding.
  css.walkRules(r=>{assert.notEqual(r.selector,'.table[data-density="compact"] thead th');});
  // Screen refinements must not bleed into printed documents or ordinary cards.
  assert.equal(rule(':root',null)['--type-table'],'.92rem');
  assert.equal(rule('.table-wrap',null)['border-radius'],'var(--radius)');
});

test('in-table desktop controls keep usable minimums without reducing touch or non-table controls', () => {
  const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  const desktop='screen and (min-width: 701px) and (hover: hover) and (pointer: fine)';
  const find=(selector,media)=>{
    let result;css.walkRules(r=>{if(r.selector===selector&&(media?r.parent.name==='media'&&r.parent.params===media:r.parent.type==='root'))result=r;});
    assert.ok(result,selector);
    return Object.fromEntries(result.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value]));
  };
  const table=find('.table',desktop);
  assert.equal(table['--tap'],'26px');
  assert.equal(table['--control-sm'],'26px');
  assert.equal(table['--type-control'],'var(--type-table)');
  assert.equal(find('.table .btn',desktop)['padding-block'],'2px');
  const mobile=find(':root','(max-width: 700px), (pointer: coarse)');
  assert.equal(mobile['--tap'],'44px');
  assert.equal(mobile['--control-sm'],'44px');
  // Table sizing overrides are not applied to touch/print or outside tables.
  assert.equal(find(':root',null)['--control-sm'],'32px');
  assert.equal(find('.table','screen')['--tap'],undefined);
  assert.equal(find('.table','screen')['--control-sm'],undefined);
});
