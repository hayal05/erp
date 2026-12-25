// Opt-in native PostgreSQL multi-connection regression. The database must
// be a NEW, disposable, empty localhost database named requests_qa_*.
// This script does not create/drop databases or connect to production.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {signIn} from '../tests/hrClient.js';
const target=process.env.REQUESTS_NATIVE_TEST_DATABASE_URL;
if(!target)throw new Error('Set REQUESTS_NATIVE_TEST_DATABASE_URL to a new empty localhost requests_qa_* database');
const url=new URL(target);
assert.ok(['postgres:','postgresql:'].includes(url.protocol),'PostgreSQL URL required');
assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname),'Local test database only');
assert.match(url.pathname,/^\/requests_qa_[a-z0-9_]+$/,'Dedicated requests_qa_* database required');
assert.equal(url.search,'','Use a direct local URL without connection-option overrides');
process.env.NODE_ENV='test';process.env.DATABASE_URL=target;
const {pool}=await import('../src/db/pool.js');
const {migrate}=await import('../src/db/migrate.js');
const {app}=await import('../src/server.js');
const {seedAdmin}=await import('../src/db/seed.js');
const {requestAttachmentDeps}=await import('../src/routes/departmentRequests.js');
const q=(sql,args)=>pool.query(sql,args);
const password='Synthetic-native-requests-123',base='/api/requests';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const statuses=responses=>responses.map(r=>r.status).sort((a,b)=>a-b);
const gate=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
try{
 const {rows:[existing]}=await q(`SELECT count(*)::int AS total FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','p','v','m','f')`);
 assert.equal(existing.total,0,'Refusing to modify a nonempty database');
 const applied=await migrate();assert.ok(applied.includes('055_department_requests_foundation.sql')&&applied.includes('056_department_request_activity.sql'));
 assert.deepEqual(await migrate(),[],'Running migrations twice must be idempotent');
 const two=await Promise.all([pool.connect(),pool.connect()]);
 try{const ids=await Promise.all(two.map(c=>c.query('SELECT pg_backend_pid() pid')));assert.notEqual(ids[0].rows[0].pid,ids[1].rows[0].pid);}finally{two.forEach(c=>c.release());}
 await seedAdmin({username:'qa-native-admin',password});
 const admin=await signIn(app,{username:'qa-native-admin',password});
 const dep=await reply(admin.post('/api/departments').send({name:'QA Native Department'}),201);
 const shift=(await q("SELECT id FROM shifts WHERE name='Standard'")).rows[0].id;
 const ownerEmployee=await reply(admin.post('/api/employees').send({username:'qa-native-owner',employeeCode:'QAN-001',fullName:'QA Native Owner',gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'QA',startDate:'2020-01-01',password,shiftId:Number(shift),departmentId:dep.id}),201);
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[ownerEmployee.userId]);
 const owner=await signIn(app,{username:ownerEmployee.username,password});
 const second=await signIn(app,{username:ownerEmployee.username,password});
 const newRequest=subject=>reply(owner.post(base).send({departmentId:dep.id,subject,description:'Synthetic private details'}),201);
 const inbox=r=>base+'/inbox/'+r.id,own=r=>base+'/'+r.id;
 const action=(r,name,version=r.version)=>reply(admin.post(inbox(r)+'/'+name).send({version}));
 const raced=await newRequest('Acceptance versus withdrawal');
 const competing=await Promise.all([admin.post(inbox(raced)+'/accept').send({version:1}),owner.post(own(raced)+'/cancel').send({version:1})]);
 assert.deepEqual(statuses(competing),[200,409]);
 const decided=await reply(owner.get(own(raced)));
 assert.ok(['accepted','cancelled'].includes(decided.status));assert.equal(decided.history.length,2);assert.equal(decided.version,2);
 console.log('PASS: concurrent accept/withdraw commits one transition and one history event');
 const limit=await newRequest('Concurrent comment limit');
 await q(`INSERT INTO department_request_activity(request_id,actor_user_id,kind,comment)
   SELECT $1,$2,'comment','Synthetic previous comment '||n FROM generate_series(1,199) n`,[limit.id,ownerEmployee.userId]);
 const comments=await Promise.all([owner.post(own(limit)+'/comments').send({comment:'Concurrent A'}),second.post(own(limit)+'/comments').send({comment:'Concurrent B'})]);
 assert.deepEqual(statuses(comments),[201,409]);
 assert.equal((await reply(owner.get(own(limit)))).comments.length,200);
 console.log('PASS: independent concurrent writers cannot exceed the comment limit');
 const reads=await newRequest('Read cursor race');
 const first=await reply(owner.get(own(reads)));
 await reply(admin.post(inbox(reads)+'/comments').send({comment:'Synthetic response'}),201);
 const latest=await reply(owner.get(own(reads)));
 assert.ok(latest.latestActivityId>first.latestActivityId);
 const marked=await Promise.all([owner.post(own(reads)+'/read').send({activityId:latest.latestActivityId}),second.post(own(reads)+'/read').send({activityId:first.latestActivityId})]);
 assert.deepEqual(statuses(marked),[204,204]);
 const {rows:[cursor]}=await q('SELECT last_activity_id FROM department_request_reads WHERE request_id=$1 AND user_id=$2',[reads.id,ownerEmployee.userId]);
 assert.equal(Number(cursor.last_activity_id),latest.latestActivityId);
 console.log('PASS: stale concurrent cursor cannot regress read state');
 const upload=await newRequest('File upload versus completion');
 const accepted=await action(upload,'accept'),started=await action(upload,'start',accepted.version);
 const uploaded=gate(),release=gate();let cleaned=0;
 requestAttachmentDeps.store={
  async upload(){uploaded.resolve();await release.promise;return 'native-synthetic-object';},
  async delete(id){assert.equal(id,'native-synthetic-object');cleaned++;},
  async download(){throw new Error('Unexpected download');}
 };
 const posting=owner.post(own(upload)+'/attachments').send({fileName:'QA document.pdf',fileBase64:Buffer.from('%PDF-1.4\nSynthetic\n%%EOF').toString('base64')}).then(r=>r);
 try{
  await Promise.race([uploaded.promise,delay(15000,undefined,{ref:false}).then(()=>{throw new Error('Upload did not reach synthetic storage');})]);
  await action(upload,'complete',started.version);
 }finally{release.resolve();}
 assert.equal((await posting).status,409);assert.equal(cleaned,1);
 const done=await reply(owner.get(own(upload)));assert.equal(done.status,'completed');assert.equal(done.attachments.length,0);
 console.log('PASS: completion during upload rejects the document and cleans up stored bytes');
 console.log('Native database fixture retained in the explicitly designated disposable database.');
}finally{await pool.end();}
