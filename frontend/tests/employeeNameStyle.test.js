import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';

test('employee name typography is regular across themes and contexts, without resetting other emphasis',()=>{
  const base=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  const screen=postcss.parse(readFileSync(new URL('../src/screen-theme.css',import.meta.url),'utf8'));
  const regular=[];
  for(const css of [base,screen])css.walkRules(rule=>{
    if(rule.selector==='.employee-name'){
      rule.walkDecls('font-weight',d=>regular.push(d.value));
      assert.equal(rule.parent.type,'root','Employee names must use the same weight in either theme');
    }
  });
  assert.deepEqual(regular,['400']);
  base.walkRules('.salary-name',rule=>{
    const declarations=Object.fromEntries(rule.nodes.filter(n=>n.type==='decl').map(d=>[d.prop,d.value]));
    if(declarations.font)assert.equal(declarations['font-weight'],'400','Clickable employee names keep regular weight after font shorthand');
  });
});
