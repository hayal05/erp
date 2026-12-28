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
 assert.deepEqual(counts(r),{incomplete_attendance:2,missing_salary:2,probation_ended:1,retirement_reached:1,pending_leave:2,pending_vacancy_applications:0,employee_approvals:2,pending_letters:2,unpaid_payroll:1,payroll_approvals:1,other_approvals:2,probation_upcoming:2,retirement_upcoming:2,training_upcoming:1,appraisal_upcoming:2,loan_overdue:0,per_diem_returned:0,requests_overdue:0,loan_approval:0,loan_disbursement:0,loan_fund_transfer:0,per_diem_approval:0,per_diem_advance:0,per_diem_settlement:0,requests_open:0,per_diem_upcoming:0,requests_upcoming:0});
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

test('new issue categories match module lifecycles, date boundaries and intersected scopes',async()=>{
 const {companyDate}=await import('../src/services/attendance.js');
 const day=companyDate(),first=day.slice(0,7)+'-01';
 const next=new Date(first+'T00:00:00Z');next.setUTCMonth(next.getUTCMonth()+1);
 const nextMonth=next.toISOString().slice(0,10);
 const offset=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
 const asOf=offset(nextMonth,9),clock=asOf+'T12:00:00Z';
 const fetchIssues=user=>loadDashboardIssues(db,{user,now:clock});
 const detail=(key,user=adminUser())=>loadDashboardIssueRecords(db,key,page,{user,now:clock});
 const body=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
 const shift=Number((await q("SELECT id FROM shifts WHERE name='Standard'")).rows[0].id);
 const hrE=await add('issues-reviewer',deptA,{shift}),financeE=await add('issues-finance',deptA,{shift});
 for(const [e,role] of [[hrE,'hr'],[financeE,'finance']]){
  await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
 }
 const hr=await signIn(app,{username:hrE.username,password}),finance=await signIn(app,{username:financeE.username,password});
 const type=await body(admin.post('/api/staff-loans/types').send({name:'Dashboard loan'}),201);
 const loan=async(e,status,start=first)=>{
  let l=await body(admin.post('/api/staff-loans').send({employeeId:e.id,loanTypeId:type.id,purpose:'Protected loan purpose',principalMinor:30000,repaymentMonths:3,repaymentStartMonth:start}),201);
  const change=async(client,action,extra={})=>{l=await body(client.post('/api/staff-loans/'+l.id+'/'+action).send({version:l.version,...extra}));};
  if(status!=='draft')await change(admin,'submit');
  if(['approved','active','paused','repaid'].includes(status))await change(hr,'approve');
  if(['active','paused','repaid'].includes(status))await change(finance,'disburse',{paidOn:day,paymentMethod:'cash',paymentReference:'QA-'+l.id});
  if(status==='paused')await change(admin,'pause',{note:'Synthetic pause'});
  if(status==='repaid')await change(finance,'repay',{amountMinor:30000,paidOn:day,paymentMethod:'cash',paymentReference:'QA-repayment-'+l.id});
  return l;
 };
 const overdue=await loan(a,'active'),outsideOverdue=await loan(b,'active');
 const pendingLoan=await loan(a,'pending'),approvedLoan=await loan(b,'approved');
 const currentLoan=await loan(a,'active',nextMonth);
 await loan(a,'paused');await loan(a,'repaid');await loan(a,'draft');
 const rate=await body(admin.post('/api/per-diem/rates').send({travelType:'domestic',destination:'Dashboard test',dailyRateMinor:10000}),201);
 const trip=async(e,status,departure,returned)=>{
  let r=await body(admin.post('/api/per-diem').send({employeeId:e.id,rateId:rate.id,rateVersion:rate.version,purpose:'Protected travel purpose',departureDate:departure,returnDate:returned,eligibleDays:1}),201);
  const change=async(client,action,extra={})=>{r=await body(client.post('/api/per-diem/'+r.id+'/'+action).send({version:r.version,...extra}));};
  if(status!=='draft')await change(admin,'submit');
  if(['approved','reconcile','settled','advance'].includes(status))await change(hr,'approve');
  if(status==='advance')await change(finance,'pay',{amountMinor:10000,paidOn:day,paymentMethod:'cash',paymentReference:'ADV-'+r.id,confirmed:true});
  if(['reconcile','settled'].includes(status))await change(finance,'reconcile',{actualDepartureDate:departure,actualReturnDate:returned,actualEligibleDays:1,reason:'Protected reason',evidenceReference:'QA evidence'});
  if(status==='settled')await change(admin,'settle',{direction:'additional_payment',amountMinor:10000,settlementDate:day,paymentMethod:'cash',paymentReference:'FINAL-'+r.id,confirmed:true});
  return r;
 };
 const overdueTrip=await trip(a,'approved',offset(day,-3),offset(day,-2));
 const outsideTrip=await trip(b,'approved',offset(day,-3),offset(day,-2));
 const pendingTrip=await trip(a,'pending',asOf,offset(asOf,1));
 const futureTrip=await trip(b,'approved',offset(asOf,7),offset(asOf,8));
 const paidFuture=await trip(a,'advance',offset(asOf,2),offset(asOf,3));
 const pendingSettlement=await trip(a,'reconcile',offset(day,-3),offset(day,-2));
 await trip(a,'settled',offset(day,-3),offset(day,-2));
 await trip(a,'draft',asOf,asOf);
 const boundaryTrip=await trip(a,'approved',asOf,asOf);
 const beyondTrip=await trip(a,'approved',offset(asOf,8),offset(asOf,8));
 const request=async(e,dept,requiredBy,status='pending')=>{
  const {rows:[r]}=await q(`INSERT INTO department_requests(requester_user_id,department_id,subject,description,required_by,updated_by_user_id)
   VALUES($1,$2,'Protected request subject','Protected request details',$3,$1) RETURNING id`,[e.userId,dept,requiredBy]);
  if(status==='cancelled')await q("UPDATE department_requests SET status='cancelled',version=2,updated_by_user_id=$2 WHERE id=$1",[r.id,e.userId]);
  if(status==='accepted'||status==='in_progress'){
   await q("UPDATE department_requests SET status='accepted',version=2,updated_by_user_id=$2 WHERE id=$1",[r.id,root]);
   if(status==='in_progress')await q("UPDATE department_requests SET status='in_progress',version=3,updated_by_user_id=$2 WHERE id=$1",[r.id,root]);
  }
  return Number(r.id);
 };
 const overdueRequest=await request(b,deptA,offset(asOf,-1),'in_progress');
 const outsideRequest=await request(a,deptB,offset(asOf,-1));
 const dueToday=await request(b,deptA,asOf,'accepted'),dueSeven=await request(a,deptA,offset(asOf,7));
 const dueEight=await request(a,deptA,offset(asOf,8)),withoutDue=await request(a,deptA,null);
 await request(a,deptA,offset(asOf,-1),'cancelled');
 const expected={
  loan_overdue:[overdue.id,outsideOverdue.id],loan_approval:[pendingLoan.id],loan_disbursement:[approvedLoan.id],loan_fund_transfer:[],
  per_diem_returned:[overdueTrip.id,outsideTrip.id],per_diem_approval:[pendingTrip.id],
  per_diem_advance:[futureTrip.id,boundaryTrip.id,beyondTrip.id],per_diem_settlement:[pendingSettlement.id],
  per_diem_upcoming:[futureTrip.id,paidFuture.id,boundaryTrip.id],
  requests_overdue:[overdueRequest,outsideRequest],requests_open:[dueToday,dueSeven,dueEight,withoutDue],requests_upcoming:[dueToday,dueSeven],
 };
 const n=counts(await fetchIssues(adminUser()));
 for(const [key,ids] of Object.entries(expected)){
  assert.equal(n[key],ids.length,key);
  const list=await detail(key),actual=list.items.map(r=>r.recordId).sort((x,y)=>x-y);
  assert.deepEqual(actual,[...ids].sort((x,y)=>x-y),key);
  assert.ok(!JSON.stringify(list).includes('Protected'),key+' must not expose confidential content');
 }
 assert.ok(!(await detail('loan_overdue')).items.some(r=>r.recordId===currentLoan.id));
 // Employee scope applies to loan/per diem; receiving department scope
 // applies to requests, regardless of the source employee's department.
 const permissions=['dashboard.read','staff_loans.read','per_diem.read','requests.inbox.read','settlements.read'];
 const scoped={id:d.userId,role:'employee',customGrants:[{scopeType:'departments',departmentIds:[deptA],permissions}]};
 const restrictedCounts=counts(await fetchIssues(scoped));
 assert.equal(restrictedCounts.loan_overdue,1);assert.equal(restrictedCounts.loan_disbursement,0);
 assert.equal(restrictedCounts.per_diem_returned,1);assert.equal(restrictedCounts.requests_overdue,1);
 assert.equal(restrictedCounts.loan_fund_transfer,undefined);
 assert.deepEqual((await detail('requests_overdue',scoped)).items.map(r=>r.recordId),[overdueRequest]);
 assert.ok((await detail('requests_overdue',scoped)).items.every(r=>r.employeeId===null&&r.employeeCode===null));
 await assert.rejects(detail('loan_fund_transfer',scoped),e=>e.status===403);
 const disjoint={id:d.userId,role:'employee',customGrants:[
  {scopeType:'departments',departmentIds:[deptA],permissions:['dashboard.read']},
  {scopeType:'departments',departmentIds:[deptB],permissions:permissions.slice(1)}
 ]};
 for(const key of Object.keys(expected).filter(k=>k!=='loan_fund_transfer'))assert.equal(counts(await fetchIssues(disjoint))[key],0,key);
 const employeeOnly={id:d.userId,role:'employee',customGrants:[
  {scopeType:'employees',employeeIds:[b.id],permissions:['dashboard.read','staff_loans.read','per_diem.read']},
  {scopeType:'departments',departmentIds:[deptA],permissions:['requests.inbox.read']}
 ]};
 assert.equal(counts(await fetchIssues(employeeOnly)).requests_overdue,0);
 assert.equal(counts(await fetchIssues(employeeOnly)).loan_overdue,1);
 assert.equal(counts(await fetchIssues(employeeOnly)).per_diem_returned,1);
 const noInbox={id:d.userId,role:'employee',accessRoles:['hr']};
 assert.equal(counts(await fetchIssues(noInbox)).requests_overdue,undefined);
 await assert.rejects(detail('requests_overdue',noInbox),e=>e.status===403);
 // Actual HTTP endpoint only returns categories the signed-in user can read.
 const response=await admin.get('/api/dashboard/issues/loan_approval');assert.equal(response.status,200);assert.equal(response.body.items[0].recordId,pendingLoan.id);
});


