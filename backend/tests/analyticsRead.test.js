import {test} from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV='test';
process.env.DATABASE_URL='postgres://unused/analytics_gate';
const {createAnalyticsGate}=await import('../src/services/analyticsRead.js');
const deferred=()=>{let resolve,reject;const promise=new Promise((ok,no)=>{resolve=ok;reject=no;});return {promise,resolve,reject};};

test('analytics admission bounds work, preserves FIFO and releases failed tasks',async()=>{
  const run=createAnalyticsGate({limit:2,maxQueued:2,waitMs:1000});
  const first=deferred(),second=deferred(),third=deferred(),fourth=deferred();
  const started=[];
  const a=run(()=>{started.push('a');return first.promise;});
  const b=run(()=>{started.push('b');return second.promise;});
  const c=run(()=>{started.push('c');return third.promise;});
  const d=run(()=>{started.push('d');return fourth.promise;});
  await assert.rejects(run(()=>assert.fail('overflow ran')),{status:429,code:'analytics_busy'});
  assert.deepEqual(started,['a','b']);
  const failed=assert.rejects(a,/failed/);
  first.reject(new Error('failed'));await failed;
  assert.deepEqual(started,['a','b','c']);
  second.resolve(2);assert.equal(await b,2);
  assert.deepEqual(started,['a','b','c','d']);
  third.resolve(3);fourth.resolve(4);
  assert.deepEqual(await Promise.all([c,d]),[3,4]);
  assert.equal(await run(()=>5),5);
});

test('expired analytics waiters never execute and later requests still succeed',async()=>{
  const run=createAnalyticsGate({limit:1,maxQueued:1,waitMs:15});
  const blocker=deferred();
  const active=run(()=>blocker.promise);
  await assert.rejects(run(()=>assert.fail('expired waiter ran')),{status:429,code:'analytics_busy'});
  const pending=run(()=>42);
  blocker.resolve(1);
  assert.equal(await active,1);
  assert.equal(await pending,42);
});
