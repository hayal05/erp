// Serial embedded PostgreSQL integration: migration, validation, approvals and self-profile privacy.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/personal_details';
const db=new PGlite({extensions:{btree_gist}}),{pool}=await import('../src/db/pool.js');
const q=(sql,args)=>db.query(sql,args);pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js'),{hashPassword}=await import('../src/services/password.js');
let admin,hr,finance,root,shift,legacyId,migratedFingerprint,n=0;
const {employeeFingerprintRow}=await import('../src/services/employeePersonalData.js');
const password='password-123';
const body=extra=>({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test study',username:`person${++n}`,employeeCode:`P-${n}`,fullName:`Person ${n}`,startDate:'2020-01-01',password,shiftId:Number(shift),...extra});
const create=async extra=>{const r=await admin.post('/api/employees').send(body(extra));assert.equal(r.status,201,JSON.stringify(r.body));return r.body;};
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url),files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 for(const f of files.filter(f=>f<'017_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 const user=(await q("INSERT INTO users(username,full_name,password_hash,role) VALUES('legacy','Legacy employee',$1,'employee') RETURNING id",[await hashPassword(password)])).rows[0].id;
 legacyId=(await q("INSERT INTO employees(employee_code,user_id,start_date,shift_id) VALUES('LEGACY',$1,'2020-01-01',$2) RETURNING id",[user,shift])).rows[0].id;
 await db.exec(await fs.readFile(new URL('017_employee_personal_details.sql',dir),'utf8'));
 await db.exec(await fs.readFile(new URL('018_required_employee_personal_details.sql',dir),'utf8'));
 for(const f of files.filter(f=>f>'018_required_employee_personal_details.sql'&&f<'031_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 const oldRow=(await q('SELECT to_jsonb(t)::text AS value FROM employees t WHERE id=$1',[legacyId])).rows[0].value;
 await db.exec(await fs.readFile(new URL('031_extended_employee_personal_data.sql',dir),'utf8'));
 const newRow=(await q(`SELECT (${employeeFingerprintRow})::text AS value FROM employees t WHERE id=$1`,[legacyId])).rows[0].value;
 migratedFingerprint={oldRow,newRow};
 for(const f of files.filter(f=>f>'031_extended_employee_personal_data.sql'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 for(const role of ['hr','finance']){const e=await create({username:`${role}.details`});await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);const client=await signIn(app,{username:`${role}.details`,password});if(role==='hr')hr=client;else finance=client;}
});
after(()=>db.close());
test('migration preserves old employees without inventing personal facts',async()=>{
 const r=await admin.get(`/api/employees/${legacyId}`);assert.equal(r.status,200);for(const key of ['gender','dateOfBirth','fieldOfStudy'])assert.equal(r.body[key],null);
});
test('create, list and edit mandatory personal fields; self-profile remains HR managed',async()=>{
 const e=await create({gender:'female',dateOfBirth:'2000-02-29',fieldOfStudy:' Economics '});
 assert.equal(e.gender,'female');assert.equal(e.dateOfBirth,'2000-02-29');assert.equal(e.fieldOfStudy,'Economics');
 const rows=await admin.get('/api/employees?search='+e.username);assert.equal(rows.body.items[0].dateOfBirth,'2000-02-29');
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);const employee=await signIn(app,{username:e.username,password});
 const profile=await employee.get('/api/profile');assert.equal(profile.body.gender,'female');assert.equal(profile.body.fieldOfStudy,'Economics');assert.equal(profile.body.dateOfBirth,'2000-02-29');
 assert.equal((await employee.patch(`/api/employees/${e.id}`).send({gender:'male'})).status,403);
 const self=await employee.put('/api/profile/experience').send({experienceSummary:'My experience',gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Forged'});assert.equal(self.status,200);
 assert.equal((await employee.get('/api/profile')).body.gender,'female');
 const changed=await admin.patch(`/api/employees/${e.id}`).send({gender:'male',fieldOfStudy:'Accounting'});assert.equal(changed.status,200);assert.equal(changed.body.gender,'male');
 const logs=(await q("SELECT details FROM audit_logs WHERE entity_type='employee' AND entity_id=$1 AND action='employee.update' ORDER BY id DESC LIMIT 1",[String(e.id)])).rows;
 assert.deepEqual(logs[0].details.changes.gender,{from:'female',to:'male'});
 const cleared=await admin.patch(`/api/employees/${e.id}`).send({gender:null,dateOfBirth:null,fieldOfStudy:null});assert.equal(cleared.status,400);assert.equal((await admin.get(`/api/employees/${e.id}`)).body.gender,'male');
});
test('invalid gender, calendar dates, future dates and oversized study text are rejected before creating a login',async()=>{
 const before=Number((await q('SELECT count(*) n FROM users')).rows[0].n);
 for(const extra of [{gender:undefined},{dateOfBirth:undefined},{fieldOfStudy:undefined},{gender:null},{dateOfBirth:''},{fieldOfStudy:'   '},{gender:'other'},{gender:'Male'},{dateOfBirth:'2001-02-29'},{dateOfBirth:'2999-01-01'},{dateOfBirth:'0000-01-01'},{fieldOfStudy:'x'.repeat(151)}]){const r=await admin.post('/api/employees').send(body(extra));assert.ok([400,422].includes(r.status),JSON.stringify(r.body));}
 assert.equal(Number((await q('SELECT count(*) n FROM users')).rows[0].n),before);
 await assert.rejects(q("UPDATE employees SET gender='other' WHERE id=$1",[legacyId]),/check constraint/);
});
test('HR personal-detail edits wait for independent approval; Finance cannot modify them',async()=>{
 const e=await create({});
 const p=await hr.patch(`/api/employees/${e.id}`).send({gender:'female',dateOfBirth:'1995-01-15',fieldOfStudy:'Development economics'});assert.equal(p.status,202,JSON.stringify(p.body));
 assert.equal((await admin.get(`/api/employees/${e.id}`)).body.gender,'male');
 assert.equal((await hr.post(`/api/change-requests/${p.body.requestId}/approve`).send({})).status,403);
 assert.equal((await finance.patch(`/api/employees/${e.id}`).send({gender:'male'})).status,403);
 const approved=await admin.post(`/api/change-requests/${p.body.requestId}/approve`).send({});assert.equal(approved.status,200,JSON.stringify(approved.body));
 const saved=(await admin.get(`/api/employees/${e.id}`)).body;assert.equal(saved.dateOfBirth,'1995-01-15');assert.equal(saved.fieldOfStudy,'Development economics');
});

test('an incomplete legacy employee must be completed before administrative editing',async()=>{
 const incomplete=await admin.patch(`/api/employees/${legacyId}`).send({fullName:'Updated legacy'});assert.equal(incomplete.status,400);
 const complete=await admin.patch(`/api/employees/${legacyId}`).send({fullName:'Updated legacy',gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Accounting'});assert.equal(complete.status,200,JSON.stringify(complete.body));
});

const extraPersonal = {
 maritalStatus:'married',spouseName:'Spouse Example',childrenNames:['First Example','Second Example'],
 emergencyContactName:'Contact Example',emergencyContactRelationship:'Sibling',emergencyContactPhone:'+251 911 234 567',
 emergencyContactAddress:'Emergency address',addressRegion:'Addis Ababa',addressCity:'Addis Ababa',
 addressSubCity:'Bole',addressWoreda:'03',addressKebele:'02',addressHouseNumber:'001',
 addressDetails:'Residential address details',pensionNumber:'00012345',tinNumber:'0012345678',
};
test('extended personal data defaults are empty for existing employees',async()=>{
 assert.equal(migratedFingerprint.oldRow,migratedFingerprint.newRow,'Empty new fields must not invalidate existing approval fingerprints');
 const r=await admin.get(`/api/employees/${legacyId}`);
 assert.equal(r.status,200);
 for(const key of Object.keys(extraPersonal))assert.deepEqual(r.body[key],key==='childrenNames'?[]:null,key);
});
test('extended data round trips, is scoped, and supports clearing fields without changing others',async()=>{
 const e=await create({...extraPersonal,spouseName:'  Spouse Example  ',childrenNames:[' First Example ', 'Second Example']});
 for(const [key,value] of Object.entries(extraPersonal))assert.deepEqual(e[key],value,key);
 for(const path of [`/api/employees/${e.id}`,`/api/employees/${e.id}/profile`]){
  const hrRead=await hr.get(path);assert.equal(hrRead.status,200);
  const financeRead=await finance.get(path);assert.equal(financeRead.status,200);
  for(const [key,value] of Object.entries(extraPersonal)){
   assert.deepEqual(hrRead.body[key],value,key);
   assert.equal(Object.hasOwn(financeRead.body,key),false,key);
  }
 }
 const directory=await admin.get('/api/employees?search='+e.username);
 assert.equal(directory.status,200);
 for(const key of Object.keys(extraPersonal))assert.equal(Object.hasOwn(directory.body.items[0],key),false);
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 const employee=await signIn(app,{username:e.username,password});
 const profile=await employee.get('/api/profile');assert.equal(profile.status,200);
 for(const [key,value] of Object.entries(extraPersonal))assert.deepEqual(profile.body[key],value,key);
 assert.equal((await employee.patch(`/api/employees/${e.id}`).send({tinNumber:'99'})).status,403);
 assert.equal((await finance.patch(`/api/employees/${e.id}`).send({tinNumber:'99'})).status,403);
 const self=await employee.put('/api/profile/experience').send({experienceSummary:'Experience',tinNumber:'99'});
 assert.equal(self.status,200);
 assert.equal((await employee.get('/api/profile')).body.tinNumber,extraPersonal.tinNumber);
 const cleared=await admin.patch(`/api/employees/${e.id}`).send({spouseName:null,childrenNames:[],addressWoreda:null});
 assert.equal(cleared.status,200,JSON.stringify(cleared.body));
 assert.equal(cleared.body.spouseName,null);assert.deepEqual(cleared.body.childrenNames,[]);assert.equal(cleared.body.addressWoreda,null);
 assert.equal(cleared.body.tinNumber,extraPersonal.tinNumber);
 assert.equal(cleared.body.emergencyContactAddress,extraPersonal.emergencyContactAddress);
 const logs=await q("SELECT details FROM audit_logs WHERE entity_type='employee' AND entity_id=$1 ORDER BY id",[String(e.id)]);
 assert.doesNotMatch(JSON.stringify(logs.rows),/Spouse Example|First Example|0012345678|Emergency address/);
});
test('extended personal data has server-side validation',async()=>{
 const e=await create({});
 for(const fields of [{childrenNames:'not a list'},{childrenNames:[1]},{childrenNames:['  ']},{childrenNames:['x'.repeat(121)]},{maritalStatus:'invalid'},{emergencyContactPhone:'abc'},{tinNumber:123},{pensionNumber:'x'.repeat(51)},{addressDetails:'x'.repeat(501)}]){
  const r=await admin.patch(`/api/employees/${e.id}`).send(fields);
  assert.equal(r.status,400,JSON.stringify(r.body));
  assert.ok(r.body.error.details.fields[Object.keys(fields)[0]]);
 }
 assert.deepEqual((await admin.get(`/api/employees/${e.id}`)).body.childrenNames,[]);
});
test('private changes follow the independent approval workflow without exposing previews to Finance',async()=>{
 const e=await create({});
 const submitted=await hr.patch(`/api/employees/${e.id}`).send({childrenNames:['Private Child'],tinNumber:'0098765432'});
 assert.equal(submitted.status,202,JSON.stringify(submitted.body));
 const id=submitted.body.requestId;
 assert.deepEqual((await admin.get(`/api/employees/${e.id}`)).body.childrenNames,[]);
 const queue=await admin.get('/api/change-requests');
 assert.equal(queue.body.items.find(item=>item.id===id).payload_preview.tinNumber,'[protected]');
 const financeDetail=await finance.get(`/api/change-requests/${id}`);
 assert.equal(financeDetail.status,200);
 assert.equal(financeDetail.body.payload_preview.tinNumber,'[protected]');
 assert.equal(financeDetail.body.payload_preview.childrenNames,'[protected]');
 const detail=await admin.get(`/api/change-requests/${id}`);
 assert.equal(detail.status,200);
 assert.deepEqual(detail.body.payload_preview.childrenNames,['Private Child']);
 assert.equal(detail.body.payload_preview.tinNumber,'0098765432');
 assert.equal(Object.hasOwn(detail.body,'payload_cipher'),false);
 const approved=await admin.post(`/api/change-requests/${id}/approve`).send({});
 assert.equal(approved.status,200,JSON.stringify(approved.body));
 const saved=(await admin.get(`/api/employees/${e.id}`)).body;
 assert.deepEqual(saved.childrenNames,['Private Child']);assert.equal(saved.tinNumber,'0098765432');
 const completed=await admin.get(`/api/change-requests/${id}`);
 assert.equal(completed.body.payload_preview.tinNumber,'[protected]');
});

test('a broad directory grant does not broaden scoped private employee-data access',async()=>{
 const a=Number((await q("INSERT INTO departments(name) VALUES('Scoped A') RETURNING id")).rows[0].id);
 const b=Number((await q("INSERT INTO departments(name) VALUES('Scoped B') RETURNING id")).rows[0].id);
 const inside=await create({departmentId:a,spouseName:'Within scope'});
 const outside=await create({departmentId:b,spouseName:'Outside scope'});
 const manager=await create({departmentId:a});
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[manager.userId]);
 const role=await admin.post('/api/custom-access/roles').send({name:'Scoped personal data manager',activities:['employees.manage']});
 assert.equal(role.status,201,JSON.stringify(role.body));
 const grant=await admin.post(`/api/custom-access/employees/${manager.id}/custom-grants`).send({roleId:role.body.id,scopeType:'departments',departmentIds:[a],employeeIds:[]});
 assert.equal(grant.status,201,JSON.stringify(grant.body));
 const viewer=await admin.post('/api/custom-access/roles').send({name:'Wide directory reader',activities:['employees.read']});
 assert.equal(viewer.status,201,JSON.stringify(viewer.body));
 const wide=await admin.post(`/api/custom-access/employees/${manager.id}/custom-grants`).send({roleId:viewer.body.id,scopeType:'all',departmentIds:[],employeeIds:[]});
 assert.equal(wide.status,201,JSON.stringify(wide.body));
 const scoped=await signIn(app,{username:manager.username,password});
 for(const suffix of ['', '/profile']){
  const allowed=await scoped.get(`/api/employees/${inside.id}${suffix}`);assert.equal(allowed.status,200);assert.equal(allowed.body.spouseName,'Within scope');
  const restricted=await scoped.get(`/api/employees/${outside.id}${suffix}`);assert.equal(restricted.status,200);assert.equal(Object.hasOwn(restricted.body,'spouseName'),false);
 }
 assert.equal((await scoped.patch(`/api/employees/${outside.id}`).send({spouseName:'Forbidden'})).status,404);
});
