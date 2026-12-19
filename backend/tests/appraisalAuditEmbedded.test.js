import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';

process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/appraisal_audit';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {audit}=await import('../src/services/audit.js');
const password='password-123',reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
let admin,root,dept,other,shift,reviewer,approver,plain,configurator,noAudit,inside,outside,unassigned,draft,cycle,n=0;
const history=(client,area='appraisals')=>reply(client.get('/api/audit-history?area='+area+'&pageSize=100'));
const create=async(departmentId)=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Audit test',username:'appraudit'+(++n),employeeCode:'AA-'+n,fullName:'Audit employee '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId}),201);
async function grant(employee,activities,scopeType='departments'){
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Appraisal audit '+employee.id,activities}),201);
 await reply(admin.post('/api/custom-access/employees/'+employee.id+'/custom-grants').send({roleId:role.id,scopeType,departmentIds:scopeType==='departments'?[dept.id]:[],employeeIds:[]}),201);
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[employee.userId]);
 return signIn(app,{username:employee.username,password});
}
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 dept=await reply(admin.post('/api/departments').send({name:'Operations'}),201);
 other=await reply(admin.post('/api/departments').send({name:'Other department'}),201);
 inside=await create(dept.id);outside=await create(other.id);unassigned=await create(dept.id);draft=await create(dept.id);
 const reviewerEmployee=await create(dept.id),approverEmployee=await create(dept.id),otherReviewer=await create(dept.id);
 reviewer=await grant(reviewerEmployee,['appraisals.review','audit.hr']);
 approver=await grant(approverEmployee,['appraisals.approve','audit.hr']);
 configurator=await grant(await create(dept.id),['appraisals.configure','audit.hr'],'all');
 noAudit=await grant(await create(dept.id),['appraisals.review']);
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[inside.userId]);
 plain=await signIn(app,{username:inside.username,password});
 const template=await reply(admin.post('/api/appraisals/templates').send({name:'Audit template',scope:'company',targetId:null}),201);
 cycle=await reply(admin.post('/api/appraisals/cycles').send({name:'Audit cycle',kind:'annual',startsOn:'2026-01-01',endsOn:'2026-12-01',dueOn:'2026-12-31'}),201);
 // Seed pinned historical assignments and review rows without invoking scoring rules;
 // audit retrieval must enforce the same visibility as the dedicated review routes.
 await q("INSERT INTO appraisal_template_publications(template_id,version,snapshot,published_by) VALUES($1,1,'{}',$2)",[template.id,root]);
 await q('UPDATE appraisal_cycles SET opened_at=now() WHERE id=$1',[cycle.id]);
 for(const [employee,actor,submitted] of [[inside,reviewerEmployee,true],[outside,reviewerEmployee,true],[unassigned,otherReviewer,true],[draft,reviewerEmployee,false]]){
  await q('INSERT INTO appraisal_assignments(cycle_id,employee_id,reviewer_id,template_id,template_version) VALUES($1,$2,$3,$4,1)',[cycle.id,employee.id,actor.userId,template.id]);
  await q("INSERT INTO appraisal_reviews(cycle_id,employee_id,inputs,result,submitted_at) VALUES($1,$2,'{}'::jsonb,CASE WHEN $3 THEN '{}'::jsonb ELSE NULL END,CASE WHEN $3 THEN now() ELSE NULL END)",[cycle.id,employee.id,submitted]);
  await audit({query:q},{actorId:actor.userId,action:submitted?'appraisal.review.submit':'appraisal.review.save',entityType:'appraisal_review',entityId:cycle.id+':'+employee.id,details:{cycleId:cycle.id,employeeId:employee.id,version:1,comment:'Confidential review contents'}});
 }
});
after(()=>db.close());

test('configuration and review logs have their own area; draft self-service and audit-less access remain private',async()=>{
 const owner=await history(configurator);
 assert.ok(owner.items.some(r=>r.type==='appraisal_template'));
 assert.ok(owner.items.some(r=>r.type==='appraisal_cycle'));
 assert.ok(owner.items.every(r=>r.type!=='appraisal_review'));
 assert.equal((await plain.get('/api/audit-history?area=appraisals')).status,403);
 assert.equal((await noAudit.get('/api/audit-history?area=appraisals')).status,403);
});
test('reviewers see assigned in-scope records; approvers see submitted in-scope records only, including in all-area reports',async()=>{
 const id=e=>cycle.id+':'+e.id;
 const reviews=(await history(reviewer)).items;
 assert.deepEqual(new Set(reviews.map(r=>r.recordId)),new Set([id(inside),id(draft)]));
 assert.ok(reviews.every(r=>r.type==='appraisal_review'&&r.changes.every(c=>c.field!=='comment')));
 const approved=(await history(approver)).items;
 assert.deepEqual(new Set(approved.map(r=>r.recordId)),new Set([id(inside),id(unassigned)]));
 const all=(await history(approver,'all')).items.filter(r=>r.type.startsWith('appraisal'));
 assert.deepEqual(new Set(all.map(r=>r.recordId)),new Set([id(inside),id(unassigned)]));
 assert.ok(!JSON.stringify(all).includes('Confidential review contents'));
});

test('independent appraisal approval appears in the footer history and summary',async()=>{
 const id=cycle.id+':'+unassigned.id;
 await reply(approver.post(`/api/appraisals/approvals/${cycle.id}/${unassigned.id}/decision`).send({version:1,decision:'approve'}));
 const result=await history(approver);
 assert.ok(result.items.some(r=>r.recordId===id&&r.action==='appraisal.review.approve'));
 assert.equal(result.summary.modified.id,id);
 assert.equal(result.summary.approved.id,id);
});
