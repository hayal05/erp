import {test} from 'node:test';
import assert from 'node:assert/strict';
import {get,post,del,onMutation} from '../src/api/client.js';

test('audit refresh is notified for successful writes only, including 204; unsubscribe stops notification',async()=>{
 const original=globalThis.fetch;
 let status=200,calls=0;
 globalThis.fetch=async()=>new Response(status===204?null:JSON.stringify(status===202?{code:'approval_pending'}:{}),{status,headers:{'Content-Type':'application/json'}});
 const unsubscribe=onMutation(()=>calls++);
 try{
  await get('/training/calls');assert.equal(calls,0);
  await post('/training/calls',{});assert.equal(calls,1);
  status=204;await del('/appraisals/templates/1');assert.equal(calls,2);
  status=202;await assert.rejects(post('/employees/1/progress',{}),e=>e.status===202);assert.equal(calls,2);
  status=400;await assert.rejects(post('/leave-admin/types',{}),e=>e.status===400);assert.equal(calls,2);
  status=200;await post('/auth/logout',{});assert.equal(calls,2);
  unsubscribe();await post('/training/calls',{});assert.equal(calls,2);
 }finally{unsubscribe();globalThis.fetch=original;}
});
