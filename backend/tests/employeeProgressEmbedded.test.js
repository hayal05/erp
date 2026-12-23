import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/employee_progress';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {fingerprint}=await import('../src/services/changeRequests.js');
const {approvalPolicy}=await import('../src/services/approvalPolicy.js');
const password='password-123',pay={basicMinor:100000,allowanceMinor:20000,allowanceTaxable:true,allowancePensionable:true,pensionApplies:true,
 allowances:[{type:'Transport',amountMinor:20000,taxable:false}],benefits:[{type:'Medical',amountMinor:5000,taxable:true}]};
let admin,hr,finance,plain,scoped,reviewer,root,shift,dept,otherDept,position,gradeI,gradeII,otherPosition,employee,n=0;
const response=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const create=extra=>response(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test study',username:`progress${++n}`,employeeCode:`EP-${n}`,fullName:`Progress employee ${n}`,startDate:'2020-01-01',password,shiftId:Number(shift),...extra}),201);
const getEmployee=id=>response(admin.get(`/api/employees/${id}`));
const profile=id=>response(admin.get(`/api/salary-profiles/${id}`));
const history=(id,client=admin,extra='')=>response(client.get(`/api/employees/progress?employeeId=${id}${extra}`));
const move=(e,kind,target,applyPositionSalary=false)=>({kind,fromDepartmentId:e.departmentId??null,fromPositionId:e.positionId??null,fromJobGradeId:e.jobGradeId??null,
 departmentId:target.departmentId,positionId:target.positionId,jobGradeId:target.jobGradeId??null,reason:'Documented HR decision',applyPositionSalary});
const submit=(client,e,body)=>client.post(`/api/employees/${e.id}/progress`).send(body);

before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 const files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 for(const f of files.filter(f=>f<'036_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 await db.exec(await fs.readFile(new URL('049_department_codes.sql',dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 dept=await response(admin.post('/api/departments').send({name:'Operations'}),201);
 otherDept=await response(admin.post('/api/departments').send({name:'Finance office'}),201);
 position=await response(admin.post(`/api/departments/${dept.id}/positions`).send({name:'Officer',...pay,initialGrades:[
   {name:'Grade I',basicMinor:100000,allowanceMinor:20000,allowances:pay.allowances},
   {name:'Grade II',basicMinor:150000,allowanceMinor:30000,allowances:[{type:'Transport',amountMinor:30000,taxable:true}],benefits:[{type:'Medical',amountMinor:10000,taxable:false}]}
 ]}),201);
 const grades=(await response(admin.get(`/api/positions/${position.id}/grades`))).items;
 gradeI=grades.find(g=>g.name==='Grade I');gradeII=grades.find(g=>g.name==='Grade II');
 otherPosition=await response(admin.post(`/api/departments/${otherDept.id}/positions`).send({name:'Analyst',...pay,basicMinor:180000}),201);
 employee=await create({departmentId:dept.id,positionId:position.id,jobGradeId:gradeI.id});
 const policy=approvalPolicy('PATCH',`/api/employees/${employee.id}`);
 const before=await fingerprint({query:q},policy),oldHistory=(await getEmployee(employee.id));
 await db.exec(await fs.readFile(new URL(files.find(f=>f.startsWith('036_')),dir),'utf8'));
 assert.equal(await fingerprint({query:q},policy),before);assert.deepEqual(await getEmployee(employee.id),oldHistory);
 for(const role of ['hr','finance']){
  const e=await create({departmentId:dept.id});await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
  const client=await signIn(app,{username:e.username,password});if(role==='hr')hr=client;else finance=client;
 }
 const requestor=await create({departmentId:dept.id}),review=await create({departmentId:dept.id});
 for(const e of [requestor,review,employee])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 const role=await response(admin.post('/api/custom-access/roles').send({name:'Scoped HR progress',activities:['employees.progress.manage','changes.hr.approve']}),201);
 for(const e of [requestor,review])await response(admin.post(`/api/custom-access/employees/${e.id}/custom-grants`).send({roleId:role.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
 scoped=await signIn(app,{username:requestor.username,password});reviewer=await signIn(app,{username:review.username,password});plain=await signIn(app,{username:employee.username,password});
});
after(()=>db.close());

test('migration has no fabricated career events; accessible history starts empty',async()=>{
 assert.equal((await history(employee.id)).total,0);
 assert.equal((await plain.get('/api/employees/progress')).status,403);
 assert.equal((await plain.get('/api/audit-history?area=employees_progress')).status,403);
 assert.equal((await finance.get('/api/employees/progress')).status,403);
 assert.equal((await response(admin.get(`/api/employees/positions?departmentId=${dept.id}&search=Offic`))).total,1);
});

test('promotion applies job-grade salary with benefits, demotion keeps salary, lateral transfer changes department',async()=>{
 const old=employee;
 const promoted=await response(submit(admin,old,move(old,'promotion',{departmentId:dept.id,positionId:position.id,jobGradeId:gradeII.id},true)),201);
 assert.equal(promoted.fromAssignment.jobGradeName,'Grade I');assert.equal(promoted.toAssignment.jobGradeName,'Grade II');assert.equal(promoted.salaryApplied,true);
 const advanced=await getEmployee(old.id);assert.equal(advanced.jobGradeId,gradeII.id);assert.equal(advanced.jobTitle,'Officer');
 const gradePay=await profile(old.id);assert.equal(gradePay.basicMinor,150000);assert.equal(gradePay.allowanceMinor,30000);assert.equal(gradePay.benefitMinor,10000);
 const demoted=await response(submit(admin,advanced,move(advanced,'demotion',{departmentId:dept.id,positionId:position.id,jobGradeId:gradeI.id})),201);
 assert.equal(demoted.salaryApplied,false);assert.deepEqual(await profile(old.id),gradePay);
 const current=await getEmployee(old.id);
 const lateral=await response(submit(admin,current,move(current,'lateral_transfer',{departmentId:otherDept.id,positionId:otherPosition.id})),201);
 assert.equal(lateral.toAssignment.departmentName,'Finance office');
 employee=await getEmployee(old.id);assert.equal(employee.departmentId,otherDept.id);assert.equal(employee.positionId,otherPosition.id);assert.equal(employee.jobGradeId,null);assert.equal(employee.jobTitle,'Analyst');
 assert.deepEqual(await profile(old.id),gradePay);
 const progress=await history(old.id);assert.equal(progress.total,3);assert.deepEqual(progress.items.map(r=>r.kind),['lateral_transfer','demotion','promotion']);
 assert.ok(progress.items.every(r=>r.reason==='Documented HR decision'&&r.recordedOn&&r.recordedBy));
 assert.equal((await history(old.id,admin,'&kind=promotion')).total,1);
 assert.equal((await history(old.id,admin,'&search=not-a-match')).total,0);
 assert.equal((await history(old.id,admin,'&pageSize=1&page=2')).items[0].kind,'demotion');
 assert.equal((await history(old.id,scoped)).total,0);
 const audits=(await q("SELECT action FROM audit_logs WHERE entity_type='employee' AND entity_id=$1 AND action IN ('employee.promotion','employee.demotion','employee.lateral_transfer') ORDER BY id",[String(old.id)])).rows;
 assert.deepEqual(audits.map(a=>a.action),['employee.promotion','employee.demotion','employee.lateral_transfer']);
});

test('invalid/no-op/stale/inactive movements never change salary, assignment or history',async()=>{
 const e=employee,target={departmentId:dept.id,positionId:position.id,jobGradeId:gradeI.id},valid=move(e,'promotion',target,true);
 for(const invalid of [{...valid,kind:'raise'},{...valid,reason:' '},{...valid,applyPositionSalary:undefined},{...valid,fromJobGradeId:undefined}]){
   assert.equal((await submit(admin,e,invalid)).status,400);
 }
 assert.equal((await submit(admin,e,move(e,'promotion',e))).status,400);
 assert.equal((await submit(admin,e,{...valid,jobGradeId:null})).status,400);
 assert.equal((await submit(admin,e,{...valid,departmentId:otherDept.id})).status,422);
 assert.equal((await submit(admin,e,{...valid,fromPositionId:position.id})).status,409);
 assert.equal((await submit(finance,e,valid)).status,403);
 assert.equal((await submit(plain,e,valid)).status,403);
 const before=await profile(e.id);
 await response(admin.post(`/api/employees/${e.id}/suspend`).send({}));
 assert.equal((await submit(admin,e,valid)).status,409);
 await response(admin.post(`/api/employees/${e.id}/activate`).send({}));
 assert.deepEqual(await profile(e.id),before);assert.equal((await history(e.id)).total,3);
 assert.equal((await getEmployee(e.id)).positionId,otherPosition.id);
});

test('HR approval is independent, applies atomically, and history retains original labels',async()=>{
 const e=await create({departmentId:dept.id,positionId:position.id,jobGradeId:gradeI.id});
 const body=move(e,'promotion',{departmentId:dept.id,positionId:position.id,jobGradeId:gradeII.id},true);
 const queued=await response(submit(hr,e,body),202);
 assert.equal((await history(e.id)).total,0);assert.equal((await getEmployee(e.id)).jobGradeId,gradeI.id);
 assert.equal((await profile(e.id)).basicMinor,gradeI.basicMinor);
 assert.equal((await hr.post(`/api/change-requests/${queued.requestId}/approve`).send({})).status,403);
 await response(admin.post(`/api/change-requests/${queued.requestId}/approve`).send({}));
 assert.equal((await getEmployee(e.id)).jobGradeId,gradeII.id);assert.equal((await profile(e.id)).basicMinor,gradeII.basicMinor);
 const {items:[record]}=await history(e.id);assert.ok(record.approvedBy&&record.recordedBy&&record.approvedBy!==record.recordedBy);
 const audit=await response(admin.get('/api/audit-history?area=employees_progress'));
 assert.equal(audit.summary.modified.id,String(e.id));assert.equal(audit.summary.approved.id,String(e.id));
 assert.ok(audit.items.some(r=>r.action==='change.approve'&&r.recordId===String(e.id)));
 assert.ok(audit.items.every(r=>['employee.promotion','employee.demotion','employee.lateral_transfer','change.approve'].includes(r.action)));
});
test('scoped HR cannot cross departments; scoped independent reviewer can approve an in-scope movement',async()=>{
 const e=await create({departmentId:dept.id,positionId:position.id,jobGradeId:gradeI.id});
 assert.equal((await submit(scoped,e,move(e,'lateral_transfer',{departmentId:otherDept.id,positionId:otherPosition.id}))).status,403);
 const invalid=await submit(scoped,employee,move(employee,'lateral_transfer',{departmentId:dept.id,positionId:position.id,jobGradeId:gradeI.id}));assert.equal(invalid.status,404);
 const filtered=await response(scoped.get('/api/employees?scope=employees.progress.manage&status=active'));assert.ok(filtered.items.every(r=>r.departmentId===dept.id));
 assert.equal((await scoped.patch(`/api/employees/${e.id}`).send({phone:'123'})).status,403);
 assert.equal((await scoped.post(`/api/employees/${e.id}/suspend`).send({})).status,403);
 assert.equal((await scoped.get(`/api/employees/${e.id}/salary-preview`)).status,403);
 assert.equal((await scoped.get(`/api/employees/${e.id}/salary-preview?scope=employees.progress.manage`)).status,200);
 assert.deepEqual((await response(scoped.get('/api/employees/lookups?scope=employees.progress.manage'))).writeDepartments.map(d=>d.id),[dept.id]);
 assert.equal((await scoped.get(`/api/employees/positions?departmentId=${dept.id}&scope=employees.progress.manage`)).status,200);
 assert.equal((await scoped.get(`/api/employees/positions?departmentId=${otherDept.id}&scope=employees.progress.manage`)).status,403);
 assert.equal((await scoped.get(`/api/positions/${position.id}/grades`)).status,200);
 assert.equal((await scoped.get(`/api/positions/${otherPosition.id}/grades`)).status,404);
 const queued=await response(submit(scoped,e,move(e,'promotion',{departmentId:dept.id,positionId:position.id,jobGradeId:gradeII.id})),202);
 const inbox=await response(reviewer.get('/api/change-requests'));assert.ok(inbox.items.some(r=>r.id===queued.requestId&&r.canReview));
 await response(reviewer.post(`/api/change-requests/${queued.requestId}/approve`).send({}));
 const scopedAudit=await response(scoped.get('/api/audit-history?area=employees_progress'));
 assert.ok(scopedAudit.items.some(r=>r.recordId===String(e.id)&&r.action==='employee.promotion'));
 assert.ok(scopedAudit.items.some(r=>r.recordId===String(e.id)&&r.action==='change.approve'));
 assert.ok(scopedAudit.items.every(r=>r.recordId!==String(employee.id)));
 assert.equal(scopedAudit.summary.approved.id,String(e.id));
 assert.equal((await finance.get('/api/audit-history?area=employees_progress')).status,403);
 assert.equal((await history(e.id,scoped)).total,1);
 // A later grade rename does not change the original progress snapshot.
 await response(admin.patch(`/api/positions/${position.id}/grades/${gradeII.id}`).send({name:'Grade II revised',basicMinor:gradeII.basicMinor,allowanceMinor:gradeII.allowanceMinor}));
 assert.equal((await history(e.id)).items[0].toAssignment.jobGradeName,'Grade II');
});
test('rejected and stale requests never create progress rows or apply salary',async()=>{
 const e=await create({departmentId:dept.id,positionId:position.id,jobGradeId:gradeI.id});
 const target={departmentId:dept.id,positionId:position.id,jobGradeId:gradeII.id},body=move(e,'promotion',target,true),before=await profile(e.id);
 const rejected=await response(submit(hr,e,body),202);
 await response(admin.post(`/api/change-requests/${rejected.requestId}/reject`).send({reason:'Not approved'}));
 const stale=await response(submit(hr,e,body),202);
 await response(admin.patch(`/api/positions/${position.id}/grades/${gradeII.id}`).send({name:'New grade II',basicMinor:170000,allowanceMinor:gradeII.allowanceMinor}));
 const refused=await admin.post(`/api/change-requests/${stale.requestId}/approve`).send({});
 assert.equal(refused.status,409);assert.equal(refused.body.error.code,'stale_request');
 assert.equal((await history(e.id)).total,0);assert.equal((await getEmployee(e.id)).jobGradeId,gradeI.id);assert.deepEqual(await profile(e.id),before);
});

test('read-only progress and ordinary employee editors remain distinct activities',async()=>{
 const target=await create({departmentId:dept.id,positionId:position.id,jobGradeId:gradeI.id});
 const body=move(target,'promotion',{departmentId:dept.id,positionId:position.id,jobGradeId:gradeII.id});
 await response(submit(admin,target,body),201);
 for(const [name,activities,canRead] of [['Progress viewer',['employees.progress.read'],true],['Employee profile editor',['employees.manage'],false]]){
  const e=await create({departmentId:dept.id});await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  const role=await response(admin.post('/api/custom-access/roles').send({name,activities}),201);
  await response(admin.post(`/api/custom-access/employees/${e.id}/custom-grants`).send({roleId:role.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
  const client=await signIn(app,{username:e.username,password});
  const result=await client.get(`/api/employees/progress?employeeId=${target.id}`);
  assert.equal(result.status,canRead?200:403);
  if(canRead)assert.equal(result.body.total,1);
  assert.equal((await submit(client,target,body)).status,403);
  assert.equal((await client.get('/api/audit-history?area=employees_progress')).status,403);
  assert.equal((await client.post(`/api/employees/${target.id}/suspend`).send({})).status,403);
  assert.equal((await client.get(`/api/employees/${target.id}/salary-preview?scope=employees.progress.manage`)).status,403);
  if(!canRead){
   const audit=await response(client.get(`/api/audit-history/employee/${target.id}`));
   assert.ok(audit.items.every(r=>r.action!=='employee.promotion'));
  }
 }
});
