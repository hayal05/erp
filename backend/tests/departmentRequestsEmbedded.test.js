import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import {activityScopePlan} from '../../shared/accessActivities.mjs';
import {hasPermission} from '../src/services/permissions.js';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/department_requests_test';
const {requestDepartmentScope,requestVisibilitySql}=await import('../src/services/departmentRequests.js');
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {default:request}=await import('supertest');
const password='Synthetic-pass-123',base='/api/requests';
const reply=async(p,s=200)=>{const r=await p;assert.equal(r.status,s,JSON.stringify(r.body));return r.body;};
const count=async table=>Number((await q('SELECT count(*) FROM '+table)).rows[0].count);
const permissions=['requests.inbox.read','requests.inbox.manage','requests.types.manage'];
let root,admin,ordinary,officer,hr,finance,employee,handler,other,depA,depB,depC,type,otherType,existingRole,role,grant;
const user=(e,grants=[])=>({id:Number(e.userId),role:'employee',accessRoles:[],customGrants:grants});
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')&&f<'055_').sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;
 admin=await signIn(app,{username:'root',password});
 const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('QA Day','08:00','17:00') RETURNING id")).rows[0].id;
 depA=await reply(admin.post('/api/departments').send({name:'QA Finance'}),201);
 depB=await reply(admin.post('/api/departments').send({name:'QA IT'}),201);
 depC=await reply(admin.post('/api/departments').send({name:'QA Empty'}),201);
 const person=async(n,departmentId)=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'request'+n,employeeCode:'RQ-'+n,fullName:'Request tester '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId}),201);
 employee=await person(1,depA.id);handler=await person(2,depB.id);other=await person(3,depB.id);
 const h=await person(4,depB.id),f=await person(5,depA.id);
 for(const e of [employee,handler,other,h,f])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 for(const [e,role] of [[h,'hr'],[f,'finance']])await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
 existingRole=await reply(admin.post('/api/custom-access/roles').send({name:'Previous role',activities:['employees.read']}),201);
 const tables=['employees','users','departments','custom_access_roles','custom_access_grants','payroll_entries','payroll_periods','staff_loans','per_diem_requests'];
 const unchanged=await Promise.all(tables.map(count));
 await db.exec(await fs.readFile(new URL('055_department_requests_foundation.sql',dir),'utf8'));
 assert.deepEqual(await Promise.all(tables.map(count)),unchanged);
 role=await reply(admin.post('/api/custom-access/roles').send({name:'IT requests officer',activities:['requests.inbox.manage','requests.types.manage']}),201);
 const grantPath='/api/custom-access/employees/'+handler.id+'/custom-grants';
 await reply(admin.post(grantPath).send({roleId:role.id,scopeType:'employees',employeeIds:[employee.id],departmentIds:[]}),400);
 grant=await reply(admin.post(grantPath).send({roleId:role.id,scopeType:'departments',departmentIds:[depB.id],employeeIds:[]}),201);
 ordinary=await signIn(app,{username:employee.username,password});
 officer=await signIn(app,{username:handler.username,password});hr=await signIn(app,{username:h.username,password});finance=await signIn(app,{username:f.username,password});
});
after(()=>db.close());

test('migration is additive; new permissions only for Admin or explicitly assigned department/all scopes',async()=>{
 for(const table of ['department_request_types','department_requests','department_request_events'])assert.equal(await count(table),0);
 const all={role:'hr',accessRoles:['admin']};
 for(const p of permissions){
  assert.ok(hasPermission(all,p));assert.equal(requestDepartmentScope(all,p),null);
  for(const role of [[],['hr'],['finance']])assert.ok(!hasPermission({role:'employee',accessRoles:role},p));
 }
 assert.deepEqual(activityScopePlan(['requests.inbox.manage','requests.types.manage'],'employees').permissions,[]);
 assert.deepEqual(activityScopePlan(['requests.inbox.manage','requests.types.manage'],'departments').permissions,permissions.slice().sort());
 const mixed=activityScopePlan(['requests.inbox.manage','employees.read'],'employees');
 assert.deepEqual(mixed.permissions,['employees.read']);assert.deepEqual(mixed.excluded,['requests.inbox.manage']);
 const roles=await reply(admin.get('/api/custom-access/roles'));
 assert.ok(roles.groups.some(([name])=>name==='Requests'));
 assert.deepEqual(roles.items.find(r=>r.id===existingRole.id).permissions,['employees.read']);
 const me=await reply(officer.get('/api/auth/me'));assert.ok(me.user.permissions.includes('requests.inbox.read'));
 const forgedEmployeeScope=user(handler,[{scopeType:'employees',employeeIds:[employee.id],departmentIds:[depA.id],permissions}]);
 assert.deepEqual(requestDepartmentScope(forgedEmployeeScope,'requests.inbox.read'),[]);
 const mixedRole=await reply(admin.post('/api/custom-access/roles').send({name:'Mixed scope request',activities:['requests.inbox.manage','employees.read']}),201);
 const path='/api/custom-access/employees/'+other.id+'/custom-grants';
 await reply(admin.post(path).send({roleId:mixedRole.id,scopeType:'employees',employeeIds:[employee.id],departmentIds:[]}),201);
 await reply(admin.put('/api/custom-access/roles/'+mixedRole.id).send({name:mixedRole.name,activities:['requests.inbox.manage'],version:mixedRole.version}),400);
 const otherClient=await signIn(app,{username:other.username,password});
 const otherMe=await reply(otherClient.get('/api/auth/me'));assert.ok(!otherMe.user.permissions.includes('requests.inbox.read'));
});

