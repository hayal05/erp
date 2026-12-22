import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/operations_analytics';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{hashPassword}=await import('../src/services/password.js'),{signIn}=await import('./hrClient.js');
const {companyDate}=await import('../src/services/attendance.js');
const password='password-123',base='/api/reports/analytics/',range='?fromMonth=2025-03&toMonth=2025-04&comparison=previous_period';
let admin,viewer,reader,plain,root,shift,depA,depB,manager,a,a2,b,b2,hash,custom,unpaid,cycle1,cycle2,closedCycle,otherCycle;
const expect=async(response,status=200)=>{const res=await response;assert.equal(res.status,status,JSON.stringify(res.body));return res.body;};
async function employee(name,department){
  const user=(await q("INSERT INTO users(username,full_name,password_hash,role) VALUES($1,$1,$2,'employee') RETURNING id",[name,hash])).rows[0].id;
  const id=(await q(`INSERT INTO employees(employee_code,user_id,start_date,shift_id,department_id,gender,date_of_birth,field_of_study)
    VALUES($1,$2,'2020-01-01',$3,$4,'male','1990-01-01','Test') RETURNING id`,[name,user,shift,department])).rows[0].id;
  return {id:Number(id),userId:Number(user),name};
}
async function grant(person,name,activity,scopeType,ids){
  const role=await expect(admin.post('/api/custom-access/roles').send({name,activities:[activity]}),201);
  return expect(admin.post('/api/custom-access/employees/'+person.id+'/custom-grants').send({roleId:role.id,scopeType,departmentIds:scopeType==='departments'?ids:[],employeeIds:scopeType==='employees'?ids:[]}),201);
}
async function attendance(person,date,status,minutes=0){
  await q(`INSERT INTO attendance_records(employee_id,work_date,status,late_minutes,check_in_at)
    VALUES($1,$2,$3,$4,$5)`,[person.id,date,status,minutes,['present','late'].includes(status)?date+'T05:00:00Z':null]);
}
async function leave(person,type,start,end,days,status,label=null){
  await q(`INSERT INTO leave_requests(employee_id,leave_type_id,start_date,end_date,days,status,reason,leave_type_name,decided_at,decision_remarks)
    VALUES($1,$2,$3,$4,$5,$6,'Test leave',$7,$8,$9)`,[person.id,type,start,end,days,status,label,['approved','rejected'].includes(status)?'2025-01-01':null,status==='rejected'?'Test rejection':null]);
}
async function cycle(name,start,end,opened=true){
  return Number((await q("INSERT INTO appraisal_cycles(name,kind,starts_on,ends_on,due_on,opened_at) VALUES($1,'custom',$2,$3,$3,$4) RETURNING id",[name,start,end,opened?'2025-01-01':null])).rows[0].id);
}
async function review(person,id,status,score,label='Strong'){
  await q('INSERT INTO appraisal_assignments(cycle_id,employee_id,reviewer_id) VALUES($1,$2,$3)',[id,person.id,root]);
  if(status==='not_started')return;
  const submitted=['approved','submitted'].includes(status);
  await q(`INSERT INTO appraisal_reviews(cycle_id,employee_id,inputs,result,submitted_at,returned_at,approved_at,approved_by)
    VALUES($1,$2,'{}'::jsonb,$3::jsonb,$4,$5,$6,$7)`,[id,person.id,submitted?JSON.stringify({rating:{score,label,ratingScore:score}}):null,
    submitted?'2025-05-01':null,status==='returned'?'2025-05-01':null,status==='approved'?'2025-05-02':null,status==='approved'?root:null]);
}
async function call(title,type,people,status='closed',date='2025-03-01'){
  const id=Number((await q(`INSERT INTO training_calls(title,provider,start_on,end_on,nomination_deadline,status,published_at,training_type)
    VALUES($1,'Provider',$2,$2,$2,$3,$4,$5) RETURNING id`,[title,date,status,status==='draft'?null:'2025-01-01',type])).rows[0].id);
  for(const person of people)await q('INSERT INTO training_call_recipients(call_id,employee_id) VALUES($1,$2)',[id,person.id]);
  return id;
}
async function training(person,id,status,start,end){
  await q(`INSERT INTO training_records(call_id,employee_id,title,provider,start_on,end_on,status)
    VALUES($1,$2,'Course','Provider',$3,$4,$5)`,[id,person.id,start,end,status]);
}
before(async()=>{
  const dir=new URL('../../database/migrations/',import.meta.url);
  for(const f of(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
  root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});hash=await hashPassword(password);
  shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
  depA=Number((await q("INSERT INTO departments(name) VALUES('Operations') RETURNING id")).rows[0].id);
  depB=Number((await q("INSERT INTO departments(name) VALUES('Finance') RETURNING id")).rows[0].id);
  manager=await employee('operations.viewer',depA);a=await employee('employee.a',depA);a2=await employee('employee.a2',depA);
  b=await employee('employee.b',depB);b2=await employee('employee.b2',depB);
  viewer=await signIn(app,{username:manager.name,password});reader=await signIn(app,{username:a2.name,password});plain=await signIn(app,{username:b.name,password});
  await grant(manager,'Attendance A','attendance.read','departments',[depA]);
  await grant(manager,'Leave B','leave.read','departments',[depB]);
  await grant(manager,'Appraisal A','appraisals.read','departments',[depA]);
  await grant(manager,'Training B','training.admin_read','departments',[depB]);
  await grant(a2,'Attendance individual','attendance.read','employees',[a.id]);
  await attendance(a,'2025-03-01','present');await attendance(a,'2025-03-02','late',25);
  await attendance(a,'2025-03-03','absent');await attendance(a2,'2025-03-02','present');
  await attendance(a,'2025-03-04','on_leave');await attendance(a2,'2025-03-03','incomplete');
  await attendance(a,'2025-02-01','present');await attendance(b,'2025-03-01','late',99);
  custom=Number((await q("INSERT INTO leave_types(code,name,default_days,is_paid,has_balance) VALUES('custom_ops','Custom leave',12,true,true) RETURNING id")).rows[0].id);
  await q('INSERT INTO leave_type_defaults(leave_type_id,effective_year,default_days) VALUES($1,2025,8),($1,2026,12)',[custom]);
  unpaid=Number((await q("SELECT id FROM leave_types WHERE code='unpaid'")).rows[0].id);
  await q('INSERT INTO leave_balances(employee_id,leave_type_id,year,entitled_days,adjusted_days) VALUES($1,$2,2025,9,2)',[b.id,custom]);
  await leave(b,custom,'2025-03-31','2025-04-04',5,'approved','Old custom name');
  await leave(b2,custom,'2025-03-12','2025-03-14',3,'pending');
  await leave(b2,custom,'2025-02-03','2025-02-04',2,'approved');
  await leave(b,custom,'2025-04-15','2025-04-16',2,'pending');
  await leave(b,unpaid,'2025-03-10','2025-03-10',1,'approved');
  await leave(a,custom,'2025-03-10','2025-03-19',8,'approved');
  await leave(b,custom,'2025-04-20','2025-04-22',3,'rejected');
  cycle1=await cycle('March cycle','2025-03-01','2025-03-31');cycle2=await cycle('April cycle','2025-04-01','2025-04-30');
  closedCycle=await cycle('Unopened cycle','2025-03-01','2025-03-31',false);
  otherCycle=await cycle('Outside cycle','2025-03-01','2025-03-31');
  await review(a,cycle1,'approved',90);await review(a2,cycle1,'submitted',99,'Private draft rating');
  await review(manager,cycle2,'approved',60,'Developing');await review(a,cycle2,'draft');await review(a2,cycle2,'returned');
  await review(b,cycle1,'approved',100,'Outside rating');await review(a,closedCycle,'not_started');await review(b,otherCycle,'not_started');
  const prior=await cycle('February cycle','2025-02-01','2025-02-28');await review(a,prior,'approved',80);
  const call1=await call('Short course','short_term',[b,b2,a]),call2=await call('Medium course','medium_term',[b2],'closed','2025-04-01');
  await call('Draft course','long_term',[b],'draft');
  await training(b,call1,'completed','2025-03-01','2025-03-05');
  await training(b2,call1,'in_progress','2025-03-01','2025-03-10');
  await training(a,call1,'completed','2025-03-01','2025-03-30');
  await training(b2,call2,'not_completed','2025-04-01','2025-04-20');
  await training(b,null,'cancelled','2025-04-02','2025-04-02');
  await training(b,null,'nominated','2025-04-03','2025-04-03');
  await training(b,null,'completed','2025-02-01','2025-02-02');
});
after(()=>db.close());

