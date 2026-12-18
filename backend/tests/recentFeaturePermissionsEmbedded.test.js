import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import {activityScopePlan,expandActivities} from '../../shared/accessActivities.mjs';

test('migration preserves existing roles, narrows scoped grants and keeps pending approvals reviewable',async()=>{
 const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
 try{
  const dir=new URL('../../database/migrations/',import.meta.url);
  for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')&&f<'040_').sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
  const {rows:[u]}=await q("INSERT INTO users(username,full_name,password_hash,role) VALUES('migration_admin','Migration Admin','hash','hr') RETURNING id");
  const legacy=['employees.manage','leave.manage','training.calls.manage'],original=expandActivities(legacy).filter(p=>!p.startsWith('employees.progress.')&&p!=='employees.status.manage'&&p!=='leave.types.manage');
  const {rows:[role]}=await q('INSERT INTO custom_access_roles(name,activities,permissions,created_by,updated_by) VALUES($1,$2,$3,$4,$4) RETURNING id',['Existing HR',legacy,original,u.id]);
  await q('INSERT INTO custom_access_roles(name,activities,permissions,created_by,updated_by) VALUES($1,$2,$2,$3,$3)',['Read only',['employees.read'],u.id]);
  const paths=[['/api/employees/1/progress','employees.manage','employees.progress.manage'],['/api/employees/1/suspend','employees.manage','employees.status.manage'],['/api/leave-admin/types/1','leave.manage','leave.types.manage'],['/api/employees/1','employees.manage','employees.manage']];
  for(const [path,permission] of paths)await q("INSERT INTO change_requests(requester_id,department,permission,method,path,payload_cipher,payload_preview,fingerprint,dedupe_key) VALUES($1,'hr',$2,'POST',$3,'cipher','{}','fingerprint',$3)",[u.id,permission,path]);
  await db.exec(await fs.readFile(new URL('040_recent_feature_permissions.sql',dir),'utf8'));
  const {rows:[updated]}=await q('SELECT activities,permissions,version FROM custom_access_roles WHERE id=$1',[role.id]);
  assert.equal(updated.version,2);
  for(const activity of [...legacy,'employees.progress.read','employees.progress.manage','employees.status.manage','leave.types.manage'])assert.ok(updated.activities.includes(activity),activity);
  assert.deepEqual(updated.permissions,expandActivities(updated.activities));
  const scoped=activityScopePlan(updated.activities,'departments');
  assert.ok(scoped.permissions.includes('employees.progress.manage'));assert.ok(scoped.permissions.includes('employees.status.manage'));
  assert.ok(!scoped.permissions.includes('leave.types.manage'));assert.ok(!scoped.permissions.includes('training.calls.manage'));
  const {rows:[readOnly]}=await q("SELECT activities,version FROM custom_access_roles WHERE name='Read only'");
  assert.deepEqual(readOnly.activities,['employees.read']);assert.equal(readOnly.version,1);
  for(const [path,,permission] of paths){
   const {rows:[row]}=await q('SELECT permission,payload_cipher,fingerprint,status FROM change_requests WHERE path=$1',[path]);
   assert.deepEqual(row,{permission,payload_cipher:'cipher',fingerprint:'fingerprint',status:'pending'});
  }
  await assert.rejects(q("UPDATE change_requests SET permission='employees.manage' WHERE path='/api/employees/1/progress'"),/immutable/);
 }finally{await db.close();}
});
