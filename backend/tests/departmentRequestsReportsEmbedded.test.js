import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import ExcelJS from 'exceljs';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/department_requests_reports_test';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {companyDate}=await import('../src/services/attendance.js'),{shiftMonth}=await import('../../shared/analyticsPeriods.mjs');
const {buildRequestAnalytics}=await import('../src/services/departmentRequestReports.js');
const {default:request}=await import('supertest');
const password='Synthetic-requests-report-456',base='/api/requests',reports='/api/reports/',audit='/api/audit-history';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const binary=async(client,path)=>{
 const r=await client.get(path).buffer(true).parse((stream,done)=>{const chunks=[];stream.on('data',c=>chunks.push(c));stream.on('end',()=>done(null,Buffer.concat(chunks)));stream.on('error',done);});
 assert.equal(r.status,200,r.body.toString());return r.body;
};
const date=companyDate(),month=date.slice(0,7),prev=shiftMonth(month,-1),period='?fromMonth='+month+'&toMonth='+month+'&comparison=previous_period';
let admin,owner,officer,reader,other,disjoint,selected,typesOnly,officerEmployee,depA,depB,depC,grant,type,typeOutside,completed,overdue,rejected,cancelled,outside,previous,noDue;
const auditPath=type=>audit+'?area='+type+'&pageSize=100';
const register=(client,params='')=>reply(client.get(reports+'requests-register/preview'+params));
const analytics=(client,params=period)=>reply(client.get(reports+'analytics/requests-intelligence'+params));
const change=(client,r,action,note='')=>reply(client.post(base+'/inbox/'+r.id+'/'+action).send({version:r.version,note}));
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 await seedAdmin({username:'root',password});admin=await signIn(app,{username:'root',password});
 const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Reports QA','08:00','17:00') RETURNING id")).rows[0].id;
 depA=await reply(admin.post('/api/departments').send({name:'QA Origin'}),201);depB=await reply(admin.post('/api/departments').send({name:'QA Receiving'}),201);
 depC=await reply(admin.post('/api/departments').send({name:'QA Restricted'}),201);
 const person=async(n,departmentId)=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'reportreq'+n,employeeCode:'RQR-'+n,fullName:'Synthetic report requester '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId}),201);
 const people=[];for(let i=1;i<=7;i++)people.push(await person(i,i===4?depC.id:depA.id));
 const [ownerEmployee,handler,viewer,otherEmployee,disjointEmployee,selectedEmployee,typeEmployee]=people;
 officerEmployee=handler;
 for(const e of people)await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 const role=(name,activities)=>reply(admin.post('/api/custom-access/roles').send({name,activities}),201);
 const manage=await role('Request report and audit',['requests.inbox.manage','requests.types.manage','audit.hr']);
 const read=await role('Request reports viewer',['requests.inbox.read']);
 const auditRole=await role('Request audit only',['audit.hr']);
 const typeRole=await role('Type management audit',['requests.types.manage','audit.finance']);
 const grantRole=(e,r,scopeType,departmentIds=[],employeeIds=[])=>reply(admin.post('/api/custom-access/employees/'+e.id+'/custom-grants').send({roleId:r.id,scopeType,departmentIds,employeeIds}),201);
 grant=await grantRole(handler,manage,'departments',[depB.id]);await grantRole(viewer,read,'departments',[depB.id]);
 await grantRole(disjointEmployee,read,'departments',[depB.id]);await grantRole(disjointEmployee,auditRole,'departments',[depC.id]);
 await grantRole(selectedEmployee,read,'departments',[depB.id]);await grantRole(selectedEmployee,auditRole,'employees',[],[ownerEmployee.id]);
 await grantRole(typeEmployee,typeRole,'departments',[depB.id]);
 const login=e=>signIn(app,{username:e.username,password});
 [owner,officer,reader,other,disjoint,selected,typesOnly]=await Promise.all(people.map(login));
 type=await reply(officer.post(base+'/types').send({departmentId:depB.id,name:'Visible service',description:'Secret catalog text'}),201);
 typeOutside=await reply(admin.post(base+'/types').send({departmentId:depC.id,name:'Restricted service',description:'Other catalog text'}),201);
 const submit=(c,department,type,priority='normal',due=null)=>reply(c.post(base).send({departmentId:department.id,requestTypeId:type?.id??null,requestTypeVersion:type?.version??null,subject:'Secret subject',description:'Private report description',priority,requiredBy:due}),201);
 completed=await submit(owner,depB,type,'high',date);overdue=await submit(owner,depB,type,'urgent',date);
 rejected=await submit(owner,depB,type,'normal');cancelled=await submit(owner,depB,null,'low');
 noDue=await submit(owner,depB,null);previous=await submit(owner,depB,null);outside=await submit(other,depC,typeOutside,'urgent');
 const accepted=await change(officer,completed,'accept','Secret processing note');
 const started=await change(officer,accepted,'start');
 completed=await change(officer,started,'complete');
 rejected=await change(officer,rejected,'reject','Secret rejection note');
 await reply(owner.post(base+'/'+cancelled.id+'/cancel').send({version:1,reason:'Secret reason'}));
 await reply(owner.post(base+'/'+overdue.id+'/comments').send({comment:'Secret comment'}),201);
 // Synthetic dates only. Keep real application writes and saved histories;
 // adjust seed timestamps with guards temporarily disabled to exercise exact
 // elapsed durations, a previous submission cohort and company date boundaries.
 await db.exec("ALTER TABLE department_requests DISABLE TRIGGER department_requests_guard; ALTER TABLE department_requests DISABLE TRIGGER department_requests_history; ALTER TABLE department_request_events DISABLE TRIGGER department_request_events_immutable;");
 const currentStart=month+'-01 00:00:00+03';
 try{
  await q("UPDATE department_requests SET created_at=$2::timestamptz WHERE id=ANY($1::bigint[])",[[completed.id,overdue.id,rejected.id,cancelled.id,noDue.id,outside.id],currentStart]);
  await q("UPDATE department_requests SET required_by=($2::date-1) WHERE id=$1",[overdue.id,date]);
  await q("UPDATE department_requests SET created_at=$2::timestamptz WHERE id=$1",[previous.id,prev+'-01 00:00:00+03']);
  await q("UPDATE department_request_events SET occurred_at=$2::timestamptz + (CASE request_version WHEN 1 THEN interval '0 hours' WHEN 2 THEN interval '2 hours' WHEN 3 THEN interval '3 hours' ELSE interval '10 hours' END) WHERE request_id=$1",[completed.id,currentStart]);
  await q("UPDATE department_request_events SET occurred_at=$2::timestamptz + (CASE request_version WHEN 1 THEN interval '0 hours' ELSE interval '6 hours' END) WHERE request_id=$1",[rejected.id,currentStart]);
 }finally{
  await db.exec("ALTER TABLE department_requests ENABLE TRIGGER department_requests_guard; ALTER TABLE department_requests ENABLE TRIGGER department_requests_history; ALTER TABLE department_request_events ENABLE TRIGGER department_request_events_immutable;");
 }
});
after(()=>db.close());