test('operational catalog and lookups follow each activity separately, not broader employee scopes',async()=>{
  const catalog=(await expect(viewer.get('/api/reports'))).analytics.map(r=>r.id);
  for(const [id,dep] of [['attendance-intelligence',depA],['leave-intelligence',depB],['leave-balance-intelligence',depB],['appraisal-intelligence',depA],['training-intelligence',depB]]){
    assert.ok(catalog.includes(id));
    const lookup=await expect(viewer.get(base+id+'/lookups'));assert.deepEqual(lookup.departments.map(r=>r.id),[dep]);
    await expect(plain.get(base+id+'/lookups'),403);
    await expect(plain.get(base+id+(id==='leave-balance-intelligence'?'?year=2025':range)),403);
    if(id!=='attendance-intelligence')await expect(reader.get(base+id+'/lookups'),403);
  }
  const appraisal=await expect(viewer.get(base+'appraisal-intelligence/lookups'));
  assert.ok(appraisal.cycles.some(row=>row.id===cycle1));assert.ok(!appraisal.cycles.some(row=>row.id===closedCycle||row.id===otherCycle));
  assert.deepEqual((await expect(reader.get('/api/reports'))).analytics.map(r=>r.id),['attendance-intelligence']);
});
test('attendance uses saved dates and statuses, exact denominators, no filling or out-of-scope records',async()=>{
  const before=(await q('SELECT count(*)::int AS n FROM attendance_records')).rows[0].n;
  const data=await expect(viewer.get(base+'attendance-intelligence'+range));
  assert.deepEqual(data.current,{present:2,late:1,absent:1,on_leave:1,incomplete:1,total:6,worked:3,lateMinutes:25,punctuality:66.67,absenceShare:20,averageLateMinutes:25});
  assert.equal(data.comparison.present,1);assert.equal(data.trend[1].totals.total,0);assert.equal(data.trend[1].totals.punctuality,null);
  assert.deepEqual(data.departments.map(r=>r.departmentId),[depA]);
  assert.equal((await expect(reader.get(base+'attendance-intelligence'+range))).current.total,4);
  assert.equal((await expect(viewer.get(base+'attendance-intelligence'+range+'&departmentId='+depB))).current.total,0);
  const monthly=await expect(viewer.get('/api/reports/monthly-attendance/preview?month=2025-03&groupBy=department'));
  assert.equal(monthly.items[0].total,data.current.total);
  assert.equal((await q('SELECT count(*)::int AS n FROM attendance_records')).rows[0].n,before);
  const today=companyDate(),tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  await attendance(a,tomorrow,'on_leave');
  const current=await expect(viewer.get(base+'attendance-intelligence?fromMonth='+today.slice(0,7)+'&toMonth='+today.slice(0,7)+'&comparison=none'));
  assert.equal(current.current.on_leave,0);
});
test('leave days remain saved snapshots, cross-month starts count once and custom types retain names',async()=>{
  const data=await expect(viewer.get(base+'leave-intelligence'+range));
  assert.equal(data.current.total,5);assert.equal(data.current.approvedDays,6);assert.equal(data.current.pendingDays,5);assert.equal(data.current.rejected,1);
  assert.equal(data.comparison.approvedDays,2);assert.deepEqual(data.trend.map(r=>r.totals.approvedDays),[6,0]);
  assert.equal(data.types.find(r=>r.label==='Old custom name').approvedDays,5);
  assert.equal(data.types.find(r=>r.label==='Custom leave').pendingDays,5);
  assert.deepEqual(data.departments.map(r=>r.departmentId),[depB]);
  assert.equal((await expect(viewer.get(base+'leave-intelligence'+range+'&departmentId='+depA))).current.total,0);
});
test('annual balance analytics match report entitlement adjustments, approved/pending usage and effective-year defaults',async()=>{
  const data=await expect(viewer.get(base+'leave-balance-intelligence?year=2025'));
  const row=data.types.find(r=>r.label==='Custom leave');
  assert.equal(row.entitled,17);assert.equal(row.adjusted,2);assert.equal(row.total,19);assert.equal(row.used,7);assert.equal(row.pending,5);assert.equal(row.remaining,7);
  assert.ok(!data.types.some(r=>r.label==='Unpaid leave'));assert.deepEqual(data.departments.map(r=>r.departmentId),[depB]);
  const report=await expect(viewer.get('/api/reports/leave-balances/preview?year=2025&pageSize=100'));
  for(const key of ['total','used','pending','remaining'])assert.equal(data.current[key],report.items.filter(r=>r.total!=null).reduce((n,r)=>n+r[key],0));
  const future=await expect(viewer.get(base+'leave-balance-intelligence?year=2026'));
  assert.equal(future.types.find(r=>r.label==='Custom leave').total,24);
  const old=await expect(viewer.get(base+'leave-balance-intelligence?year=2024'));
  assert.ok(!old.types.some(r=>r.label==='Custom leave'));
});
test('appraisal analytics include only opened cycles and approved weighted scores, with cycle filter and scope',async()=>{
  const data=await expect(viewer.get(base+'appraisal-intelligence'+range));
  assert.equal(data.current.total,5);assert.equal(data.current.approved,2);assert.equal(data.current.submitted,1);
  assert.equal(data.current.averageScore,75);assert.equal(data.current.approvalRate,40);assert.equal(data.comparison.averageScore,80);
  assert.deepEqual(data.departments.map(r=>r.departmentId),[depA]);
  assert.ok(!JSON.stringify(data).includes('Private draft rating'));assert.ok(!JSON.stringify(data).includes('Outside rating'));
  const filtered=await expect(viewer.get(base+'appraisal-intelligence'+range+'&cycleId='+cycle1));
  assert.equal(filtered.current.total,2);assert.equal(filtered.current.averageScore,90);
  assert.equal((await expect(viewer.get(base+'appraisal-intelligence'+range+'&cycleId='+closedCycle))).current.total,0);
  assert.equal((await expect(viewer.get(base+'appraisal-intelligence'+range+'&departmentId='+depB))).current.total,0);
  const report=await expect(viewer.get('/api/reports/appraisal-results/preview?cycleId='+cycle1));
  assert.equal(report.items.filter(r=>r.status==='Approved').length,filtered.current.approved);
});
test('training cohorts count visible records and published targeted calls once, exclude cancelled from completion denominator',async()=>{
  const data=await expect(viewer.get(base+'training-intelligence'+range));
  assert.equal(data.current.total,5);assert.equal(data.current.completed,1);assert.equal(data.current.completedDays,5);
  assert.equal(data.current.completionRate,25);assert.equal(data.current.publishedCalls,2);
  assert.equal(data.comparison.completed,1);assert.equal(data.comparison.completedDays,2);
  assert.equal(data.types.find(r=>r.id==='short_term').total,2);assert.equal(data.types.find(r=>r.id==='unrecorded').total,2);
  assert.deepEqual(data.departments.map(r=>r.departmentId),[depB]);
  assert.equal((await expect(viewer.get(base+'training-intelligence'+range+'&departmentId='+depA))).current.total,0);
  assert.equal((await expect(admin.get(base+'training-intelligence'+range))).current.publishedCalls,2);
  assert.ok(!JSON.stringify(data).includes('employee.b'));
});
test('ranges and annual years are validated while scheduled operational cohorts may include future months',async()=>{
  for(const id of ['attendance-intelligence','leave-intelligence','appraisal-intelligence','training-intelligence']){
    await expect(viewer.get(base+id+'?fromMonth=2020-01&toMonth=2025-01'),400);
    await expect(viewer.get(base+id+'?fromMonth=2025-04&toMonth=2025-03'),400);
  }
  await expect(viewer.get(base+'attendance-intelligence?fromMonth=2099-01&toMonth=2099-01'),400);
  const future=await expect(viewer.get(base+'training-intelligence?fromMonth=2099-01&toMonth=2099-01&comparison=none'));
  assert.equal(future.current.total,0);
  await expect(viewer.get(base+'leave-balance-intelligence?year=1999'),400);
  await expect(viewer.get(base+'leave-balance-intelligence?year=2101'),400);
});

