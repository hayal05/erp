import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/dashboard_issues_test';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {loadDashboardIssues,loadDashboardIssueRecords}=await import('../src/services/dashboardIssues.js');
const now='2026-12-20T22:00:00Z',password='password-123',page={page:1,pageSize:100};
let root,admin,plain,deptA,deptB,a,b,c,d,scopeUser,viewer,other;
const summary=user=>loadDashboardIssues(db,{user,now});
const counts=result=>Object.fromEntries(result.issues.map(i=>[i.key,i.count]));
const add=async(name,dept,extra={})=>{
 const r=await admin.post('/api/employees').send({username:name,employeeCode:name,fullName:name,gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',password,departmentId:dept,shiftId:extra.shift,startDate:'2020-01-01',employmentType:'full_time',...extra.fields});
 assert.equal(r.status,201,JSON.stringify(r.body));return r.body;
};
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);for(const f of(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 const shift=Number((await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id);
 deptA=Number((await q("INSERT INTO departments(name) VALUES('A') RETURNING id")).rows[0].id);deptB=Number((await q("INSERT INTO departments(name) VALUES('B') RETURNING id")).rows[0].id);
 a=await add('inside',deptA,{shift,fields:{employmentType:'intern',probationDays:20,startDate:'2026-12-01',dateOfBirth:'1966-12-21'}});
 b=await add('outside',deptB,{shift,fields:{employmentType:'intern',probationDays:20,startDate:'2026-12-02',dateOfBirth:'1967-01-01'}});
 c=await add('upcoming',deptA,{shift,fields:{employmentType:'intern',probationDays:40,startDate:'2026-12-01',dateOfBirth:'1967-03-21'}});
 d=await add('legacy',deptA,{shift});await q("UPDATE employees SET employment_type='intern',probation_days=NULL WHERE id=$1",[d.id]);
 await q('UPDATE retirement_settings SET retirement_age=60 WHERE id=1');
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[d.userId]);plain=await signIn(app,{username:d.username,password});
 for(const e of [a,b]){
  await q("INSERT INTO attendance_records(employee_id,work_date,status) VALUES($1,'2026-12-20','incomplete')",[e.id]);
  await q("INSERT INTO leave_requests(employee_id,leave_type_id,start_date,end_date,days,reason) SELECT $1,id,'2026-12-22','2026-12-22',1,'Test' FROM leave_types WHERE code='annual'",[e.id]);
  await q(`INSERT INTO employee_letters(employee_id,template_id,template_version,kind,source_fingerprint,employee_name,employee_code,company_name,reference_prefix,subject,body,status,created_by_user_id,submitted_by_user_id,submitted_at)
    SELECT $1,id,1,'custom','test',$2,$2,'Test','T','Test letter','Body','pending',$3,$3,now() FROM letter_templates WHERE kind='custom'`,[e.id,e.employeeCode,root]);
 }
 await q('INSERT INTO salary_profiles(employee_id,basic_minor) VALUES($1,1000),($2,1000)',[c.id,d.id]);
 const call=(await q("INSERT INTO training_calls(title,provider,start_on,end_on,nomination_deadline,status,published_at) VALUES('Shared course','Provider','2027-01-01','2027-01-03','2026-12-31','open',now()) RETURNING id")).rows[0].id;
 for(const e of [a,b,c]){
  await q('INSERT INTO training_call_recipients(call_id,employee_id) VALUES($1,$2)',[call,e.id]);
  await q("INSERT INTO training_records(call_id,employee_id,title,provider,start_on,end_on,status) VALUES($1,$2,'Shared course','Provider','2027-01-01','2027-01-03','nominated')",[call,e.id]);
 }
 const cycle=(await q("INSERT INTO appraisal_cycles(name,kind,starts_on,ends_on,due_on,opened_at) VALUES('Review','annual','2026-01-01','2026-12-31','2027-01-05',now()) RETURNING id")).rows[0].id;
 for(const e of [a,b])await q('INSERT INTO appraisal_assignments(cycle_id,employee_id,reviewer_id) VALUES($1,$2,$3)',[cycle,e.id,root]);
 await q("INSERT INTO payroll_periods(period_month,status) VALUES('2026-12-01','draft')");
 for(const [i,permission,path] of [[1,'employees.manage','/api/employees/'+a.id],[2,'employees.progress.manage','/api/employees/'+b.id+'/progress'],[3,'payroll.approve','/api/payroll/periods/1/approve'],[4,'organization.manage','/api/departments/'+deptB],[5,'attendance.manage','/api/attendance-records/1']]){
  await q("INSERT INTO change_requests(requester_id,department,permission,method,path,payload_cipher,payload_preview,fingerprint,dedupe_key) VALUES($1,$2,$3,'PATCH',$4,'redacted','{}','test',$5)",[root,permission==='payroll.approve'?'finance':'hr',permission,path,'request-'+i]);
 }
 const permissions=['dashboard.read','attendance.read','employees.read','payroll.read','leave.read','letters.read','training.admin_read','appraisals.read','approvals.read','changes.hr.approve','employees.manage','employees.progress.manage','attendance.manage'];
 scopeUser={id:d.userId,role:'employee',accessRoles:[],customGrants:[{scopeType:'departments',departmentIds:[deptA],permissions}]};
 viewer={id:d.userId,role:'employee',accessRoles:[],customGrants:[{scopeType:'employees',employeeIds:[b.id],permissions}]};
 other={id:d.userId,role:'employee',accessRoles:[],customGrants:[{scopeType:'departments',departmentIds:[deptA],permissions:['dashboard.read']},{scopeType:'departments',departmentIds:[deptB],permissions:['employees.read','leave.read']}]};
});
after(()=>db.close());
const adminUser=()=>({id:root,role:'hr',accessRoles:['admin']});
test('company timezone, exact date boundaries and all category aggregates',async()=>{
 const r=await summary(adminUser());assert.equal(r.date,'2026-12-21');
 assert.deepEqual(counts(r),{incomplete_attendance:2,missing_salary:2,probation_ended:1,retirement_reached:1,pending_leave:2,employee_approvals:2,pending_letters:2,unpaid_payroll:1,payroll_approvals:1,other_approvals:2,probation_upcoming:2,retirement_upcoming:2,training_upcoming:1,appraisal_upcoming:2});
 for(const item of r.issues){
  const list=await loadDashboardIssueRecords(db,item.key,page,{user:adminUser(),now});
  assert.equal(list.total,item.count,item.key);assert.equal(list.items.length,item.count,item.key);
  assert.equal(new Set(list.items.map(x=>x.id)).size,list.total,item.key+' duplicate');
 }
});
test('scope intersects dashboard and module permissions, scoped approvals and course counts cannot leak',async()=>{
 const r=await summary(scopeUser),n=counts(r);
 assert.equal(n.incomplete_attendance,1);assert.equal(n.pending_leave,1);assert.equal(n.pending_letters,1);assert.equal(n.employee_approvals,1);assert.equal(n.payroll_approvals,0);assert.equal(n.other_approvals,1);assert.equal(n.training_upcoming,1);assert.equal(n.appraisal_upcoming,1);assert.equal(n.unpaid_payroll,0);
 for(const item of r.issues){const list=await loadDashboardIssueRecords(db,item.key,page,{user:scopeUser,now});assert.equal(list.total,item.count);assert.ok(!list.items.some(row=>row.employeeId===b.id));}
 assert.equal(counts(await summary(viewer)).pending_leave,1);
 const mixed=counts(await summary(other));assert.equal(mixed.pending_leave,0);assert.equal(mixed.probation_ended,0);assert.equal(mixed.pending_letters,undefined);
 await assert.rejects(loadDashboardIssueRecords(db,'pending_letters',page,{user:other,now}),e=>e.status===403);
});
test('API is authorized and detail pagination matches the live aggregate',async()=>{
 const r=await admin.get('/api/dashboard/issues');assert.equal(r.status,200,JSON.stringify(r.body));
 const detail=await admin.get('/api/dashboard/issues/pending_leave?pageSize=1&page=2');assert.equal(detail.status,200,JSON.stringify(detail.body));assert.equal(detail.body.total,2);assert.equal(detail.body.items.length,1);
 assert.equal((await admin.get('/api/dashboard/issues/not_an_issue')).status,404);
 assert.equal((await plain.get('/api/dashboard/issues')).status,403);
 assert.equal((await plain.get('/api/dashboard/issues/pending_leave')).status,403);
 // Grant a real department-limited role, not just an in-memory permission fixture.
 const activities=['dashboard.read','leave.read'];
 const role=(await q("INSERT INTO custom_access_roles(name,activities,permissions,created_by,updated_by) VALUES('Dashboard leave viewer',$1,$1,$2,$2) RETURNING id",[activities,root])).rows[0].id;
 await q("INSERT INTO custom_access_grants(user_id,role_id,scope_type,department_ids,granted_by) VALUES($1,$2,'departments',$3,$4)",[d.userId,role,[deptA],root]);
 const scoped=await signIn(app,{username:d.username,password});
 const restricted=await scoped.get('/api/dashboard/issues');assert.equal(restricted.status,200,JSON.stringify(restricted.body));assert.equal(counts(restricted.body).pending_leave,1);assert.equal(counts(restricted.body).pending_letters,undefined);
 const restrictedDetail=await scoped.get('/api/dashboard/issues/pending_leave');assert.equal(restrictedDetail.status,200);assert.deepEqual(restrictedDetail.body.items.map(r=>r.employeeId),[a.id]);
 assert.equal((await scoped.get('/api/dashboard/issues/pending_letters')).status,403);
 await q("UPDATE retirement_settings SET retirement_age=NULL WHERE id=1");const unset=counts(await summary(adminUser()));assert.equal(unset.retirement_reached,null);assert.equal(unset.retirement_upcoming,null);
});
