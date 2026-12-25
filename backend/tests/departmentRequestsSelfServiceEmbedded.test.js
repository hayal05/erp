import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/requests_self_service_test';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {companyDate}=await import('../src/services/attendance.js'),{default:request}=await import('supertest');
const password='Synthetic-password-456',base='/api/requests';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const count=async table=>Number((await q('SELECT count(*) FROM '+table)).rows[0].count);
let admin,ordinary,otherUser,hr,finance,officer,root,employee,other,handler,depA,depB,depC,type,first,second,adminRequest;
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Request QA','08:00','17:00') RETURNING id")).rows[0].id;
 depA=await reply(admin.post('/api/departments').send({name:'QA Operations'}),201);
 depB=await reply(admin.post('/api/departments').send({name:'QA IT'}),201);
 depC=await reply(admin.post('/api/departments').send({name:'QA Administration'}),201);
 const person=async(n,departmentId)=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'req'+n,employeeCode:'REQ-E'+n,fullName:'Synthetic request user '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId}),201);
 employee=await person(1,depA.id);other=await person(2,depB.id);handler=await person(3,depB.id);
 const h=await person(4,depA.id),f=await person(5,depA.id);
 for(const e of [employee,other,handler,h,f])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 for(const [e,role] of [[h,'hr'],[f,'finance']])await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Request catalog QA',activities:['requests.types.manage','requests.inbox.manage']}),201);
 await reply(admin.post('/api/custom-access/employees/'+handler.id+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[depB.id],employeeIds:[]}),201);
 ordinary=await signIn(app,{username:employee.username,password});otherUser=await signIn(app,{username:other.username,password});
 hr=await signIn(app,{username:h.username,password});finance=await signIn(app,{username:f.username,password});officer=await signIn(app,{username:handler.username,password});
 type=await reply(officer.post(base+'/types').send({departmentId:depB.id,name:'Equipment support',description:'Hardware help'}),201);
});
after(()=>db.close());
const draft=(overrides={})=>({departmentId:depB.id,requestTypeId:type.id,requestTypeVersion:type.version,subject:'Laptop repair 100%',description:'QA private details',priority:'high',requiredBy:companyDate(),...overrides});
const general=(overrides={})=>draft({requestTypeId:null,requestTypeVersion:null,requiredBy:null,...overrides});

