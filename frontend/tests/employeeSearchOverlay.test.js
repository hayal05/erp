import test from 'node:test';
import assert from 'node:assert/strict';
import {employeeSearchPosition} from '../src/components/employeeSearchPosition.js';

const viewport={left:0,top:0,width:1200,height:800};
const anchor={left:160,top:150,bottom:185,width:420};

test('employee overlay is aligned with the search field and opens below it when there is space',()=>{
  assert.deepEqual(employeeSearchPosition(anchor,viewport),{left:160,width:420,top:190,maxHeight:360,above:false});
});

test('employee overlay flips above a low search field to leave more room for matches',()=>{
  assert.deepEqual(employeeSearchPosition({...anchor,top:650,bottom:685},viewport),{left:160,width:420,top:645,maxHeight:360,above:true});
});

test('employee overlay expands a narrow field and stays inside the viewport edge',()=>{
  const result=employeeSearchPosition({left:1110,top:100,bottom:135,width:80},viewport);
  assert.equal(result.width,300);assert.equal(result.left,894);
  assert.equal(result.left+result.width,viewport.width-6);
});

test('employee overlay fits narrow and offset mobile visual viewports',()=>{
  const mobile={left:20,top:100,width:250,height:400};
  const result=employeeSearchPosition({left:30,top:160,bottom:200,width:230},mobile);
  assert.deepEqual(result,{left:26,width:238,top:205,maxHeight:289,above:false});
});

test('employee overlay remains scrollable in a very short keyboard-reduced viewport',()=>{
  const short={left:0,top:0,width:360,height:120};
  const result=employeeSearchPosition({left:20,top:45,bottom:80,width:320},short);
  assert.deepEqual(result,{left:20,width:320,top:6,maxHeight:108,above:false});
});
