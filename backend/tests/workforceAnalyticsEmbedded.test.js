import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/workforce_analytics';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{hashPassword}=await import('../src/services/password.js'),{signIn}=await import('./hrClient.js');
const {companyDate}=await import('../src/services/attendance.js');
const {workforceRange}=await import('../src/services/workforceAnalytics.js');
const password='password-123',base='/api/reports/analytics/',range='?fromMonth=2025-03&toMonth=2025-04&comparison=previous_period';
let admin,viewer,reader,plain,root,shift,depA,depB,employeeA,employeeB,departed,legacy,suspended,vacancyA,vacancyB,hash;
const expect=async(response,status=200)=>{const res=await response;assert.equal(res.status,status,JSON.stringify(res.body));return res.body;};
async function employee(name,department,{start='2020-01-01',gender='male',birth='1990-01-01',status='active',kind=null,type='full_time'}={}){
  const user=(await q("INSERT INTO users(username,full_name,password_hash,role,is_active) VALUES($1,$1,$2,'employee',$3) RETURNING id",[name,hash,status==='active'])).rows[0].id;
  const id=(await q(`INSERT INTO employees(employee_code,user_id,start_date,shift_id,department_id,gender,date_of_birth,field_of_study,status,inactive_kind,employment_type)
    VALUES($1,$2,$3,$4,$5,$6,$7,'Test',$8,$9,$10) RETURNING id`,[name,user,start,shift,department,gender,birth,status,kind,type])).rows[0].id;
  return {id:Number(id),userId:Number(user),name};
}
async function grant(person,name,activity,scopeType,ids=[]){
  const role=await expect(admin.post('/api/custom-access/roles').send({name,activities:[activity]}),201);
  return expect(admin.post('/api/custom-access/employees/'+person.id+'/custom-grants').send({roleId:role.id,scopeType,departmentIds:scopeType==='departments'?ids:[],employeeIds:scopeType==='employees'?ids:[]}),201);
}
async function auditExit(person,action,from,to,date){
  await q(`INSERT INTO audit_logs(occurred_at,actor_user_id,action,entity_type,entity_id,details)
    VALUES($1,$2,$3,'employee',$4,$5::jsonb)`,[date,root,action,String(person.id),JSON.stringify({changes:{inactiveKind:{from,to}}})]);
}
async function progress(person,kind,date){
  await q(`INSERT INTO employee_progress(employee_id,kind,from_assignment,to_assignment,reason,salary_applied,recorded_by_user_id,recorded_at)
    VALUES($1,$2,'{}'::jsonb,'{}'::jsonb,'Test fixture',false,$3,$4)`,[person.id,kind,root,date]);
}
async function vacancy(department,title){
  const pos=(await q('INSERT INTO positions(department_id,name) VALUES($1,$2) RETURNING id',[department,title])).rows[0].id;
  return Number((await q("INSERT INTO internal_vacancies(title,department_id,position_id,closing_on,status,published_at,created_by_user_id) VALUES($1,$2,$3,'2025-06-01','closed','2025-01-01',$4) RETURNING id",[title,department,pos,root])).rows[0].id);
}
async function application(person,id,status,date){
  await q(`INSERT INTO vacancy_applications(employee_id,vacancy_id,profile_snapshot,status,applied_at,reviewed_by_user_id,reviewed_at)
    VALUES($1,$2,'{}'::jsonb,$3,$4,$5,$6)`,[person.id,id,status,date,status==='applied'?null:root,status==='applied'?null:'2025-06-01']);
}
before(async()=>{
  const dir=new URL('../../database/migrations/',import.meta.url);
  for(const f of(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
  root=(await seedAdmin({username:'root',password})).id;
  admin=await signIn(app,{username:'root',password});hash=await hashPassword(password);
  shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
  depA=Number((await q("INSERT INTO departments(name) VALUES('Operations') RETURNING id")).rows[0].id);
  depB=Number((await q("INSERT INTO departments(name) VALUES('Finance') RETURNING id")).rows[0].id);
  const manager=await employee('analytics.manager',depA),readOnly=await employee('analytics.reader',depA);
  employeeA=await employee('new.operations',depA,{start:'2025-03-01',gender:'female',birth:'2000-01-01',type:'contract'});
  departed=await employee('departed.operations',depA,{status:'inactive',kind:'resigned',start:'2025-02-01'});
  legacy=await employee('legacy.operations',depA,{status:'inactive',gender:null,birth:null});
  suspended=await employee('suspended.operations',depA,{status:'inactive',kind:'suspended'});
  employeeB=await employee('new.finance',depB,{start:'2025-03-01',gender:null,birth:null,type:'part_time'});
  plain=await signIn(app,{username:employeeB.name,password});
  viewer=await signIn(app,{username:manager.name,password});
  reader=await signIn(app,{username:readOnly.name,password});
  await grant(manager,'Workforce unrestricted snapshot','employees.read','all');
  await grant(manager,'Workforce status scope','employees.status.manage','departments',[depA]);
  await grant(manager,'Workforce progress scope','employees.progress.read','departments',[depB]);
  await grant(manager,'Workforce recruitment scope','vacancies.review','departments',[depA]);
  await grant(readOnly,'Workforce individual read','employees.read','employees',[employeeA.id]);
  await auditExit(departed,'employee.terminate',null,'terminated','2025-03-10T12:00:00Z');
  await auditExit(departed,'employee.resign','terminated','resigned','2025-03-11T12:00:00Z'); // reclassification only
  await auditExit(departed,'employee.resign',null,'resigned','2025-04-02T12:00:00Z'); // after reactivation
  await auditExit(suspended,'employee.suspend',null,'suspended','2025-03-11T12:00:00Z');
  await auditExit(legacy,'employee.deactivate',null,null,'2025-03-11T12:00:00Z');
  await auditExit(employeeB,'employee.terminate',null,'terminated','2025-03-11T12:00:00Z');
  await progress(employeeA,'promotion','2025-03-15T12:00:00Z');
  // 21:30 UTC is March 1 in Addis Ababa under the company timezone.
  await progress(employeeB,'lateral_transfer','2025-02-28T21:30:00Z');
  await progress(employeeB,'demotion','2025-04-05T12:00:00Z');
  await progress(employeeB,'promotion','2025-02-10T12:00:00Z');
  vacancyA=await vacancy(depA,'Operations role');vacancyB=await vacancy(depB,'Finance role');
  await application(employeeA,vacancyB,'selected','2025-03-10T12:00:00Z');
  await application(departed,vacancyA,'rejected','2025-04-02T12:00:00Z');
  await application(employeeA,vacancyA,'shortlisted','2025-02-05T12:00:00Z');
  await application(employeeB,vacancyA,'applied','2025-03-10T12:00:00Z');
});
after(()=>db.close());

test('workforce catalog and lookups preserve independent activities and employee scopes',async()=>{
  const ids=(await expect(viewer.get('/api/reports'))).analytics.map(row=>row.id);
  assert.deepEqual(ids,['workforce-overview','workforce-turnover','workforce-progress','workforce-recruitment']);
  assert.deepEqual((await expect(reader.get('/api/reports'))).analytics.map(row=>row.id),['workforce-overview']);
  assert.deepEqual((await expect(plain.get('/api/reports'))).analytics,[]);
  for(const [id,departments] of [['workforce-overview',[depB,depA]],['workforce-turnover',[depA]],['workforce-progress',[depB]],['workforce-recruitment',[depA]]]){
    const lookups=await expect(viewer.get(base+id+'/lookups'));
    assert.deepEqual(lookups.departments.map(d=>d.id),departments);
    await expect(plain.get(base+id+'/lookups'),403);
    await expect(plain.get(base+id+(id==='workforce-overview'?'':range)),403);
    if(id!=='workforce-overview'){
      await expect(reader.get(base+id+'/lookups'),403);await expect(reader.get(base+id+range),403);
    }
  }
});
test('current workforce counts reconcile, demographic buckets cover active staff only and scope filters do not widen',async()=>{
  const data=await expect(viewer.get(base+'workforce-overview'));
  assert.equal(data.current.registered,7);assert.equal(data.current.active,4);
  assert.equal(data.current.resigned,1);assert.equal(data.current.suspended,1);assert.equal(data.current.unclassified,1);
  assert.equal(data.gender.female,1);assert.equal(data.gender.unrecorded,1);
  for(const key of ['gender','employment','age','tenure'])assert.equal(Object.values(data[key]).reduce((a,b)=>a+b,0),data.current.active);
  assert.equal(data.employment.contract,1);assert.equal(data.age.unrecorded,1);
  const a=await expect(reader.get(base+'workforce-overview'));
  assert.equal(a.current.registered,1);assert.equal(a.current.active,1);assert.deepEqual(a.departments.map(d=>d.departmentId),[depA]);
  assert.equal((await expect(reader.get(base+'workforce-overview?departmentId='+depB))).current.registered,0);
  assert.ok(!JSON.stringify(data).includes('new.operations'));assert.ok(!JSON.stringify(data).includes('2000-01-01'));
});
test('departure events, hires and comparisons exclude suspensions, reclassifications and out-of-scope employees',async()=>{
  const data=await expect(viewer.get(base+'workforce-turnover'+range));
  assert.deepEqual(data.current,{hires:1,terminated:1,resigned:1,total:3,departures:2});
  assert.equal(data.comparison.hires,1);assert.equal(data.comparison.departures,0);
  assert.deepEqual(data.comparisonRange,{fromMonth:'2025-01',toMonth:'2025-02'});
  assert.deepEqual(data.trend.map(r=>[r.month,r.totals.departures]),[['2025-03',1],['2025-04',1]]);
  assert.deepEqual(data.items.map(d=>d.departmentId),[depA]);
  const empty=await expect(viewer.get(base+'workforce-turnover'+range+'&departmentId='+depB));
  assert.equal(empty.current.total,0);assert.deepEqual(empty.trend.map(r=>r.totals.total),[0,0]);
  const all=await expect(admin.get(base+'workforce-turnover'+range));assert.equal(all.current.departures,3);
  // Verify the live employee status action creates the precise audited transition consumed by BI.
  const now=companyDate().slice(0,7);
  await expect(admin.post('/api/employees/'+employeeA.id+'/terminate').send({reason:'Test recorded transition'}));
  const actual=await expect(viewer.get(base+'workforce-turnover?fromMonth='+now+'&toMonth='+now+'&comparison=none'));
  assert.equal(actual.current.terminated,1);
});
test('career progress counts actual records, scopes by current department and uses company calendar',async()=>{
  const data=await expect(viewer.get(base+'workforce-progress'+range));
  assert.deepEqual(data.current,{promotion:0,demotion:1,lateral_transfer:1,total:2});
  assert.equal(data.comparison.promotion,1);
  assert.deepEqual(data.trend.map(r=>r.totals.lateral_transfer),[1,0]);
  assert.deepEqual(data.items.map(d=>d.departmentId),[depB]);
  assert.equal((await expect(admin.get(base+'workforce-progress'+range))).current.total,3);
  const previousOnly=await expect(viewer.get(base+'workforce-progress?fromMonth=2025-05&toMonth=2025-06&comparison=previous_period'));
  assert.equal(previousOnly.current.total,0);assert.equal(previousOnly.items[0].total,0);
  assert.equal(previousOnly.items[0].comparison.total,2);
  assert.equal((await expect(viewer.get(base+'workforce-progress'+range+'&departmentId='+depA))).current.total,0);
});
test('recruitment cohorts use current application outcomes and applicant scope, not vacancy department',async()=>{
  const data=await expect(viewer.get(base+'workforce-recruitment'+range));
  assert.deepEqual(data.current,{applied:0,shortlisted:0,selected:1,rejected:1,total:2,vacancies:2});
  assert.equal(data.comparison.shortlisted,1);
  assert.deepEqual(data.items.map(r=>r.vacancyId).sort(),[vacancyA,vacancyB].sort());
  assert.ok(data.items.some(r=>r.departmentName==='Finance'&&r.selected===1));
  assert.equal((await expect(viewer.get(base+'workforce-recruitment'+range+'&departmentId='+depB))).current.total,0);
  assert.equal((await expect(admin.get(base+'workforce-recruitment'+range))).current.total,3);
  assert.ok(!JSON.stringify(data).includes(employeeA.name));
});
test('date ranges enforce maximum length, future months, comparison enum and exact year offsets',async()=>{
  for(const query of ['?fromMonth=2020-01&toMonth=2025-01','?fromMonth=2025-04&toMonth=2025-03','?fromMonth=9999-01&toMonth=9999-01',range.replace('previous_period','unknown')])
    await expect(viewer.get(base+'workforce-progress'+query),400);
  const result=workforceRange({fromMonth:'2025-11',toMonth:'2026-02',comparison:'previous_year'},'2026-12-22');
  assert.deepEqual(result.compare,{fromMonth:'2024-11',toMonth:'2025-02'});
});