test('BI saved views are private, revalidate supported filters and respect permission changes',async()=>{
  const path=base+'views',filters={fromMonth:'2025-03',toMonth:'2025-04',comparison:'previous_period',departmentId:depA};
  const payload={name:'Monthly attendance',analysisId:'attendance-intelligence',filters};
  const saved=await expect(viewer.post(path).send(payload),201);
  assert.deepEqual(saved.filters,filters);assert.equal(saved.available,true);
  assert.deepEqual((await expect(admin.get(path))).items,[]);
  assert.deepEqual((await expect(reader.get(path))).items,[]);
  assert.equal((await expect(viewer.get(path))).items[0].id,saved.id);
  await expect(plain.get(path),403);
  await expect(plain.post(path).send(payload),403);
  await expect(reader.put(path+'/'+saved.id).send(payload),404);
  await expect(admin.delete(path+'/'+saved.id),404);
  await expect(viewer.post(path).send({...payload,name:' monthly ATTENDANCE '}),409);
  await expect(viewer.post(path).send({...payload,name:'Outside',filters:{...filters,departmentId:depB}}),400);
  await expect(viewer.post(path).send({...payload,name:'Unexpected',filters:{...filters,unrecognized:'extra'}}),400);
  await expect(viewer.post(path).send({...payload,name:'Bad dates',filters:{...filters,fromMonth:'2027-01',toMonth:'2025-04'}}),400);
  await expect(viewer.post(path).send({...payload,name:'Unauthorized payroll',analysisId:'payroll-overview'}),403);
  const second=await expect(reader.post(path).send(payload),201);assert.notEqual(second.id,saved.id);
  const updated=await expect(viewer.put(path+'/'+saved.id).send({...payload,name:'March attendance',filters:{...filters,toMonth:'2025-03'}}));
  assert.equal(updated.name,'March attendance');assert.equal(updated.filters.toMonth,'2025-03');
  const data=await expect(viewer.get(base+'attendance-intelligence?'+new URLSearchParams(updated.filters)));
  assert.equal(data.current.total,6);
  // Limit applies per account, including concurrent requests. Existing presets
  // can be updated or deleted at the limit.
  await q(`INSERT INTO analytics_saved_views(user_id,name,analysis_id,filters)
    SELECT $1,'Saved '||n,'attendance-intelligence',$2::jsonb FROM generate_series(1,29) n`,[a2.userId,JSON.stringify(filters)]);
  await expect(reader.post(path).send({...payload,name:'31st view'}),422);
  await expect(reader.delete(path+'/'+second.id),204);
  assert.equal((await expect(reader.get(path))).items.length,29);
  await expect(reader.post(path).send({...payload,name:'Replacement'}),201);
  // Revoke attendance access while preserving the viewer's independent leave,
  // appraisal and training permissions. Previously stored filters are withheld.
  const {rows:[grant]}=await q(`SELECT g.id FROM custom_access_grants g JOIN custom_access_roles r ON r.id=g.role_id
    WHERE g.user_id=$1 AND r.name='Attendance A' AND g.revoked_at IS NULL`,[manager.userId]);
  await expect(admin.post('/api/custom-access/employees/'+manager.id+'/custom-grants/'+grant.id+'/revoke').send({reason:'Test permission removal'}),204);
  const inaccessible=(await expect(viewer.get(path))).items.find(v=>v.id===saved.id);
  assert.deepEqual(inaccessible,{id:saved.id,name:'March attendance',analysisId:'attendance-intelligence',available:false});
  await expect(viewer.get(base+'attendance-intelligence'+range),403);
  await expect(viewer.get(base+'attendance-intelligence/export.xlsx'+range),403);
  await expect(viewer.put(path+'/'+saved.id).send({...payload,analysisId:'leave-intelligence',filters:{...filters,departmentId:depB}}),403);
  await expect(viewer.delete(path+'/'+saved.id),204);
  assert.equal((await expect(viewer.get(path))).items.length,0);
});

