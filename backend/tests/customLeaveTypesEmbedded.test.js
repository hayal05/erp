import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/custom_leave';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {fingerprint}=await import('../src/services/changeRequests.js'),{approvalPolicy}=await import('../src/services/approvalPolicy.js');
const {companyDate}=await import('../src/services/attendance.js');
const {loadAttendanceDeductions}=await import('../src/services/payrollAttendance.js');
const year=Number(companyDate().slice(0,4)),password='password-123';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
let admin,hr,employeeClient,scoped,employee,custom,annual,root,shift,dept,n=0,legacyIds=[],newType;
const createEmployee=()=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test study',username:'leavetype'+(++n),employeeCode:'LT-'+n,fullName:'Leave employee '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId:dept.id}),201);
const balance=async(id,y=year,type=annual)=>(await reply(admin.get('/api/leave-admin/balances?employeeId='+id+'&year='+y))).items.find(r=>r.leaveTypeId===type);
const types=()=>reply(admin.get('/api/leave-admin/types'));
const createType=(client,body)=>client.post('/api/leave-admin/types').send(body);
const updateType=(client,id,body)=>client.patch('/api/leave-admin/types/'+id).send(body);
const request=(id,date)=>employeeClient.post('/api/leave/requests').send({leaveTypeId:id,startDate:date,endDate:date,reason:'Family matter'});
const day=(offset=0,y=year)=>{const d=new Date(Date.UTC(y,6,1));while(d.getUTCDay()!==1)d.setUTCDate(d.getUTCDate()+1);d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);};
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url),files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 for(const f of files.filter(f=>f<'037_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 await db.exec(await fs.readFile(new URL('049_department_codes.sql',dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;admin=await signIn(app,{username:'root',password});
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 dept=await reply(admin.post('/api/departments').send({name:'Operations'}),201);
 employee=await createEmployee();custom=await createEmployee();
 annual=Number((await q("SELECT id FROM leave_types WHERE code='annual'")).rows[0].id);
 await q('INSERT INTO leave_balances(employee_id,leave_type_id,year,entitled_days,adjusted_days) VALUES($1,$2,$3,25,2),($1,$2,$3+1,26,0)',[custom.id,annual,year]);
 for(const [date,status,days] of [[day(0),'approved',1],[day(1),'pending',1],[day(0,year+1),'pending',1]]){
  const {rows:[r]}=await q("INSERT INTO leave_requests(employee_id,leave_type_id,start_date,end_date,days,reason,status,decided_at) VALUES($1,$2,$3,$3,$4,'Legacy request',$5,CASE WHEN $5='approved' THEN now() ELSE NULL END) RETURNING id",[employee.id,annual,date,days,status]);legacyIds.push(Number(r.id));
 }
 const policies=[approvalPolicy('POST','/api/leave-admin/balances'),approvalPolicy('POST','/api/payroll/periods')],old=await Promise.all(policies.map(p=>fingerprint({query:q},p)));
 await db.exec(await fs.readFile(new URL(files.find(f=>f.startsWith('037_')),dir),'utf8'));
 assert.deepEqual(await Promise.all(policies.map(p=>fingerprint({query:q},p))),old);
 const hrEmployee=await createEmployee(),scopedEmployee=await createEmployee();
 for(const e of [employee,hrEmployee,scopedEmployee])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 await q("INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,'hr',$2)",[hrEmployee.userId,root]);
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Scoped Leave',activities:['leave.manage','leave.types.manage','changes.hr.approve']}),201);
 await reply(admin.post('/api/custom-access/employees/'+scopedEmployee.id+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
 hr=await signIn(app,{username:hrEmployee.username,password});scoped=await signIn(app,{username:scopedEmployee.username,password});employeeClient=await signIn(app,{username:employee.username,password});
});
after(()=>db.close());

test('migration keeps legacy defaults, days, names, and individual entitlements',async()=>{
 assert.equal((await types()).items.length,4);assert.equal((await balance(employee.id,year-1)).entitled,16);
 const b=await balance(employee.id);assert.deepEqual([b.entitled,b.used,b.pending,b.remaining],[16,1,1,14]);
 assert.equal((await balance(custom.id)).total,27);
 const rows=(await reply(employeeClient.get('/api/leave/requests'))).items;assert.equal(rows.length,3);assert.ok(rows.every(r=>r.leaveTypeName==='Annual leave'));
});
test('rename and annual changes preserve prior years, custom balances, historical request labels and reserved days',async()=>{
 const changed=await reply(updateType(admin,annual,{name:'Vacation',defaultDays:20}));assert.equal(changed.defaultDays,20);
 assert.equal((await balance(employee.id,year-1)).entitled,16);
 const b=await balance(employee.id);assert.deepEqual([b.name,b.entitled,b.used,b.pending,b.remaining],['Vacation',20,1,1,18]);
 assert.equal((await balance(employee.id,year+1)).remaining,19);
 assert.equal((await balance(custom.id)).total,27);assert.equal((await balance(custom.id,year+1)).entitled,26);
 const rows=(await reply(admin.get('/api/leave-admin/requests?employeeId='+employee.id))).items;
 assert.ok(rows.every(r=>r.leaveTypeName==='Annual leave'));assert.deepEqual(rows.map(r=>r.id).sort(),legacyIds.sort());
 for(const days of [0,1]){const r=await updateType(admin,annual,{defaultDays:days});assert.equal(r.status,409);assert.equal(r.body.error.code,'below_used');}
 assert.equal((await balance(employee.id)).entitled,20);
 const report=(await reply(admin.get('/api/reports/leave-balances/preview?employeeId='+employee.id+'&year='+year))).items.find(r=>r.leaveTypeName==='Vacation');
 assert.deepEqual([report.entitled,report.used,report.pending,report.remaining],[20,1,1,18]);
 const past=(await reply(admin.get('/api/reports/leave-balances/preview?employeeId='+employee.id+'&year='+(year-1)))).items.find(r=>r.leaveTypeName==='Vacation');assert.equal(past.entitled,16);
});
test('custom paid/unpaid leave is selectable, respects its effective year, and feeds payroll',async()=>{
 newType=await reply(createType(admin,{name:'Study leave',defaultDays:5,isPaid:false,hasBalance:true}),201);
 assert.equal(await balance(employee.id,year-1,newType.id),undefined);
 assert.equal((await balance(employee.id,year,newType.id)).entitled,5);
 assert.ok((await reply(employeeClient.get('/api/leave/types'))).items.some(t=>t.id===newType.id&&!t.isPaid));
 assert.equal((await request(newType.id,day(2,year-1))).status,400);
 const pending=await reply(request(newType.id,day(2)),201);assert.equal(pending.leaveTypeName,'Study leave');assert.equal(pending.days,1);
 const approved=await reply(admin.post('/api/leave-admin/requests/'+pending.id+'/approve').send({}));assert.equal(approved.status,'approved');
 const deductions=await loadAttendanceDeductions({query:q},{employeeId:employee.id,month:day(2).slice(0,7),basicMinor:100000,settings:{absenceDeductionEnabled:false,unpaidLeaveDeductionEnabled:true,roundingMode:'half_up'}});
 assert.ok(deductions.some(d=>d.kind==='unpaid_leave'&&d.amountMinor>0));
 const next=await reply(request(newType.id,day(3)),201);
 await reply(updateType(admin,newType.id,{active:false,name:'Continuing education'}));
 assert.ok(!(await reply(employeeClient.get('/api/leave/types'))).items.some(t=>t.id===newType.id));
 assert.equal((await request(newType.id,day(4))).status,400);
 assert.equal((await balance(employee.id,year,newType.id)).active,false);
 assert.equal((await reply(admin.post('/api/leave-admin/requests/'+next.id+'/approve').send({}))).leaveTypeName,'Study leave');
 assert.equal((await balance(employee.id,year,newType.id)).used,2);
});
test('validation, access scope and independent approval',async()=>{
 for(const invalid of [{name:' vacation ',defaultDays:5,isPaid:true,hasBalance:true},{name:'Invalid',defaultDays:-1,isPaid:true,hasBalance:true},{name:'Invalid',defaultDays:1.5,isPaid:true,hasBalance:true},{name:'Invalid',defaultDays:1,isPaid:true,hasBalance:false}]){
  assert.ok([400,409].includes((await createType(admin,invalid)).status));
 }
 assert.equal((await employeeClient.get('/api/leave-admin/types')).status,403);
 assert.equal((await scoped.get('/api/leave-admin/types')).status,403);
 assert.equal((await updateType(scoped,annual,{defaultDays:22})).status,403);
 const queued=await reply(updateType(hr,annual,{defaultDays:22}),202);
 assert.equal((await balance(employee.id)).entitled,20);
 assert.equal((await hr.post('/api/change-requests/'+queued.requestId+'/approve').send({})).status,403);
 await reply(admin.post('/api/change-requests/'+queued.requestId+'/approve').send({}));
 assert.equal((await balance(employee.id)).entitled,22);
 const unlimited=await reply(createType(admin,{name:'Special leave',defaultDays:0,isPaid:true,hasBalance:false}),201);
 assert.equal((await balance(employee.id,year,unlimited.id)).remaining,null);
 assert.equal((await q("SELECT count(*)::int AS n FROM audit_logs WHERE entity_type='leave_type' AND action IN ('leave_type.create','leave_type.update')")).rows[0].n,5);
});

test('leave configuration-only role cannot manage leave decisions or entitlements',async()=>{
 const configurator=await createEmployee();
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[configurator.userId]);
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Leave type configuration only',activities:['leave.types.manage']}),201);
 await reply(admin.post('/api/custom-access/employees/'+configurator.id+'/custom-grants').send({roleId:role.id,scopeType:'all',departmentIds:[],employeeIds:[]}),201);
 const client=await signIn(app,{username:configurator.username,password});
 assert.equal((await client.get('/api/leave-admin/types')).status,200);
 const audit=await reply(client.get('/api/audit-history?area=leave'));
 assert.ok(audit.items.some(r=>r.type==='leave_type'&&r.action==='leave_type.update'));
 assert.ok(audit.items.every(r=>r.type==='leave_type'));
 assert.equal((await updateType(client,annual,{defaultDays:23})).status,202);
 assert.equal((await client.post('/api/leave-admin/balances').send({})).status,403);
 assert.equal((await client.post('/api/leave-admin/requests/'+legacyIds[0]+'/approve').send({})).status,403);
});

test('leave audit includes scoped entitlement changes but excludes company-wide configuration and other departments',async()=>{
 const other=await reply(admin.post('/api/departments').send({name:'Outside audit scope'}),201);
 const outsider=await createEmployee();
 await q('UPDATE employees SET department_id=$2 WHERE id=$1',[outsider.id,other.id]);
 const adjust=id=>reply(admin.post('/api/leave-admin/balances').send({employeeId:id,leaveTypeId:annual,year,adjustDays:1,reason:'Audit scope test'}));
 await adjust(employee.id);await adjust(outsider.id);
 const audit=await reply(scoped.get('/api/audit-history?area=leave'));
 assert.ok(audit.items.some(r=>r.type==='leave_balance'&&r.recordId.startsWith(employee.id+':')&&r.changes.some(c=>c.field==='adjusted'&&c.to===c.from+1)));
 assert.ok(audit.items.every(r=>r.type!=='leave_type'&&!(r.type==='leave_balance'&&r.recordId.startsWith(outsider.id+':'))));
 assert.equal((await employeeClient.get('/api/audit-history?area=leave')).status,403);
});