test('all signed-in roles can browse only the minimal department directory; auth and scope enforced',async()=>{
 await reply(request(app).get(base+'/departments'),401);await reply(request(app).get(base+'/types?departmentId='+depA.id),401);
 for(const c of [ordinary,hr,finance]){
  const result=await reply(c.get(base+'/departments?pageSize=1'));assert.equal(result.total,3);assert.equal(result.items.length,1);
  assert.ok(result.items.every(r=>!r.canManageInbox&&!r.canReadInbox&&!r.canManageTypes&&!Object.hasOwn(r,'employeeCount')));
  const types=await reply(c.get(base+'/types?departmentId='+depC.id));assert.equal(types.total,0);assert.equal(types.generalRequestAvailable,true);
  await reply(c.post(base+'/types').send({departmentId:depB.id,name:'Repair'}),403);
 }
 await reply(ordinary.get('/api/departments'),403);
 const results=(await reply(officer.get(base+'/departments'))).items;
 assert.ok(results.find(r=>r.id===depB.id).canManageTypes);assert.ok(!results.find(r=>r.id===depA.id).canReadInbox);
 assert.equal((await reply(ordinary.get(base+'/departments?search='+depA.code))).items[0].id,depA.id);
 assert.equal((await reply(ordinary.get(base+'/departments?search=%25'))).total,0);
 await reply(ordinary.get(base+'/types?departmentId=999999'),404);
 await reply(ordinary.get(base+'/types'),400);
});

test('department-specific request type management: validated, unique, deactivated, versioned, audited and scoped',async()=>{
 await reply(officer.post(base+'/types').send({name:'Unauthorized',departmentId:depA.id}),403);
 await reply(officer.post(base+'/types').send({name:' ',departmentId:depB.id}),400);
 await reply(officer.post(base+'/types').send({name:'General Request',departmentId:depB.id}),400);
 type=await reply(officer.post(base+'/types').send({name:'  Equipment repair ',description:'Device assistance',departmentId:depB.id,active:false,version:42,createdByUserId:root}),201);
 assert.equal(type.name,'Equipment repair');assert.equal(type.active,true);assert.equal(type.version,1);
 assert.equal(Number((await q('SELECT created_by_user_id FROM department_request_types WHERE id=$1',[type.id])).rows[0].created_by_user_id),Number(handler.userId));
 await reply(officer.post(base+'/types').send({departmentId:depB.id,name:' EQUIPMENT REPAIR '}),409);
 otherType=await reply(admin.post(base+'/types').send({departmentId:depA.id,name:'Equipment repair'}),201);
 await reply(officer.patch(base+'/types/'+otherType.id).send({version:1,name:'Unapproved rename'}),404);
 await reply(officer.patch(base+'/types/'+type.id).send({version:1}),400);
 await reply(officer.patch(base+'/types/'+type.id).send({version:1,name:'New name',departmentId:depA.id}),200);
 type=(await reply(ordinary.get(base+'/types?departmentId='+depB.id+'&search=New'))).items[0];
 assert.equal(type.departmentId,depB.id);assert.equal(type.version,2);
 await reply(officer.patch(base+'/types/'+type.id).send({version:1,active:false}),409);
 type=await reply(officer.patch(base+'/types/'+type.id).send({version:2,active:false}));
 assert.equal(type.version,3);assert.equal((await reply(ordinary.get(base+'/types?departmentId='+depB.id))).total,0);
 await reply(ordinary.get(base+'/types?departmentId='+depB.id+'&includeInactive=true'),403);
 await reply(officer.get(base+'/types?departmentId='+depA.id+'&includeInactive=true'),403);
 assert.equal((await reply(officer.get(base+'/types?departmentId='+depB.id+'&includeInactive=true'))).items[0].active,false);
 type=await reply(officer.patch(base+'/types/'+type.id).send({version:3,active:true}));
 const logs=(await q("SELECT action,actor_user_id,details FROM audit_logs WHERE entity_type='department_request_type' AND entity_id=$1 ORDER BY id",[String(type.id)])).rows;
 assert.equal(logs.length,4);assert.ok(logs.every(r=>Number(r.actor_user_id)===Number(handler.userId)&&r.details.departmentId===depB.id));
 assert.ok(!JSON.stringify(logs).includes('Device assistance'));
 await reply(admin.delete('/api/departments/'+depB.id),409);
});

