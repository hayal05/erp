import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import {activityScopePlan,expandActivities,ACTIVITY_IDS} from '../../shared/accessActivities.mjs';
import {PERMISSIONS,hasPermission} from '../src/services/permissions.js';
import {approvalPolicy} from '../src/services/approvalPolicy.js';

test('new feature activities are independently assignable and respect existing scopes',()=>{
 assert.ok(ACTIVITY_IDS.every(p=>PERMISSIONS.includes(p)));
 for(const scope of ['all','departments','employees']){
  const photo=activityScopePlan(['employees.photos.manage'],scope).permissions;
  assert.ok(photo.includes('employees.read'));
  assert.ok(photo.includes('employees.photos.manage'));
  assert.ok(!photo.includes('employees.manage'));
  assert.ok(!activityScopePlan(['employees.manage'],scope).permissions.includes('employees.photos.manage'));
  const read=activityScopePlan(['vacancies.applications.read'],scope).permissions;
  assert.ok(read.includes('vacancies.admin_read'));
  assert.ok(!read.includes('employees.read'));
  assert.ok(!read.includes('vacancies.review'));
  assert.ok(activityScopePlan(['vacancies.review'],scope).permissions.includes('vacancies.applications.read'));
 }
 assert.equal(approvalPolicy('PUT','/api/employees/1/photo').permission,'employees.photos.manage');
 for(const p of ['employees.photos.manage','vacancies.applications.read']){
  assert.equal(hasPermission({role:'employee',accessRoles:['hr']},p),true);
  assert.equal(hasPermission({role:'employee',accessRoles:['admin']},p),true);
  assert.equal(hasPermission({role:'employee',accessRoles:['finance']},p),false);
 }
});

test('migration preserves role access and pending photo proposals without widening read-only roles',async()=>{
 const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
 try{
  const dir=new URL('../../database/migrations/',import.meta.url);
  for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')&&f<'058_').sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
  const {rows:[u]}=await q("INSERT INTO users(username,full_name,password_hash,role) VALUES('migration_admin','Migration Admin','hash','hr') RETURNING id");
  for(const [name,activities] of [['HR editor',['employees.manage','vacancies.review']],['Basic reader',['employees.read','vacancies.admin_read']],['Recruiter',['vacancies.review']]]){
   const prior=expandActivities(activities).filter(p=>p!=='vacancies.applications.read');
   await q('INSERT INTO custom_access_roles(name,activities,permissions,created_by,updated_by) VALUES($1,$2,$3,$4,$4)',[name,activities,prior,u.id]);
  }
  await q("INSERT INTO change_requests(requester_id,department,permission,method,path,payload_cipher,payload_preview,fingerprint,dedupe_key) VALUES($1,'hr','employees.manage','PUT','/api/employees/1/photo','cipher','{}','fingerprint','photo')",[u.id]);
  await q("INSERT INTO change_requests(requester_id,department,permission,method,path,payload_cipher,payload_preview,fingerprint,dedupe_key) VALUES($1,'hr','employees.manage','PUT','/api/employees/1','cipher','{}','fingerprint','profile')",[u.id]);
  await db.exec(await fs.readFile(new URL('058_profile_and_vacancy_permissions.sql',dir),'utf8'));
  const {rows}=await q('SELECT name,activities,permissions,version FROM custom_access_roles ORDER BY name');
  for(const row of rows)assert.deepEqual([...row.permissions].sort(),expandActivities(row.activities));
  assert.equal(rows[0].version,1);assert.deepEqual(rows[0].activities,['employees.read','vacancies.admin_read']);
  assert.ok(rows[1].activities.includes('employees.photos.manage'));assert.equal(rows[1].version,2);
  assert.ok(rows[2].permissions.includes('vacancies.applications.read'));assert.ok(!rows[2].permissions.includes('employees.photos.manage'));
  const {rows:pending}=await q('SELECT permission,path,payload_cipher,fingerprint,status FROM change_requests ORDER BY path');
  assert.equal(pending[0].permission,'employees.manage');assert.equal(pending[1].permission,'employees.photos.manage');
  assert.ok(pending.every(r=>r.payload_cipher==='cipher'&&r.fingerprint==='fingerprint'&&r.status==='pending'));
  await assert.rejects(q("UPDATE change_requests SET permission='employees.manage' WHERE path='/api/employees/1/photo'"),/immutable/);
 }finally{await db.close();}
});