test('report catalog, lookups and register use only receiving-department scope',async()=>{
 for(const c of [owner,other,typesOnly]){
  const catalog=await reply(c.get(reports));
  assert.ok(!catalog.items.some(r=>r.id==='requests-register'));assert.ok(!catalog.analytics.some(r=>r.id==='requests-intelligence'));
  for(const path of ['requests-lookups','requests-register/preview','requests-register/export.xlsx','analytics/requests-intelligence'+period,'analytics/requests-intelligence/lookups'])await reply(c.get(reports+path),403);
 }
 const catalog=await reply(reader.get(reports));assert.ok(catalog.items.some(r=>r.id==='requests-register'));assert.ok(catalog.analytics.some(r=>r.id==='requests-intelligence'));
 for(const path of ['requests-lookups','analytics/requests-intelligence/lookups']){
  const lookup=await reply(reader.get(reports+path));assert.deepEqual(lookup.departments.map(r=>r.id),[depB.id]);
 }
 const all=await register(reader,'?pageSize=1');assert.equal(all.total,6);assert.equal(all.items.length,1);
 const metrics=Object.fromEntries(all.summaryMetrics.map(r=>[r.label,r.value]));
 assert.equal(metrics.Requests,'6');assert.equal(metrics['Open requests'],'3');assert.equal(metrics['Overdue open requests'],'1');
 assert.equal(metrics['Average first decision (hours)'],'4');assert.equal(metrics['Average completion (hours)'],'10');
 const exact=await register(reader,'?search='+completed.requestCode);assert.equal(exact.total,1);
 assert.equal(exact.items[0].decisionHours,2);assert.equal(exact.items[0].completionHours,10);
 assert.equal(exact.items[0].sourceDepartment,depA.code+' · '+depA.name);
 assert.equal(exact.items[0].receivingDepartment,depB.code+' · '+depB.name);
 assert.ok(!JSON.stringify(exact).includes('Secret'));
 const overdueResult=await register(reader,'?overdueOnly=true');assert.equal(overdueResult.total,1);assert.equal(overdueResult.items[0].id,overdue.id);
 assert.equal((await register(reader,'?priority=urgent')).total,1);
 assert.equal((await register(reader,'?departmentId='+depC.id)).total,0);
 assert.equal((await register(reader,'?search=RQR-4')).total,0);
 assert.equal((await register(admin)).total,7);
 assert.equal((await register(reader,'?from='+month+'-01&to='+month+'-01')).total,5);
 await reply(reader.get(reports+'requests-register/preview?from='+date+'&to='+prev+'-01'),400);
});