test('authentication, CSRF and locked sessions protect actual request endpoints',async()=>{
 for(const path of [base,base+'/1'])await reply(request(app).get(path),401);
 await reply(request(app).post(base).send(general()),401);
 const agent=request.agent(app);await reply(agent.post('/api/auth/login').send({username:employee.username,password}));
 await reply(agent.post(base).send(general()),403);
 await q('UPDATE sessions SET locked=true,locked_at=now() WHERE user_id=$1',[root]);
 try{await reply(admin.get(base),423);await reply(admin.post(base).send(general()),423);}
 finally{await q('UPDATE sessions SET locked=false,locked_at=NULL WHERE user_id=$1',[root]);}
 assert.equal(await count('department_requests'),0);
});
test('every workspace user submits directly using trusted identity and versioned types; no payroll effects',async()=>{
 first=await reply(ordinary.post(base).send({...draft(),requesterUserId:other.userId,requesterEmployeeId:other.id,requesterName:'Spoofed',
  status:'completed',version:100,departmentName:'Spoofed',requesterDepartmentId:depB.id,createdAt:'1990-01-01'}),201);
 assert.match(first.requestCode,/^REQ-\d{6,}$/);assert.equal(first.requesterName,employee.fullName);
 assert.equal(first.requesterEmployeeCode,employee.employeeCode);assert.equal(first.requesterDepartmentName,depA.name);
 assert.equal(first.departmentName,depB.name);assert.equal(first.requestTypeName,type.name);assert.equal(first.status,'pending');assert.equal(first.version,1);
 assert.equal(first.requiredBy,companyDate());assert.equal(first.submittedOn,companyDate());assert.ok(first.canCancel);
 second=await reply(ordinary.post(base).send(general({departmentId:depC.id,subject:'Stationery',priority:'low'})),201);
 assert.equal(second.requestTypeName,'General request');assert.equal(second.requiredBy,null);
 for(const [c,name] of [[otherUser,'Other private request'],[hr,'HR request'],[finance,'Finance request'],[officer,'Officer own request']]){
  const r=await reply(c.post(base).send(general({subject:name})),201);assert.equal(r.status,'pending');assert.ok(r.requesterEmployeeCode);
 }
 adminRequest=await reply(admin.post(base).send(general({departmentId:depC.id,subject:'Admin request'})),201);
 assert.equal(adminRequest.requesterEmployeeCode,null);assert.equal(adminRequest.requesterDepartmentName,null);
 assert.equal(await count('department_requests'),7);assert.equal(await count('department_request_events'),7);
 for(const table of ['payroll_entries','staff_loans','per_diem_requests','change_requests'])assert.equal(await count(table),0);
});
test('invalid type, date, fields and stale catalog revisions cannot create requests',async()=>{
 for(const [overrides,status] of [[{departmentId:999999},404],[{departmentId:depA.id},409],[{requestTypeVersion:type.version+1},409],
  [{requestTypeId:null},400],[{requestTypeVersion:null},400],[{subject:' '},400],[{description:'x'.repeat(5001)},400],
  [{priority:'emergency'},400],[{requiredBy:'2026-02-30'},400],[{requiredBy:'2000-01-01'},400]]){
  await reply(ordinary.post(base).send(draft(overrides)),status);
 }
 const savedType=await reply(officer.patch(base+'/types/'+type.id).send({version:type.version,name:'Hardware support',active:false}));
 await reply(ordinary.post(base).send(draft()),409);
 await reply(ordinary.post(base).send(draft({requestTypeVersion:savedType.version})),409);
 assert.equal((await reply(ordinary.get(base+'/'+first.id))).requestTypeName,'Equipment support');
 type=await reply(officer.patch(base+'/types/'+type.id).send({version:savedType.version,active:true}));
 assert.equal(await count('department_requests'),7);
});
test('search, status, priority, destination filters and pagination are only over own requests',async()=>{
 const list=await reply(ordinary.get(base+'?pageSize=1&view=inbox&requesterUserId='+other.userId));
 assert.equal(list.total,2);assert.equal(list.items.length,1);assert.equal(list.items[0].id,second.id);
 assert.equal(list.summary.total,2);assert.equal(list.summary.pending,2);assert.equal(list.summary.inProgress,0);
 assert.deepEqual(list.departments.map(d=>d.id).sort(),[depB.id,depC.id].sort());
 assert.equal((await reply(ordinary.get(base+'?page=2&pageSize=1'))).items[0].id,first.id);
 for(const search of [first.requestCode,'Laptop','100%','QA IT','Equipment support']){
  const data=await reply(ordinary.get(base+'?search='+encodeURIComponent(search)));
  assert.equal(data.total,1,search);assert.equal(data.items[0].id,first.id);
 }
 assert.equal((await reply(ordinary.get(base+'?search='+encodeURIComponent('_')))).total,0);
 assert.equal((await reply(ordinary.get(base+'?departmentId='+depC.id+'&priority=low&status=pending'))).items[0].id,second.id);
 assert.equal((await reply(ordinary.get(base+'?status=completed'))).total,0);
 await reply(ordinary.get(base+'?status=invalid'),400);
 assert.equal((await reply(ordinary.get(base+'?search=Other private request'))).total,0);
 for(const c of [otherUser,hr,finance,officer,admin]){
  assert.equal((await reply(c.get(base))).total,1);
  await reply(c.get(base+'/'+first.id),404);await reply(c.post(base+'/'+first.id+'/cancel').send({version:1}),404);
 }
 assert.equal((await reply(admin.get(base+'/'+adminRequest.id))).id,adminRequest.id);
 const detail=await reply(ordinary.get(base+'/'+first.id));assert.equal(detail.description,'QA private details');
 assert.ok(!Object.hasOwn(list.items[0],'description'));
 // Managed-only destination picker is independently scoped even if an officer can submit to all departments.
 await reply(ordinary.get(base+'/departments?manageTypesOnly=true'),403);
 const managed=await reply(officer.get(base+'/departments?manageTypesOnly=true'));
 assert.deepEqual(managed.items.map(d=>d.id),[depB.id]);
 assert.equal((await reply(officer.get(base+'/departments'))).total,3);
});
test('pending requests may be withdrawn only by owner, exactly once; accepted requests cannot be withdrawn',async()=>{
 await reply(ordinary.post(base+'/'+first.id+'/cancel').send({version:2}),409);
 const cancelled=await reply(ordinary.post(base+'/'+first.id+'/cancel').send({version:1,reason:'QA private reason',status:'accepted'}));
 assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.version,2);assert.equal(cancelled.canCancel,false);assert.equal(cancelled.statusNote,'QA private reason');
 await reply(ordinary.post(base+'/'+first.id+'/cancel').send({version:2}),409);
 // Simulate the next phase's authorized handling through the DB, not an unimplemented public endpoint.
 await q("UPDATE department_requests SET status='accepted',updated_by_user_id=$2,version=version+1 WHERE id=$1",[second.id,handler.userId]);
 await reply(ordinary.post(base+'/'+second.id+'/cancel').send({version:2}),409);
 assert.equal((await reply(ordinary.get(base+'/'+second.id))).canCancel,false);
 const summary=(await reply(ordinary.get(base))).summary;
 assert.deepEqual(summary,{total:2,pending:0,inProgress:1,completed:0,rejected:0,cancelled:1});
 const history=(await q('SELECT to_status,actor_user_id,note FROM department_request_events WHERE request_id=$1 ORDER BY request_version',[first.id])).rows;
 assert.deepEqual(history.map(h=>h.to_status),['pending','cancelled']);
 assert.ok(history.every(h=>Number(h.actor_user_id)===Number(employee.userId)));
 const logs=(await q("SELECT action,details FROM audit_logs WHERE entity_type='department_request' ORDER BY id")).rows;
 assert.equal(logs.length,8);assert.ok(!JSON.stringify(logs).includes('QA private'));assert.ok(!JSON.stringify(logs).includes('Laptop repair'));
});
test('submission and withdrawal roll back request and status history if audit fails',async()=>{
 const before=await count('department_requests'),beforeEvents=await count('department_request_events');
 await db.exec(`CREATE FUNCTION request_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.action IN ('department_request.create','department_request.cancel') THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF;
  RETURN NEW; END; $$;
  CREATE TRIGGER request_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION request_audit_failure();`);
 try{
  await reply(ordinary.post(base).send(general()),500);
  await reply(admin.post(base+'/'+adminRequest.id+'/cancel').send({version:1}),500);
  assert.equal(await count('department_requests'),before);assert.equal(await count('department_request_events'),beforeEvents);
  assert.equal((await reply(admin.get(base+'/'+adminRequest.id))).status,'pending');
 }finally{await db.exec('DROP TRIGGER request_audit_failure ON audit_logs; DROP FUNCTION request_audit_failure();');}
});
