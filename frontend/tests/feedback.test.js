import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createToastTimers, DURATION, MAX_TOASTS } from '../src/components/toasts.js';

function fakeClock() {
  let time = 0, id = 0;
  const tasks = new Map(), expired = [];
  const timers = createToastTimers(value=>expired.push(value), {
    now: ()=>time,
    schedule(fn, delay) { tasks.set(++id,{fn, due:time+delay}); return id; },
    cancel(timer) { tasks.delete(timer); },
  });
  function advance(ms) {
    const end = time+ms;
    while (true) {
      const next = [...tasks].sort((a,b)=>a[1].due-b[1].due)[0];
      if (!next || next[1].due>end) break;
      const [key,task] = next;
      tasks.delete(key);
      time=task.due;
      task.fn();
    }
    time=end;
  }
  return {timers,tasks,expired,advance};
}

test('notification durations stay unchanged and errors remain visible longer',()=>{
  const {timers,expired,advance}=fakeClock();
  timers.start('success',DURATION.success);
  timers.start('error',DURATION.error);
  advance(DURATION.success-1);
  assert.deepEqual(expired,[]);
  advance(1);
  assert.deepEqual(expired,['success']);
  advance(DURATION.error-DURATION.success);
  assert.deepEqual(expired,['success','error']);
});

test('hover and focus independently pause the remaining notification duration',()=>{
  const {timers,expired,advance}=fakeClock();
  timers.start(1,4000);
  advance(1000);timers.pause(1,'hover');
  advance(6000);timers.pause(1,'focus');
  timers.resume(1,'hover');
  advance(6000);assert.deepEqual(expired,[]);
  timers.resume(1,'focus');
  advance(2999);assert.deepEqual(expired,[]);
  advance(1);assert.deepEqual(expired,[1]);
});

test('dismissal, cap eviction, and cleanup release timers including paused ones',()=>{
  const {timers,tasks,expired,advance}=fakeClock();
  timers.start(0,4000);timers.pause(0,'focus');
  for(let i=1;i<=MAX_TOASTS;i++)timers.start(i,4000);
  timers.resume(0,'focus');
  assert.equal(tasks.size,MAX_TOASTS);
  timers.remove(1);
  assert.equal(tasks.size,MAX_TOASTS-1);
  advance(4000);
  assert.deepEqual(expired,[2,3,4]);
  timers.start(6,4000);timers.start(7,4000);timers.pause(7,'hover');
  timers.clear();
  timers.resume(7,'hover');advance(4000);
  assert.equal(tasks.size,0);
  assert.deepEqual(expired,[2,3,4]);
});
