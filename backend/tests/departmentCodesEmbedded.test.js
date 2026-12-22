import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';
process.env.DATABASE_URL='postgres://unused/department_codes';
const db=new PGlite({extensions:{btree_gist}}), q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {fingerprint}=await import('../src/services/changeRequests.js');
const {approvalPolicy}=await import('../src/services/approvalPolicy.js');
const password='password-123',path='/api/departments';
let admin,hr,scoped,first,second,firstPosition,employee,root,preMigration,postMigration;
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};

before(async()=>{
  const dir=new URL('../../database/migrations/',import.meta.url);
  for(const f of(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')&&f<'049_').sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
  root=(await seedAdmin({username:'root',password})).id;
  admin=await signIn(app,{username:'root',password});
  const createLegacy=async name=>Number((await q('INSERT INTO departments(name) VALUES($1) RETURNING id',[name])).rows[0].id);
  const deleted=await createLegacy('Deleted first');first=await createLegacy('Zulu operations');
  await createLegacy('Deleted middle');second=await createLegacy('Alpha finance');
  await q("DELETE FROM departments WHERE name LIKE 'Deleted %'");
  assert.ok(first>deleted&&second>first+1);
  firstPosition=Number((await q("INSERT INTO positions(department_id,name) VALUES($1,'Officer') RETURNING id",[first])).rows[0].id);
  const shift=Number((await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id);
  async function addEmployee(username){
    const e=await reply(admin.post('/api/employees').send({username,password,employeeCode:username,fullName:username,
      startDate:'2020-01-01',gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',shiftId:shift,
      departmentId:first,positionId:firstPosition}),201);
    await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
    return e;
  }
  employee=await addEmployee('department.viewer');const manager=await addEmployee('department.hr');
  await q("INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,'hr',$2)",[manager.userId,root]);
  const role=await reply(admin.post('/api/custom-access/roles').send({name:'Scoped organization',activities:['organization.read']}),201);
  await reply(admin.post('/api/custom-access/employees/'+employee.id+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[first],employeeIds:[]}),201);
  hr=await signIn(app,{username:manager.username,password});
  scoped=await signIn(app,{username:employee.username,password});
  // A real HR rename queued against the pre-migration schema remains reviewable.
  const proposed=await reply(hr.patch(path+'/'+first).send({name:'Reviewed operations'}),202);
  const policy=approvalPolicy('PATCH',path+'/'+first);
  preMigration=await fingerprint({query:q},policy);
  assert.equal((await q('SELECT fingerprint FROM change_requests WHERE id=$1',[proposed.requestId])).rows[0].fingerprint,preMigration);
  await db.exec(await fs.readFile(new URL('049_department_codes.sql',dir),'utf8'));
  postMigration=await fingerprint({query:q},policy);
  const reviewed=await reply(admin.post('/api/change-requests/'+proposed.requestId+'/approve').send({}));
  assert.equal(reviewed.status,'approved');
});
after(()=>db.close());

test('backfill follows department IDs starting at 000, preserves assignments and pending approval fingerprints',async()=>{
  assert.equal(preMigration,postMigration);
  const rows=(await q('SELECT id,name,code FROM departments ORDER BY id')).rows.map(r=>({...r,id:Number(r.id)}));
  assert.deepEqual(rows,[{id:first,name:'Reviewed operations',code:'000'},{id:second,name:'Alpha finance',code:'001'}]);
  const saved=await reply(admin.get(path+'/'+first));assert.equal(saved.code,'000');assert.equal(saved.positionCount,1);
  assert.equal(saved.employeeCount,2);
  const assignment=(await q('SELECT department_id,position_id FROM employees WHERE id=$1',[employee.id])).rows[0];
  assert.equal(Number(assignment.department_id),first);assert.equal(Number(assignment.position_id),firstPosition);
});

test('code and name search respect scope and preserve leading zeroes',async()=>{
  const withCode=await reply(admin.get(path+'?search=001'));
  assert.deepEqual(withCode.items.map(r=>r.code),['001']);assert.equal(withCode.total,1);
  const name=await reply(admin.get(path+'?search=operations'));assert.deepEqual(name.items.map(r=>r.code),['000']);
  assert.equal((await reply(admin.get(path+'?search=%25'))).total,0);
  assert.deepEqual((await reply(scoped.get(path+'?search=00'))).items.map(r=>r.code),['000']);
  assert.equal((await reply(scoped.get(path+'?search=001'))).total,0);
  await reply(scoped.get(path+'/'+second),404);
  await reply(scoped.post(path).send({name:'Unauthorized'}),403);
});

test('new codes are assigned on creation, stay stable on rename, and are not reused after deletion',async()=>{
  const created=await reply(admin.post(path).send({name:'New office',code:'777'}),201);
  assert.equal(created.code,'002');
  const renamed=await reply(admin.patch(path+'/'+created.id).send({name:'Renamed office',code:'999'}));
  assert.equal(renamed.code,'002');
  await reply(admin.delete(path+'/'+created.id),204);
  const pending=await reply(hr.post(path).send({name:'Approved new office'}),202);
  assert.equal((await reply(admin.get(path+'?search=Approved new office'))).total,0);
  await reply(admin.post('/api/change-requests/'+pending.requestId+'/approve').send({}));
  assert.equal((await reply(admin.get(path+'?search=Approved new office'))).items[0].code,'003');
  const logs=(await q("SELECT action,details FROM audit_logs WHERE entity_id=$1 AND entity_type='department' ORDER BY id",[String(created.id)])).rows;
  assert.deepEqual(logs.map(r=>[r.action,r.details.code]),[['department.create','002'],['department.update','002'],['department.delete','002']]);
});

test('database constrains codes, allocates beyond 999 without truncation, and disallows changes',async()=>{
  await assert.rejects(q("UPDATE departments SET code='900' WHERE id=$1",[first]),{code:'23514'});
  await assert.rejects(q("INSERT INTO departments(name,code) VALUES('Duplicate','000')"),{code:'23505'});
  await assert.rejects(q("INSERT INTO departments(name,code) VALUES('Invalid','1')"),{code:'23514'});
  await q("SELECT setval('department_code_seq',999,false)");
  const a=await reply(admin.post(path).send({name:'Department number 999'}),201);
  const b=await reply(admin.post(path).send({name:'Department number 1000'}),201);
  assert.deepEqual([a.code,b.code],['999','1000']);
});

test('empty department table allocates 000 on its first insert',async()=>{
  const fresh=new PGlite();
  try{
    await fresh.exec('CREATE TABLE departments(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,name text NOT NULL)');
    await fresh.exec(await fs.readFile(new URL('../../database/migrations/049_department_codes.sql',import.meta.url),'utf8'));
    const {rows}=await fresh.query("INSERT INTO departments(name) VALUES('First'),('Second') RETURNING code");
    assert.deepEqual(rows.map(r=>r.code),['000','001']);
  }finally{await fresh.close();}
});