const insert=async({actor=employee.userId,department=depB.id,typeId=type.id,version=type.version,status='pending',subject='QA assistance',description='A synthetic request',priority='normal'}={})=>(await q(`INSERT INTO department_requests(requester_user_id,department_id,request_type_id,request_type_version,status,subject,description,priority,requester_name,request_type_name,department_name,department_code,updated_by_user_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,'Forged name','Forged type','Forged department','999',$9) RETURNING *`,[actor,department,typeId,version,status,subject,description,priority,root])).rows[0];
const change=(r,actor,status,note='',version=r.version+1)=>q('UPDATE department_requests SET status=$2,updated_by_user_id=$3,status_note=$4,version=$5 WHERE id=$1 RETURNING *',[r.id,status,actor,note,version]);
test('database enforces canonical snapshots and lifecycle; old types and department names are preserved',async()=>{
 await assert.rejects(insert({department:depA.id}),e=>e.code==='23514');
 await assert.rejects(insert({version:type.version-1}),e=>e.code==='23514');
 await assert.rejects(insert({status:'completed'}),e=>e.code==='23514');
 await assert.rejects(insert({subject:' '}),e=>e.code==='23514');
 await assert.rejects(insert({priority:'invalid'}),e=>e.code==='23514');
 let r=await insert();assert.equal(r.requester_name,employee.fullName);assert.equal(r.requester_employee_code,employee.employeeCode);
 assert.equal(r.requester_department_name,depA.name);assert.equal(r.department_name,depB.name);assert.equal(r.request_type_name,type.name);assert.equal(Number(r.updated_by_user_id),Number(employee.userId));
 const adminRequest=await insert({actor:root,department:depC.id,typeId:null,version:null});
 assert.equal(adminRequest.requester_employee_id,null);assert.equal(adminRequest.request_type_name,'General request');
 await assert.rejects(change(r,employee.userId,'accepted'),e=>e.code==='23514');
 await assert.rejects(change(r,handler.userId,'completed'),e=>e.code==='23514');
 await assert.rejects(change(r,handler.userId,'rejected'),e=>e.code==='23514');
 await assert.rejects(change(r,handler.userId,'accepted','',1),e=>e.code==='23514');
 await assert.rejects(q("UPDATE department_requests SET subject='rewritten' WHERE id=$1",[r.id]),e=>e.code==='23514');
 const original=r.request_type_name;
 type=await reply(officer.patch(base+'/types/'+type.id).send({version:type.version,name:'Updated repair type',active:false}));
 await assert.rejects(insert(),e=>e.code==='23514');
 await reply(admin.patch('/api/departments/'+depB.id).send({name:'QA IT renamed'}));
 r=(await change(r,handler.userId,'accepted')).rows[0];r=(await change(r,handler.userId,'in_progress')).rows[0];r=(await change(r,handler.userId,'completed','Done')).rows[0];
 assert.equal(r.department_name,depB.name);assert.equal(r.request_type_name,original);assert.equal(r.version,4);
 await assert.rejects(change(r,handler.userId,'in_progress'),e=>e.code==='23514');
 const events=(await q('SELECT from_status,to_status,request_version,note FROM department_request_events WHERE request_id=$1 ORDER BY request_version',[r.id])).rows;
 assert.deepEqual(events.map(x=>x.to_status),['pending','accepted','in_progress','completed']);
 await assert.rejects(q('DELETE FROM department_request_events WHERE request_id=$1',[r.id]));
 const general=await insert({typeId:null,version:null});
 await assert.rejects(change(general,handler.userId,'cancelled'),e=>e.code==='23514');
 await change(general,employee.userId,'cancelled');
 const reject=await insert({actor:other.userId,typeId:null,version:null});
 await change(reject,handler.userId,'rejected','Reason');
});

test('own-request and department-inbox scopes are independent, named employee grants never broaden inbox',async()=>{
 const assigned=user(handler,[{scopeType:'departments',departmentIds:[depB.id],employeeIds:[],permissions}]);
 async function visible(u,view){const args=[],where=requestVisibilitySql(u,args,'r',view);return (await q('SELECT * FROM department_requests r WHERE '+where,args)).rows;}
 const mine=await visible(user(employee),'mine');assert.ok(mine.length>0&&mine.every(r=>Number(r.requester_user_id)===Number(employee.userId)));
 const inbox=await visible(assigned,'inbox');assert.ok(inbox.length>0&&inbox.every(r=>Number(r.department_id)===depB.id));
 assert.equal((await visible(user(employee),'inbox')).length,0);
 const fake=user(handler,[{scopeType:'employees',employeeIds:[employee.id],departmentIds:[depB.id],permissions}]);assert.equal((await visible(fake,'inbox')).length,0);
 await reply(admin.post('/api/custom-access/employees/'+handler.id+'/custom-grants/'+grant.id+'/revoke').send({reason:'QA revocation'}),204);
 await reply(officer.post(base+'/types').send({departmentId:depB.id,name:'After revocation'}),403);
 assert.equal((await reply(officer.get(base+'/departments'))).items.find(x=>x.id===depB.id).canReadInbox,false);
 assert.equal(await count('payroll_entries'),0);assert.equal(await count('staff_loans'),0);assert.equal(await count('per_diem_requests'),0);
});