test('BI Excel and PDF export fresh scoped aggregates, including comparison and missing values',async()=>{
  const binary=async(client,path,status=200)=>{
    const res=await client.get(path).buffer(true).parse((stream,done)=>{
      const chunks=[];stream.on('data',c=>chunks.push(c));stream.on('end',()=>done(null,Buffer.concat(chunks)));stream.on('error',done);
    });
    assert.equal(res.status,status,res.body.toString());return res;
  };
  const path=base+'attendance-intelligence',expected=await expect(reader.get(path+range));
  const res=await binary(reader,path+'/export.xlsx'+range);
  assert.match(res.headers['content-type'],/spreadsheetml/);
  assert.match(res.headers['content-disposition'],/attendance-intelligence-analytics-2025-03-to-2025-04.xlsx/);
  const ExcelJS=(await import('exceljs')).default,book=new ExcelJS.Workbook();
  await book.xlsx.load(res.body);
  const sheet=book.getWorksheet('Analytics data'),rows=sheet.getSheetValues().slice(2).map(r=>r.slice(1));
  const measure=(section,group,metric)=>rows.find(r=>r[1]===section&&r[2]===group&&r[4]===metric)?.[5];
  assert.equal(measure('Overview','Current','Total'),expected.current.total);
  assert.equal(measure('Overview','Current','Late minutes'),expected.current.lateMinutes);
  assert.equal(measure('Overview','Comparison','Total'),expected.comparison.total);
  assert.ok(rows.some(r=>r[1]==='Department'&&r[2]==='Operations'));
  assert.ok(!rows.some(r=>r[2]==='Finance'));
  assert.ok(!JSON.stringify(rows).includes('employee.a'));
  const pdf=await binary(reader,path+'/export.pdf'+range);
  assert.match(pdf.headers['content-type'],/application\/pdf/);assert.equal(pdf.body.subarray(0,5).toString(),'%PDF-');
  await expect(plain.get(path+'/export.xlsx'+range),403);
  await expect(reader.get(base+'leave-intelligence/export.pdf'+range),403);
  await expect(reader.get(path+'/export.xlsx'+range+'&datasetKey=currency:ETB'),409);
  await expect(reader.get(path+'/export.xlsx?fromMonth=2025-05&toMonth=2025-03'),400);
  const audit=await q("SELECT details FROM audit_logs WHERE action='report.export' AND entity_id='attendance-intelligence'");
  assert.ok(audit.rows.some(r=>r.details.analytics===true&&r.details.format==='xlsx'&&r.details.rowCount===rows.length));
});

