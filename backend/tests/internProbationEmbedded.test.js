import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/intern_probation';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js'),{hashPassword}=await import('../src/services/password.js');
const {employeeFingerprintRow}=await import('../src/services/employeePersonalData.js');
const password='password-123';let admin,hr,finance,legacyId,shift,root,n=0,beforeRow,afterRow;
const body=extra=>({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test study',username:`probation${++n}`,employeeCode:`PR-${n}`,fullName:`Person ${n}`,startDate:'2020-01-01',password,shiftId:Number(shift),...extra});
const create=async extra=>{const r=await admin.post('/api/employees').send(body(extra));assert.equal(r.status,201,JSON.stringify(r.body));return r.body;};
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url),files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 for(const f of files.filter(f=>f<'032_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 const user=(await q("INSERT INTO users(username,full_name,password_hash,role) VALUES('legacy.intern','Legacy intern',$1,'employee') RETURNING id",[await hashPassword(password)])).rows[0].id;
 legacyId=Number((await q("INSERT INTO employees(employee_code,user_id,start_date,shift_id,gender,date_of_birth,field_of_study,employment_type) VALUES('LEGACY-INTERN',$1,'2020-01-01',$2,'male','1990-01-01','Economics','intern') RETURNING id",[user,shift])).rows[0].id);
 beforeRow=(await q(`SELECT (${employeeFingerprintRow})::text AS value FROM employees t WHERE id=$1`,[legacyId])).rows[0].value;
 for(const f of files.filter(f=>f>='032_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 afterRow=(await q(`SELECT (${employeeFingerprintRow})::text AS value FROM employees t WHERE id=$1`,[legacyId])).rows[0].value;
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 for(const role of ['hr','finance']){
  const e=await create({username:`${role}.probation`});await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
  const client=await signIn(app,{username:e.username,password});if(role==='hr')hr=client;else finance=client;
 }
});
after(()=>db.close());
test('migration preserves existing interns and their approval fingerprints without making up a duration',async()=>{
 assert.equal(beforeRow,afterRow);
 const r=await admin.get(`/api/employees/${legacyId}`);assert.equal(r.status,200);assert.equal(r.body.employmentType,'intern');assert.equal(r.body.probationDays,null);
 const legacyEdit=await admin.patch(`/api/employees/${legacyId}`).send({phone:'+251 911 000 000'});assert.equal(legacyEdit.status,200,JSON.stringify(legacyEdit.body));
 const backfill=await admin.patch(`/api/employees/${legacyId}`).send({probationDays:45});assert.equal(backfill.status,200);assert.equal(backfill.body.probationDays,45);
 await assert.rejects(q("UPDATE employees SET probation_days=0 WHERE id=$1",[legacyId]),/check constraint/);
 await assert.rejects(q("UPDATE employees SET employment_type='full_time' WHERE id=$1",[legacyId]),/check constraint/);
});
test('valid duration round-trips through create, directory, both profiles and the employee profile report',async()=>{
 const e=await create({employmentType:'intern',probationDays:90});assert.equal(e.probationDays,90);
 for(const client of [admin,hr,finance]){
  assert.equal((await client.get(`/api/employees/${e.id}`)).body.probationDays,90);
  assert.equal((await client.get(`/api/employees/${e.id}/profile`)).body.probationDays,90);
 }
 const list=await admin.get('/api/employees?search='+e.username);assert.equal(list.body.items[0].probationDays,90);
 const report=await admin.get(`/api/reports/employee-profile/preview?employeeId=${e.id}&pageSize=100`);assert.equal(report.status,200,JSON.stringify(report.body));
 assert.equal(report.body.items.find(item=>item.label==='Probation period (days)').value,'90');
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 const employee=await signIn(app,{username:e.username,password});assert.equal((await employee.get('/api/profile')).body.probationDays,90);
 assert.equal((await employee.patch(`/api/employees/${e.id}`).send({probationDays:2})).status,403);
 const other=await employee.put('/api/profile/experience').send({experienceSummary:'My experience',probationDays:1});assert.equal(other.status,200);
 assert.equal((await employee.get('/api/profile')).body.probationDays,90);
});
test('new interns and reassignment require a positive whole number; other types cannot store probation',async()=>{
 for(const fields of [{employmentType:'intern'},{employmentType:'intern',probationDays:null},{employmentType:'intern',probationDays:0},{employmentType:'intern',probationDays:-1},{employmentType:'intern',probationDays:2.5},{employmentType:'intern',probationDays:'90'},{employmentType:'full_time',probationDays:10}]){
  const res=await admin.post('/api/employees').send(body(fields));assert.equal(res.status,400,JSON.stringify(res.body));assert.ok(res.body.error.details.fields.probationDays);
 }
 const e=await create({});assert.equal(e.probationDays,null);
 assert.equal((await admin.patch(`/api/employees/${e.id}`).send({employmentType:'intern'})).status,400);
 assert.equal((await admin.patch(`/api/employees/${e.id}`).send({probationDays:90})).status,400);
 const start=await admin.patch(`/api/employees/${e.id}`).send({employmentType:'intern',probationDays:60});assert.equal(start.status,200);assert.equal(start.body.probationDays,60);
 const edit=await admin.patch(`/api/employees/${e.id}`).send({probationDays:30});assert.equal(edit.status,200);assert.equal(edit.body.probationDays,30);
 assert.equal((await admin.patch(`/api/employees/${e.id}`).send({probationDays:null})).status,400);
 const unchanged=await admin.patch(`/api/employees/${e.id}`).send({phone:'0911000000'});assert.equal(unchanged.body.probationDays,30);
 const end=await admin.patch(`/api/employees/${e.id}`).send({employmentType:'contract'});assert.equal(end.status,200);assert.equal(end.body.employmentType,'contract');assert.equal(end.body.probationDays,null);
 const report=await admin.get(`/api/reports/employee-profile/preview?employeeId=${e.id}&pageSize=100`);assert.ok(!report.body.items.some(item=>item.label==='Probation period (days)'));
});
test('HR validates probation before queuing and independently approved changes preserve the duration rules',async()=>{
 const e=await create({});
 assert.equal((await hr.post('/api/employees').send(body({employmentType:'intern'}))).status,400);
 assert.equal((await hr.patch(`/api/employees/${e.id}`).send({employmentType:'intern'})).status,400);
 assert.equal((await finance.patch(`/api/employees/${e.id}`).send({employmentType:'intern',probationDays:30})).status,403);
 const request=await hr.patch(`/api/employees/${e.id}`).send({employmentType:'intern',probationDays:30});assert.equal(request.status,202,JSON.stringify(request.body));
 assert.equal((await admin.get(`/api/employees/${e.id}`)).body.probationDays,null);
 assert.equal((await hr.post(`/api/change-requests/${request.body.requestId}/approve`).send({})).status,403);
 const approved=await admin.post(`/api/change-requests/${request.body.requestId}/approve`).send({});assert.equal(approved.status,200,JSON.stringify(approved.body));
 assert.equal((await admin.get(`/api/employees/${e.id}`)).body.probationDays,30);
 const transition=await hr.patch(`/api/employees/${e.id}`).send({employmentType:'full_time'});assert.equal(transition.status,202);
 const preview=await admin.get(`/api/change-requests/${transition.body.requestId}`);assert.equal(preview.body.payload_preview.probationDays,null);
 const completed=await admin.post(`/api/change-requests/${transition.body.requestId}/approve`).send({});assert.equal(completed.status,200,JSON.stringify(completed.body));
 assert.equal((await admin.get(`/api/employees/${e.id}`)).body.probationDays,null);
});