test('vacancy application counts include unfinished decisions across postings, respect scopes and link to the exact candidate',async()=>{
 const key='pending_vacancy_applications';
 const scoped=(dashboardIds,reviewIds,scopeType='departments')=>({id:d.userId,role:'employee',accessRoles:[],customGrants:[
  {scopeType,[scopeType==='employees'?'employeeIds':'departmentIds']:dashboardIds,permissions:['dashboard.read']},
  {scopeType,[scopeType==='employees'?'employeeIds':'departmentIds']:reviewIds,permissions:['vacancies.review']},
 ]});
 async function posting(dept,title,status){
  const position=await admin.post(`/api/departments/${dept}/positions`).send({name:title,basicMinor:100000,allowanceMinor:0});assert.equal(position.status,201,JSON.stringify(position.body));
  return Number((await q("INSERT INTO internal_vacancies(title,department_id,position_id,closing_on,status,published_at,created_by_user_id) VALUES($1,$2,$3,'2026-12-20',$4,now(),$5) RETURNING id",[title,dept,position.body.id,status,root])).rows[0].id);
 }
 const closed=await posting(deptA,'Closed posting','closed'),open=await posting(deptB,'Open posting','open');
 async function apply(vacancy,employee,status){
  const snap={fullName:employee.employeeCode,employeeCode:employee.employeeCode,experienceSummary:'Private experience should not appear'};
  return Number((await q("INSERT INTO vacancy_applications(vacancy_id,employee_id,profile_snapshot,status,applied_at,reviewed_by_user_id,reviewed_at) VALUES($1,$2,$3::jsonb,$4,'2026-12-20T22:00:00Z',CASE WHEN $4='applied' THEN NULL ELSE $5::bigint END,CASE WHEN $4='applied' THEN NULL ELSE now() END) RETURNING id",[vacancy,employee.id,JSON.stringify(snap),status,root])).rows[0].id);
 }
 const first=await apply(closed,a,'applied'),second=await apply(open,a,'shortlisted'),outside=await apply(closed,b,'applied');
 await apply(open,c,'selected');await apply(closed,d,'rejected');
 assert.equal(counts(await summary(adminUser()))[key],3,'Each application counts, including two by the same employee and closed postings');
 const result=await loadDashboardIssueRecords(db,key,page,{user:adminUser(),now});
 assert.equal(result.total,3);assert.deepEqual(result.items.map(r=>r.recordId).sort((x,y)=>x-y),[first,second,outside]);
 assert.deepEqual(result.items.find(r=>r.recordId===first),{id:String(first),name:a.employeeCode,detail:'Closed posting',date:'2026-12-21',employeeId:a.id,employeeCode:a.employeeCode,recordId:first,vacancyId:closed,status:'applied'});
 assert.equal(result.items.find(r=>r.recordId===second).status,'shortlisted');assert.doesNotMatch(JSON.stringify(result),/Private experience/);
 const inScope=scoped([deptA],[deptA]);assert.equal(counts(await summary(inScope))[key],2);
 const local=await loadDashboardIssueRecords(db,key,page,{user:inScope,now});assert.ok(local.items.every(r=>r.employeeId===a.id));
 assert.equal(counts(await summary(scoped([deptA],[deptB])))[key],0);
 assert.equal(counts(await summary(scoped([b.id],[b.id],'employees')))[key],1);
 assert.equal(counts(await summary(scopeUser))[key],undefined,'No review permission: no counter');
 await assert.rejects(loadDashboardIssueRecords(db,key,page,{user:scopeUser,now}),e=>e.status===403);
 const live=await admin.get('/api/dashboard/issues/'+key+'?pageSize=1&page=2');assert.equal(live.status,200);assert.equal(live.body.total,3);assert.equal(live.body.items.length,1);
 const target=live.body.items[0];assert.equal((await admin.get(`/api/vacancies/${target.vacancyId}/applications/${target.recordId}`)).status,200);
 assert.equal((await plain.get('/api/dashboard/issues/'+key)).status,403);
 // Completing or rejecting a decision removes the outstanding application.
 assert.equal((await admin.patch(`/api/vacancies/${closed}/applications/${first}`).send({status:'selected',version:1})).status,200);
 assert.equal(counts(await summary(adminUser()))[key],2);
 assert.equal((await admin.patch(`/api/vacancies/${open}/applications/${second}`).send({status:'rejected',version:1})).status,200);
 assert.equal(counts(await summary(adminUser()))[key],1);
});
