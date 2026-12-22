import {withTransaction} from '../db/pool.js';
import {HttpError} from '../middleware/error.js';

const busy=()=>new HttpError(429,'Analytics is busy. Try again shortly, or narrow the period.','analytics_busy');

// Bounded FIFO admission: don't let a burst of expensive BI reads consume
// all five connections in the application's shared database pool. A failed or
// timed-out task always frees its slot. No cached data or identity is shared.
export function createAnalyticsGate({limit=2,maxQueued=6,waitMs=5000}={}){
  let active=0;
  const pending=[];
  function acquire(){
    if(active<limit){active++;return Promise.resolve();}
    if(pending.length>=maxQueued)return Promise.reject(busy());
    return new Promise((resolve,reject)=>{
      const waiter={resolve,timer:null};
      waiter.timer=setTimeout(()=>{
        const index=pending.indexOf(waiter);
        if(index>=0){pending.splice(index,1);reject(busy());}
      },waitMs);
      pending.push(waiter);
    });
  }
  function release(){
    const waiter=pending.shift();
    if(waiter){clearTimeout(waiter.timer);waiter.resolve();}
    else active--;
  }
  return async function run(work){
    await acquire();
    try{return await work();}
    finally{release();}
  };
}

const readGate=createAnalyticsGate();
// Separate export rendering guard: PDF/Excel work runs outside the read-only
// DB transaction. It cannot hold a DB connection while waiting to render.
export const withAnalyticsExport=createAnalyticsGate({limit:2,maxQueued:4,waitMs:5000});
export async function withAnalyticsRead(work){
  try{
    return await readGate(()=>withTransaction(async db=>{
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      // Transaction-local settings never leak into a pooled connection used
      // by attendance, payroll, or other system functions.
      await db.query("SELECT set_config('statement_timeout','30000',true),set_config('lock_timeout','5000',true)");
      return work(db);
    }));
  }catch(error){
    if(error.code==='57014'||error.code==='55P03')
      throw new HttpError(503,'Analytics took too long or the data is temporarily busy. Narrow the filters or retry.','analytics_timeout');
    throw error;
  }
}