test('BI read guard uses transaction-local timeout settings and releases the transaction on failure',async()=>{
  const {withAnalyticsRead}=await import('../src/services/analyticsRead.js');
  const settings=`SELECT current_setting('statement_timeout') AS statement,
    current_setting('lock_timeout') AS lock,current_setting('transaction_read_only') AS read_only,
    current_setting('transaction_isolation') AS isolation`;
  const before=(await q(settings)).rows[0];
  const inside=await withAnalyticsRead(async connection=>(await connection.query(settings)).rows[0]);
  assert.equal(inside.statement,'30s');assert.equal(inside.lock,'5s');
  assert.equal(inside.read_only,'on');assert.equal(inside.isolation,'repeatable read');
  assert.deepEqual((await q(settings)).rows[0],before);
  await assert.rejects(withAnalyticsRead(async connection=>{
    await connection.query("UPDATE departments SET name=name WHERE id=$1",[depA]);
  }),{code:'25006'});
  assert.deepEqual((await q(settings)).rows[0],before);
  await assert.rejects(withAnalyticsRead(()=>{throw Object.assign(new Error('private SQL details'),{code:'57014'});}),
    {status:503,code:'analytics_timeout'});
  assert.deepEqual((await q(settings)).rows[0],before);
  assert.equal((await withAnalyticsRead(connection=>connection.query('SELECT 1 AS n'))).rows[0].n,1);
});

test('BI indexes migrate on the complete schema and timeout response does not leak SQL details',async()=>{
  const indexes=(await q("SELECT indexname FROM pg_indexes WHERE indexname LIKE '%_analytics_idx' OR indexname='payroll_entry_items_staff_loan_entry_cover_idx'")).rows.map(r=>r.indexname);
  for(const name of ['payroll_entry_items_staff_loan_entry_cover_idx','leave_requests_start_date_analytics_idx',
    'training_records_start_on_analytics_idx','vacancy_applications_applied_at_analytics_idx',
    'payroll_settlements_payment_date_analytics_idx','audit_logs_employee_departure_analytics_idx'])assert.ok(indexes.includes(name),name);
  const connect=pool.connect;
  pool.connect=async()=>({query:async(sql,args)=>{
    if(sql.includes('set_config'))throw Object.assign(new Error('private SQL details'),{code:'57014'});
    return q(sql,args);
  },release(){}});
  try{
    const body=await expect(admin.get(base+'attendance-intelligence'+range),503);
    assert.equal(body.error.code,'analytics_timeout');
    assert.match(body.error.message,/Narrow the filters or retry/);
    assert.ok(!JSON.stringify(body).includes('private SQL details'));
  }finally{pool.connect=connect;}
});