test('BI cohort totals, weighted durations, comparison and filter drill reconcile with requested records',async()=>{
 const r=await analytics(reader);assert.equal(r.current.total,5);assert.equal(r.current.open,2);assert.equal(r.current.overdue,1);
 assert.equal(r.current.completed,1);assert.equal(r.current.rejected,1);assert.equal(r.current.cancelled,1);
 assert.equal(r.current.averageResponseHours,4);assert.equal(r.current.averageCompletionHours,10);assert.equal(r.current.completionRate,20);
 assert.equal(r.comparison.total,1);assert.equal(r.comparison.averageResponseHours,null);
 assert.equal(r.trend[0].totals.total,5);assert.equal(r.departments[0].departmentId,depB.id);
 assert.equal(r.departments[0].averageResponseHours,4);assert.equal(r.types.reduce((n,x)=>n+x.total,0),5);assert.equal(r.priorities.reduce((n,x)=>n+x.total,0),5);
 assert.ok(!JSON.stringify(r).includes(typeOutside.name));
 const completedOnly=await analytics(reader,period+'&status=completed');assert.equal(completedOnly.current.total,1);assert.equal(completedOnly.current.averageResponseHours,2);
 const forbidden=await analytics(reader,period+'&departmentId='+depC.id);assert.equal(forbidden.current.total,0);assert.equal(forbidden.current.averageResponseHours,null);assert.equal(forbidden.departments.length,0);
 await reply(reader.get(reports+'analytics/requests-intelligence?fromMonth='+month+'&toMonth='+shiftMonth(month,1)),400);
 // Weighted calculation: three decisions at 2h and one at 10h is 4h, not 6h.
 const synthetic=buildRequestAnalytics([
  {month,department_id:1,current_department:'A',request_type_name:'X',priority:'normal',status:'completed',total:3,open:0,overdue:0,decisions:3,decision_seconds:21600,completions:3,completion_seconds:43200},
  {month,department_id:2,current_department:'B',request_type_name:'X',priority:'high',status:'rejected',total:1,open:0,overdue:0,decisions:1,decision_seconds:36000,completions:0,completion_seconds:0}
 ],{fromMonth:month,toMonth:month,comparison:'none'},date);
 assert.equal(synthetic.current.averageResponseHours,4);assert.equal(synthetic.current.averageCompletionHours,4);
 assert.deepEqual(synthetic.types.map(({departmentName,requestTypeName})=>[departmentName,requestTypeName]),[['A','X'],['B','X']]);
});

