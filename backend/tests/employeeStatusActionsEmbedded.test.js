import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/employee_status_actions';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js'),{hashPassword}=await import('../src/services/password.js');
const {employeeFingerprintRow}=await import('../src/services/employeePersonalData.js');
const {default:request}=await import('supertest');
let admin,hr,finance,root,shift,legacy,beforeRow,afterRow,n=0;
const password='password-123';
const create=async extra=>{const id=++n;const r=await admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test study',username:`status${id}`,employeeCode:`STATUS-${id}`,fullName:`Status Employee ${id}`,startDate:'2020-01-01',password,shiftId:Number(shift),...extra});assert.equal(r.status,201,JSON.stringify(r.body));return r.body;};
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url),files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 for(const f of files.filter(f=>f<'033_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 const user=(await q("INSERT INTO users(username,full_name,password_hash,role,is_active) VALUES('legacy.inactive','Legacy inactive',$1,'employee',false) RETURNING id",[await hashPassword(password)])).rows[0].id;
 legacy=Number((await q("INSERT INTO employees(employee_code,user_id,start_date,shift_id,status,gender,date_of_birth,field_of_study) VALUES('LEGACY',$1,'2020-01-01',$2,'inactive','male','1990-01-01','Test') RETURNING id",[user,shift])).rows[0].id);
 beforeRow=(await q(`SELECT (${employeeFingerprintRow})::text AS value FROM employees t WHERE id=$1`,[legacy])).rows[0].value;
 for(const f of files.filter(f=>f>='033_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 afterRow=(await q(`SELECT (${employeeFingerprintRow})::text AS value FROM employees t WHERE id=$1`,[legacy])).rows[0].value;
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 for(const role of ['hr','finance']){
  const e=await create({username:`${role}.status`});await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
  const client=await signIn(app,{username:e.username,password});if(role==='hr')hr=client;else finance=client;
 }
});
after(()=>db.close());
test('migration preserves unclassified inactive records and pending approval fingerprints',async()=>{
 assert.equal(beforeRow,afterRow);
 const r=await admin.get(`/api/employees/${legacy}`);assert.equal(r.status,200);assert.equal(r.body.status,'inactive');assert.equal(r.body.inactiveKind,null);
 await assert.rejects(q("UPDATE employees SET inactive_kind='unknown' WHERE id=$1",[legacy]),/check constraint/);
 await assert.rejects(q("UPDATE employees SET status='active',inactive_kind='suspended' WHERE id=$1",[legacy]),/check constraint/);
});
test('all three actions record distinct statuses, retain records, revoke sessions and block login',async()=>{
 for(const [action,kind] of [['suspend','suspended'],['terminate','terminated'],['resign','resigned']]){
  const e=await create({});
  await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  const employee=await signIn(app,{username:e.username,password});
  assert.equal((await employee.get('/api/auth/me')).status,200);
  assert.equal((await employee.post(`/api/employees/${e.id}/${action}`).send({})).status,403);
  assert.equal((await finance.post(`/api/employees/${e.id}/${action}`).send({})).status,403);
  const saved=await admin.post(`/api/employees/${e.id}/${action}`).send({reason:'Recorded reason'});
  assert.equal(saved.status,200,JSON.stringify(saved.body));assert.equal(saved.body.status,'inactive');assert.equal(saved.body.inactiveKind,kind);
  assert.equal(saved.body.employeeCode,e.employeeCode);
  assert.equal((await q('SELECT is_active FROM users WHERE id=$1',[e.userId])).rows[0].is_active,false);
  assert.equal(Number((await q('SELECT count(*) n FROM sessions WHERE user_id=$1',[e.userId])).rows[0].n),0);
  assert.equal((await employee.get('/api/auth/me')).status,401);
  assert.ok([401,403].includes((await request(app).post('/api/auth/login').send({username:e.username,password})).status));
  const selected=await admin.get(`/api/employees?status=inactive&inactiveKind=${kind}`);assert.equal(selected.status,200);
  assert.ok(selected.body.items.some(item=>item.id===e.id));assert.ok(selected.body.items.every(item=>item.inactiveKind===kind));
  const detail=await finance.get(`/api/employees/${e.id}/profile`);assert.equal(detail.status,200);assert.equal(detail.body.inactiveKind,kind);
  const report=await admin.get(`/api/reports/employee-profile/preview?employeeId=${e.id}&pageSize=100`);assert.equal(report.status,200);
  assert.equal(report.body.items.find(item=>item.label==='Status').value,kind);
  const audit=(await q("SELECT action,reason,details FROM audit_logs WHERE entity_type='employee' AND entity_id=$1 AND action=$2",[String(e.id),`employee.${action}`])).rows;
  assert.equal(audit.length,1);assert.equal(audit[0].reason,'Recorded reason');assert.equal(audit[0].details.changes.inactiveKind.to,kind);
  await admin.post(`/api/employees/${e.id}/${action}`).send({reason:'Retry'});
  assert.equal(Number((await q("SELECT count(*) n FROM audit_logs WHERE entity_type='employee' AND entity_id=$1 AND action=$2",[String(e.id),`employee.${action}`])).rows[0].n),1);
 }
});
test('suspension may be reclassified without restoring access; activate clears classification; legacy deactivate is compatible',async()=>{
 const e=await create({});
 const suspended=await admin.post(`/api/employees/${e.id}/suspend`).send({});assert.equal(suspended.body.inactiveKind,'suspended');
 const terminated=await admin.post(`/api/employees/${e.id}/terminate`).send({});assert.equal(terminated.body.inactiveKind,'terminated');
 const legacyDeactivation=await admin.post(`/api/employees/${e.id}/deactivate`).send({});assert.equal(legacyDeactivation.body.inactiveKind,'terminated');
 assert.equal((await q('SELECT is_active FROM users WHERE id=$1',[e.userId])).rows[0].is_active,false);
 const activated=await admin.post(`/api/employees/${e.id}/activate`).send({});assert.equal(activated.status,200);assert.equal(activated.body.status,'active');assert.equal(activated.body.inactiveKind,null);
 assert.equal((await q('SELECT is_active FROM users WHERE id=$1',[e.userId])).rows[0].is_active,true);
 const generic=await admin.post(`/api/employees/${e.id}/deactivate`).send({});assert.equal(generic.body.status,'inactive');assert.equal(generic.body.inactiveKind,null);
});
test('HR requests require independent approval before changing status or access',async()=>{
 for(const [action,kind] of [['suspend','suspended'],['terminate','terminated'],['resign','resigned']]){
  const e=await create({});
  const pending=await hr.post(`/api/employees/${e.id}/${action}`).send({reason:'Review reason'});assert.equal(pending.status,202,JSON.stringify(pending.body));
  assert.equal((await admin.get(`/api/employees/${e.id}`)).body.status,'active');
  assert.equal((await q('SELECT is_active FROM users WHERE id=$1',[e.userId])).rows[0].is_active,true);
  assert.equal((await hr.post(`/api/change-requests/${pending.body.requestId}/approve`).send({})).status,403);
  assert.equal((await finance.post(`/api/change-requests/${pending.body.requestId}/approve`).send({})).status,403);
  const approved=await admin.post(`/api/change-requests/${pending.body.requestId}/approve`).send({});assert.equal(approved.status,200,JSON.stringify(approved.body));
  assert.equal((await admin.get(`/api/employees/${e.id}`)).body.inactiveKind,kind);
 }
});
test('department-scoped request visibility and review apply to the new actions',async()=>{
 const a=Number((await q("INSERT INTO departments(name) VALUES('Scoped A') RETURNING id")).rows[0].id),b=Number((await q("INSERT INTO departments(name) VALUES('Scoped B') RETURNING id")).rows[0].id);
 const role=await admin.post('/api/custom-access/roles').send({name:'Scoped status manager',activities:['employees.status.manage','changes.hr.approve']});
 assert.equal(role.status,201,JSON.stringify(role.body));const clients=[];
 for(const dept of [a,a,b]){
  const e=await create({departmentId:dept});await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  const grant=await admin.post(`/api/custom-access/employees/${e.id}/custom-grants`).send({roleId:role.body.id,scopeType:'departments',departmentIds:[dept],employeeIds:[]});
  assert.equal(grant.status,201,JSON.stringify(grant.body));clients.push(await signIn(app,{username:e.username,password}));
 }
 const [requester,reviewer,outside]=clients;
 const target=await create({departmentId:a});
 const list=await requester.get('/api/employees');assert.equal(list.status,200);
 const row=list.body.items.find(r=>r.id===target.id);assert.equal(row.canManage,false);assert.equal(row.canManageStatus,true);
 assert.equal((await requester.patch(`/api/employees/${target.id}`).send({phone:'123'})).status,403);
 assert.equal((await requester.get('/api/employees/progress')).status,403);
 for(const action of ['suspend','terminate','resign']){
  const e=await create({departmentId:a}),other=await create({departmentId:b});
  assert.equal((await requester.post(`/api/employees/${other.id}/${action}`).send({})).status,404);
  const pending=await requester.post(`/api/employees/${e.id}/${action}`).send({});assert.equal(pending.status,202,JSON.stringify(pending.body));
  const id=pending.body.requestId;
  const detail=await reviewer.get(`/api/change-requests/${id}`);assert.equal(detail.status,200);assert.equal(detail.body.canReview,true);
  assert.equal((await outside.get(`/api/change-requests/${id}`)).status,404);
  const approved=await reviewer.post(`/api/change-requests/${id}/approve`).send({});assert.equal(approved.status,200,JSON.stringify(approved.body));
  assert.equal((await admin.get(`/api/employees/${e.id}`)).body.status,'inactive');
 }
});