test('exports preserve full filtered results, accurate units and omit private content; saved views recheck scope',async()=>{
 const params={fromMonth:month,toMonth:month,comparison:'none',departmentId:depB.id,priority:'urgent'};
 await reply(reader.post(reports+'analytics/views').send({name:'Outside scope',analysisId:'requests-intelligence',filters:{...params,departmentId:depC.id}}),400);
 const view=await reply(reader.post(reports+'analytics/views').send({name:'Receiving department',analysisId:'requests-intelligence',filters:params}),201);
 assert.equal(view.filters.departmentId,depB.id);
 const book=new ExcelJS.Workbook();await book.xlsx.load(await binary(reader,reports+'requests-register/export.xlsx?pageSize=1'));
 const sheet=book.getWorksheet('Requests');assert.equal(sheet.rowCount,10);
 const content=JSON.stringify(sheet.getSheetValues());assert.ok(content.includes(completed.requestCode));assert.ok(!content.includes(outside.requestCode));assert.ok(!content.includes('Secret'));
 const flow=new ExcelJS.Workbook();await flow.xlsx.load(await binary(officer,reports+'analytics/requests-intelligence/export.xlsx'+period));
 const values=flow.getWorksheet('Analytics data').getSheetValues().slice(2).map(r=>r.slice(1));
 const metric=key=>values.find(r=>r[1]==='Overview'&&r[2]==='Current'&&r[4]===key);
 assert.equal(metric('Average first decision')?.[5],4);assert.equal(metric('Average first decision')?.[6],'Hours');
 assert.equal(metric('Completion share')?.[5],20);assert.equal(metric('Completion share')?.[6],'%');
 assert.ok(values.some(r=>r[1]==='Priority'&&r[2]==='Urgent'));assert.ok(!JSON.stringify(values).includes(typeOutside.name));
 for(const path of ['requests-register/export.pdf','analytics/requests-intelligence/export.pdf'+period]){
  const pdf=await binary(officer,reports+path);assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
  const text=spawnSync('pdftotext',['-layout','-','-'],{input:pdf,encoding:'utf8'});
  if(!text.error){assert.equal(text.status,0,text.stderr);assert.ok(!text.stdout.includes('Secret')&&!text.stdout.includes(typeOutside.name));}
 }
});

test('audit bar, individual history and generic audit report intersect receiving read/type permission with audit scope',async()=>{
 for(const c of [owner,reader,disjoint,selected]){
  await reply(c.get(auditPath('requests')),403);
  await reply(c.get(audit+'/department_request/'+completed.id),403);
 }
 const scoped=await reply(officer.get(auditPath('requests')));
 assert.ok(scoped.items.some(r=>r.type==='department_request'&&r.recordId===String(completed.id)&&r.action==='department_request.complete'));
 assert.ok(scoped.items.some(r=>r.type==='department_request'&&r.action==='department_request.comment'));
 assert.ok(scoped.items.some(r=>r.type==='department_request_type'&&r.recordId===String(type.id)));
 assert.ok(!scoped.items.some(r=>r.type==='department_request'&&r.recordId===String(outside.id)));
 assert.ok(!scoped.items.some(r=>r.type==='department_request_type'&&r.recordId===String(typeOutside.id)));
 assert.ok(scoped.items.some(r=>r.type==='report'&&r.recordId==='requests-intelligence'));
 assert.ok(!JSON.stringify(scoped).includes('Secret'));assert.equal(scoped.summary.approved,null);
 const history=await reply(officer.get(audit+'/department_request/'+completed.id));assert.equal(history.total,4);assert.ok(history.items.some(r=>r.action==='department_request.complete'));assert.ok(!JSON.stringify(history).includes('Secret'));
 await reply(officer.get(audit+'/department_request/'+outside.id),404);await reply(officer.get(audit+'/department_request_type/'+typeOutside.id),404);
 const ownType=await reply(typesOnly.get(auditPath('requests')));assert.ok(ownType.items.length>0&&ownType.items.every(r=>r.type==='department_request_type'));
 await reply(typesOnly.get(audit+'/department_request/'+completed.id),403);
 const auditReport=await reply(officer.get(reports+'audit-change-history/preview?area=requests&pageSize=100'));
 assert.ok(auditReport.items.some(r=>r.action==='department_request.complete'));assert.ok(!JSON.stringify(auditReport).includes('Secret'));
 const all=await reply(admin.get(auditPath('all')));assert.ok(all.items.some(r=>r.type==='report'&&r.recordId==='requests-intelligence'));
 const adminRequests=await reply(admin.get(auditPath('requests')));assert.ok(adminRequests.items.some(r=>r.recordId===String(outside.id)&&r.type==='department_request'));
});

test('revoking request grants removes report, lookup, export and audit access without changing owner requests',async()=>{
 await reply(admin.post('/api/custom-access/employees/'+officerEmployee.id+'/custom-grants/'+grant.id+'/revoke').send({reason:'QA revocation'}),204);
 for(const path of ['requests-lookups','requests-register/preview','requests-register/export.pdf','analytics/requests-intelligence'+period])await reply(officer.get(reports+path),403);
 await reply(officer.get(auditPath('requests')),403);
 await reply(officer.get(audit+'/department_request/'+completed.id),403);
 assert.equal((await reply(owner.get(base+'/'+completed.id))).status,'completed');
});
