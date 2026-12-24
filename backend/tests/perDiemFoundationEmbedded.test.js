import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import {activityScopePlan} from '../../shared/accessActivities.mjs';
import {hasPermission} from '../src/services/permissions.js';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/per_diem';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const password='password-123',url='/api/per-diem/rates';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
let admin,hr,finance,ordinary,scoped,root,hrEmployee,financeEmployee,employee,rate,existingRole;
const count=async table=>Number((await q('SELECT count(*) FROM '+table)).rows[0].count);
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url);
 for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.sql')&&f<'051_').sort())await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;
 admin=await signIn(app,{username:'root',password});
 const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 const dept=await reply(admin.post('/api/departments').send({name:'Operations'}),201);
 const person=async n=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'diem'+n,employeeCode:'PD-'+n,fullName:'Per diem employee '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId:dept.id}),201);
 employee=await person(1);hrEmployee=await person(2);financeEmployee=await person(3);
 const scopedEmployee=await person(4);
 for(const e of [employee,hrEmployee,financeEmployee,scopedEmployee])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 for(const [e,role] of [[hrEmployee,'hr'],[financeEmployee,'finance']])await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
 existingRole=await reply(admin.post('/api/custom-access/roles').send({name:'Existing reader',activities:['employees.read']}),201);
 const unchanged=await Promise.all(['employees','payroll_periods','payroll_entries','staff_loans','custom_access_roles'].map(count));
 await db.exec(await fs.readFile(new URL('051_per_diem_foundation.sql',dir),'utf8'));
 await db.exec(await fs.readFile(new URL('052_per_diem_workflow.sql',dir),'utf8'));
 await db.exec(await fs.readFile(new URL('053_per_diem_reconciliation.sql',dir),'utf8'));
 await db.exec(await fs.readFile(new URL('054_per_diem_report_indexes.sql',dir),'utf8'));
 assert.deepEqual(await Promise.all(['employees','payroll_periods','payroll_entries','staff_loans','custom_access_roles'].map(count)),unchanged);
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Scoped per diem',activities:['per_diem.read','per_diem.rates.manage']}),201);
 await reply(admin.post('/api/custom-access/employees/'+scopedEmployee.id+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
 hr=await signIn(app,{username:hrEmployee.username,password});
 finance=await signIn(app,{username:financeEmployee.username,password});
 ordinary=await signIn(app,{username:employee.username,password});
 scoped=await signIn(app,{username:scopedEmployee.username,password});
});
after(()=>db.close());

test('separate role activities; catalog configuration is unrestricted only; no legacy role expansion',async()=>{
 const person=role=>({role:'employee',accessRoles:role?[role]:[]});
 for(const p of ['per_diem.read','per_diem.manage','per_diem.approve','per_diem.rates.manage','per_diem.rates.override'])assert.ok(hasPermission(person('hr'),p));
 for(const p of ['per_diem.pay','per_diem.settle']){assert.ok(hasPermission(person('finance'),p));assert.ok(!hasPermission(person('hr'),p));}
 assert.ok(!hasPermission(person('finance'),'per_diem.rates.manage'));assert.ok(!hasPermission(person(),'per_diem.read'));
 const plan=activityScopePlan(['per_diem.rates.manage','per_diem.rates.override'],'departments');
 assert.deepEqual(plan.excluded,['per_diem.rates.manage']);
 assert.ok(plan.permissions.includes('per_diem.manage')&&plan.permissions.includes('per_diem.read'));
 const unavailable=await reply(ordinary.get('/api/reports'));
 assert.ok(!unavailable.items.some(r=>r.id.startsWith('per-diem-')));
 assert.ok(!unavailable.analytics.some(r=>r.id.startsWith('per-diem-')));
 for(const path of ['per-diem-lookups','per-diem-register/preview','per-diem-register/export.xlsx','analytics/per-diem-portfolio','analytics/per-diem-portfolio/lookups','analytics/per-diem-portfolio/export.pdf'])
  await reply(ordinary.get('/api/reports/'+path),403);
 const roles=await reply(admin.get('/api/custom-access/roles'));
 assert.deepEqual(roles.items.find(r=>r.id===existingRole.id).activities,['employees.read']);
 assert.ok(roles.groups.some(([title])=>title==='Per Diem Management'));
 assert.equal(await count('per_diem_rates'),0);assert.equal(await count('per_diem_requests'),0);
 await reply(ordinary.get(url),403);
 for(const client of [finance,scoped]){
   assert.equal((await reply(client.get(url))).canManage,false);
   await reply(client.post(url).send({travelType:'domestic',destination:'Hawassa',dailyRateMinor:150000}),403);
 }
});

test('rate catalog validates, filters and deactivates exact destination/type rates',async()=>{
 const body={travelType:'domestic',destination:' Hawassa ',dailyRateMinor:150025,description:'Example policy'};
 for(const changed of [{dailyRateMinor:-1},{dailyRateMinor:1.5},{dailyRateMinor:10000000000000},{travelType:'other'},{destination:'  '},{currencyCode:'USD'}])
   await reply(admin.post(url).send({...body,...changed}),400);
 rate=await reply(admin.post(url).send(body),201);
 assert.deepEqual(rate,{id:rate.id,travelType:'domestic',destination:'Hawassa',dailyRateMinor:150025,currencyCode:'ETB',description:'Example policy',active:true,version:1});
 await reply(admin.post(url).send({...body,destination:'hawassa'}),409);
 const international=await reply(admin.post(url).send({...body,travelType:'international'}),201);
 assert.equal((await reply(finance.get(url+'?travelType=domestic&search=Haw&pageSize=1'))).items[0].id,rate.id);
 assert.equal((await reply(finance.get(url+'?search=%25'))).total,0);
 assert.equal((await reply(admin.get(url+'?pageSize=1'))).total,2);
 await reply(admin.patch(url+'/'+rate.id).send({version:1}),400);
 await reply(admin.patch(url+'/'+rate.id).send({version:1,dailyRateMinor:0}),400);
 await reply(admin.patch(url+'/'+rate.id).send({version:1,travelType:'international'}),409);
 const inactive=await reply(admin.patch(url+'/'+international.id).send({version:1,active:false}));
 assert.equal(inactive.version,2);
 assert.ok((await reply(admin.get(url))).items.some(r=>r.id===inactive.id&&!r.active));
 assert.ok(!(await reply(finance.get(url))).items.some(r=>r.id===inactive.id));
 await reply(admin.patch(url+'/'+international.id).send({version:1,active:true}),409);
 await reply(scoped.patch(url+'/'+rate.id).send({version:1,dailyRateMinor:10000}),403);
 assert.equal((await reply(scoped.get(url))).items[0].id,rate.id);
});

test('HR rate changes use independent approval and record audit history',async()=>{
 const pending=await reply(hr.patch(url+'/'+rate.id).send({version:rate.version,dailyRateMinor:170075}),202);
 assert.equal((await reply(hr.get(url))).items.find(r=>r.id===rate.id).dailyRateMinor,150025);
 await reply(hr.post('/api/change-requests/'+pending.requestId+'/approve').send({}),403);
 await reply(finance.post('/api/change-requests/'+pending.requestId+'/approve').send({}),403);
 await reply(admin.post('/api/change-requests/'+pending.requestId+'/approve').send({}));
 rate=(await reply(admin.get(url))).items.find(r=>r.id===rate.id);
 assert.equal(rate.dailyRateMinor,170075);assert.equal(rate.version,2);
 const audit=await reply(admin.get('/api/audit-history?area=per_diem'));
 assert.ok(audit.items.some(r=>r.action==='per_diem_rate.create'));
 assert.ok(audit.items.some(r=>r.action==='per_diem_rate.update'&&r.changes.some(c=>c.field==='dailyRateMinor'&&c.to===170075)));
 assert.equal((await reply(finance.get('/api/audit-history?area=per_diem'))).total,0);
 await reply(scoped.get('/api/audit-history?area=per_diem'),403);
});

test('trip snapshots retain historical rates, exact totals, constraints and independent approval',async()=>{
 const insert=(overrides={})=>{
  const x={rateId:rate.id,rateVersion:rate.version,travelType:rate.travelType,destination:rate.destination,departure:'2026-12-01',returnDate:'2026-12-05',
    days:5,configured:rate.dailyRateMinor,daily:rate.dailyRateMinor,reason:null,...overrides};
  return q(`INSERT INTO per_diem_requests(employee_id,rate_id,rate_version,travel_type,destination,purpose,departure_date,return_date,
   eligible_days,configured_rate_minor,daily_rate_minor,override_reason,created_by_user_id)
   VALUES($1,$2,$3,$4,$5,'Field visit',$6,$7,$8,$9,$10,$11,$12) RETURNING id,total_minor`,
    [employee.id,x.rateId,x.rateVersion,x.travelType,x.destination,x.departure,x.returnDate,x.days,x.configured,x.daily,x.reason,root]);
 };
 for(const b of [{days:6},{days:0},{returnDate:'2026-11-30'},{daily:99},{reason:'Unnecessary'},{rateVersion:1},{configured:100},{destination:'Wrong'}])await assert.rejects(insert(b));
 const rec=(await insert()).rows[0];assert.equal(Number(rec.total_minor),850375);
 const override=(await insert({daily:200001,reason:'Approved policy exception'})).rows[0];assert.equal(Number(override.total_minor),1000005);
 await q("UPDATE per_diem_requests SET status='pending',submitted_by_user_id=$2,submitted_at=now(),version=version+1 WHERE id=$1",[rec.id,root]);
 await assert.rejects(q("UPDATE per_diem_requests SET status='approved',approved_by_user_id=$2,approved_at=now(),version=version+1 WHERE id=$1",[rec.id,root]));
 await q("UPDATE per_diem_requests SET status='approved',approved_by_user_id=$2,approved_at=now(),version=version+1 WHERE id=$1",[rec.id,hrEmployee.userId]);
 await assert.rejects(q("UPDATE per_diem_requests SET daily_rate_minor=900,override_reason='Change' WHERE id=$1",[rec.id]));
 const updated=await reply(admin.patch(url+'/'+rate.id).send({version:rate.version,dailyRateMinor:190000,active:false}));
 assert.equal(updated.active,false);
 const {rows:[historical]}=await q('SELECT total_minor,daily_rate_minor,rate_version FROM per_diem_requests WHERE id=$1',[rec.id]);
 assert.deepEqual([Number(historical.total_minor),Number(historical.daily_rate_minor),historical.rate_version],[850375,170075,2]);
 await assert.rejects(insert({rateVersion:updated.version,configured:updated.dailyRateMinor,daily:updated.dailyRateMinor}));
 await assert.rejects(q('DELETE FROM per_diem_rates WHERE id=$1',[rate.id]));
});

test('Phase 2: scoped employees, exact draft registration, filters, rate overrides and cancellation',async()=>{
 const base='/api/per-diem';
 const selected=await reply(admin.post(url).send({travelType:'domestic',destination:'Adama',dailyRateMinor:125025}),201);
 const {rows:[position]}=await q("INSERT INTO positions(department_id,name) VALUES($1,'Travel officer') RETURNING id",[employee.departmentId]);
 await q('UPDATE employees SET position_id=$2 WHERE id=$1',[employee.id,position.id]);
 const scopeRole=await reply(admin.post('/api/custom-access/roles').send({name:'Scoped travel registrar',activities:['per_diem.manage']}),201);
 await reply(admin.post('/api/custom-access/employees/'+employee.id+'/custom-grants').send({roleId:scopeRole.id,scopeType:'employees',employeeIds:[employee.id],departmentIds:[]}),201);
 const search=await reply(ordinary.get(base+'/employees?search=PD-1'));
 assert.equal(search.total,1);assert.equal(search.items[0].employeeCode,'PD-1');assert.equal(search.items[0].positionName,'Travel officer');assert.equal(search.items[0].canOverride,false);
 assert.equal((await reply(ordinary.get(base+'/employees?search=PD-2'))).total,0);
 await reply(ordinary.get(base+'/employees'),400);await reply(finance.get(base+'/employees?search=PD'),403);
 assert.equal((await reply(hr.get(base+'/employees?search=PD-1'))).items[0].canOverride,true);
 assert.equal((await reply(admin.get(url+'?activeOnly=true'))).items.every(r=>r.active),true);
 const body={employeeId:employee.id,rateId:selected.id,rateVersion:selected.version,purpose:'Field visit',departureDate:'2026-12-10',returnDate:'2026-12-14',eligibleDays:4,remarks:'Internal note'};
 await reply(finance.post(base).send(body),403);
 await reply(ordinary.post(base).send({...body,employeeId:hrEmployee.id}),404);
 for(const invalid of [{eligibleDays:6},{eligibleDays:0},{returnDate:'2026-12-09'},{departureDate:'2026-02-30'},{dailyRateMinor:0},{overrideReason:'No actual change'}])await reply(hr.post(base).send({...body,...invalid}),400);
 await reply(ordinary.post(base).send({...body,dailyRateMinor:140000,overrideReason:'Exception'}),403);
 await reply(hr.post(base).send({...body,dailyRateMinor:140000}),400);
 await reply(hr.post(base).send({...body,rateVersion:99}),409);
 const draft=await reply(ordinary.post(base).send({...body,status:'approved',totalMinor:1,configuredRateMinor:1}),201);
 assert.equal(draft.status,'draft');assert.equal(draft.totalMinor,500100);assert.equal(draft.configuredRateMinor,125025);
 assert.equal(draft.departmentName,'Operations');assert.equal(draft.positionName,'Travel officer');assert.equal(draft.canEdit,true);assert.equal(draft.canOverride,false);
 const other=await reply(hr.post(base).send({...body,employeeId:hrEmployee.id,dailyRateMinor:140001,overrideReason:'Special approved policy'}),201);
 assert.equal(other.totalMinor,560004);assert.equal(other.overrideReason,'Special approved policy');
 await reply(ordinary.get(base+'/'+other.id),404);
 await reply(ordinary.patch(base+'/'+other.id).send({...body,version:other.version}),404);
 const list=await reply(ordinary.get(base+'?search='+draft.requestCode+'&travelType=domestic&status=draft'));
 assert.equal(list.total,1);assert.equal(list.summary.requestedMinor,'500100');assert.equal(list.items[0].employeeCode,'PD-1');assert.ok(!Object.hasOwn(list.items[0],'remarks'));
 assert.equal((await reply(ordinary.get(base+'?search='+other.requestCode))).total,0);
 assert.equal((await reply(finance.get(base+'/'+draft.id))).canEdit,false);
 assert.equal((await reply(finance.get(base+'/'+draft.id))).purpose,'Field visit');
 await reply(finance.post(base+'/'+draft.id+'/cancel').send({version:1,reason:'No'}),403);
 const current=await reply(admin.patch(url+'/'+selected.id).send({version:selected.version,dailyRateMinor:150000}));
 const retained=await reply(ordinary.patch(base+'/'+draft.id).send({...body,version:draft.version,employeeId:hrEmployee.id,eligibleDays:5}));
 assert.equal(retained.employeeId,employee.id);assert.equal(retained.rateVersion,1);assert.equal(retained.totalMinor,625125);
 await reply(ordinary.patch(base+'/'+draft.id).send({...body,version:draft.version}),409);
 const refreshed=await reply(ordinary.patch(base+'/'+draft.id).send({...body,version:retained.version,rateVersion:current.version}));
 assert.equal(refreshed.totalMinor,600000);assert.equal(refreshed.rateVersion,2);
 const cancelled=await reply(ordinary.post(base+'/'+draft.id+'/cancel').send({version:refreshed.version,reason:'Trip withdrawn'}));
 assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.canEdit,false);assert.equal(cancelled.totalMinor,600000);
 assert.equal((await reply(ordinary.get(base+'?search='+draft.requestCode))).summary.requestedMinor,'0');
 await reply(ordinary.patch(base+'/'+draft.id).send({...body,version:cancelled.version}),409);
 const audit=await reply(ordinary.get('/api/audit-history?area=per_diem'));
 assert.ok(audit.items.some(r=>r.recordId===String(draft.id)&&r.action==='per_diem_request.cancel'));
 assert.ok(audit.items.every(r=>r.type==='per_diem_request'&&r.recordId!==String(other.id)));
 assert.ok(!JSON.stringify(audit).includes('Internal note'));
 assert.equal(await count('payroll_periods'),0);assert.equal(await count('payroll_entries'),0);
});

test('Phase 3: independent review, immutable submitted terms, scoped confirmation and one exact advance',async()=>{
 const base='/api/per-diem';
 const selected=await reply(admin.post(url).send({travelType:'domestic',destination:'Bahir Dar',dailyRateMinor:200005}),201);
 const body={employeeId:employee.id,rateId:selected.id,rateVersion:selected.version,purpose:'Field visit',departureDate:'2026-12-10',returnDate:'2026-12-14',eligibleDays:4};
 const route=(r,action)=>base+'/'+r.id+'/'+action;
 const act=(client,r,action,extra={},status=200)=>reply(client.post(route(r,action)).send({version:r.version,...extra}),status);
 const draft=await reply(hr.post(base).send(body),201);
 assert.equal(draft.canSubmit,true);
 await act(finance,draft,'submit',{},403);
 await act(admin,draft,'approve',{},409);
 await act(finance,draft,'pay',{amountMinor:10000,paidOn:draft.companyToday,paymentMethod:'cash',paymentReference:'Cash-1',confirmed:true},409);
 const pending=await act(hr,draft,'submit',{note:'For review'});
 assert.equal(pending.status,'pending');assert.equal(pending.canEdit,false);assert.equal(pending.canApprove,false);
 assert.equal(pending.history.at(-1).action,'submit');
 await act(hr,pending,'approve',{},403);
 await act(hr,pending,'reject',{note:'Self review'},403);
 await act(finance,pending,'approve',{},403);
 await act(admin,draft,'approve',{},409);
 await reply(hr.patch(base+'/'+draft.id).send({...body,version:pending.version,purpose:'Changed'}),409);
 await assert.rejects(q("UPDATE per_diem_requests SET remarks='tampered' WHERE id=$1",[draft.id]));
 await assert.rejects(q("UPDATE per_diem_requests SET status='approved',approved_by_user_id=$2,approved_at=now(),version=version+1 WHERE id=$1",[draft.id,employee.userId]));
 const approved=await act(admin,pending,'approve',{note:'Approved travel'});
 assert.equal(approved.status,'approved');assert.equal(approved.paymentStatus,'awaiting');assert.equal(approved.canPay,false);
 assert.deepEqual(approved.history.map(h=>h.action),['submit','approve']);
 assert.equal((await reply(finance.get(base+'/'+draft.id))).canPay,true);
 assert.equal((await reply(finance.get(base+'?search='+draft.requestCode+'&paymentStatus=awaiting'))).summary.awaitingPayment,1);
 await act(admin,approved,'pay',{amountMinor:10000,paidOn:approved.companyToday,paymentMethod:'cash',paymentReference:'Cash-1',confirmed:true},403);
 await act(hr,approved,'cancel',{reason:'Not allowed after approval'},409);
 const payment={amountMinor:300001,paidOn:approved.companyToday,paymentMethod:'bank_transfer',paymentReference:'TEST-TRANSFER-1',confirmed:true,note:'Bank confirmed'};
 for(const invalid of [{amountMinor:0},{amountMinor:approved.totalMinor+1},{paidOn:'0001-01-01'},{paidOn:'9999-12-31'},{confirmed:false},{paymentReference:' '},{paymentMethod:'card'}]){
  await act(finance,approved,'pay',{...payment,...invalid},400);
 }
 await act(hr,approved,'pay',payment,403);
 await assert.rejects(q("INSERT INTO per_diem_advances(request_id,amount_minor,paid_on,payment_method,payment_reference,recorded_by_user_id) VALUES($1,1,$2,'cash','self',$3)",[approved.id,approved.companyToday,employee.userId]));
 const paid=await act(finance,approved,'pay',payment);
 assert.equal(paid.version,approved.version+1);assert.equal(paid.status,'approved');assert.equal(paid.paymentStatus,'recorded');assert.equal(paid.canPay,false);
 assert.equal(paid.advance.amountMinor,300001);assert.equal(paid.advance.paymentReference,payment.paymentReference);assert.equal(paid.totalMinor,800020);
 assert.deepEqual(paid.history.map(h=>h.action),['submit','approve','pay']);
 await act(finance,approved,'pay',payment,409);
 await act(finance,paid,'pay',payment,409);
 await assert.rejects(q("UPDATE per_diem_advances SET amount_minor=1 WHERE request_id=$1",[paid.id]));
 await assert.rejects(q("DELETE FROM per_diem_advances WHERE request_id=$1",[paid.id]));
 await assert.rejects(q("INSERT INTO per_diem_advances(request_id,amount_minor,paid_on,payment_method,payment_reference,recorded_by_user_id) VALUES($1,1,$2,'cash','duplicate',$3)",[paid.id,approved.companyToday,financeEmployee.userId]));
 const register=await reply(finance.get(base+'?search='+draft.requestCode+'&paymentStatus=recorded'));
 assert.equal(register.total,1);assert.equal(register.summary.advancedMinor,'300001');assert.equal(register.summary.awaitingPayment,0);
 assert.equal((await reply(finance.get(base+'?search='+draft.requestCode+'&paymentStatus=awaiting'))).total,0);
 assert.equal(register.items[0].advancePaidOn,payment.paidOn);assert.ok(!Object.hasOwn(register.items[0],'advance'));
 const audit=await reply(finance.get('/api/audit-history?area=per_diem'));
 assert.ok(audit.items.some(e=>e.recordId===String(paid.id)&&e.action==='per_diem_request.pay'));
 assert.ok(audit.items.every(e=>e.action==='per_diem_request.pay'));
 assert.ok(!JSON.stringify(audit).includes(payment.paymentReference));
 assert.equal(await count('payroll_entries'),0);assert.equal(await count('payroll_periods'),0);
 assert.equal(await count('per_diem_advances'),1);
});

test('Phase 3: rejection and withdrawal history, scoped approvers and beneficiaries cannot self-review',async()=>{
 const base='/api/per-diem';
 const selected=(await reply(admin.get(url+'?search=Bahir'))).items[0];
 const body={employeeId:employee.id,rateId:selected.id,rateVersion:selected.version,purpose:'Visit',departureDate:'2026-12-10',returnDate:'2026-12-11',eligibleDays:2};
 const act=(client,r,action,extra={},status=200)=>reply(client.post(base+'/'+r.id+'/'+action).send({version:r.version,...extra}),status);
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Review one employee',activities:['per_diem.approve']}),201);
 await reply(admin.post('/api/custom-access/employees/'+employee.id+'/custom-grants').send({roleId:role.id,scopeType:'employees',employeeIds:[employee.id],departmentIds:[]}),201);
 const draft=await reply(hr.post(base).send(body),201);
 const pending=await act(hr,draft,'submit');
 assert.equal((await reply(ordinary.get(base+'/'+pending.id))).canApprove,false);
 await act(ordinary,pending,'approve',{},403);
 await act(admin,pending,'reject',{note:''},400);
 const rejected=await act(admin,pending,'reject',{note:'Trip not necessary'});
 assert.equal(rejected.status,'rejected');assert.equal(rejected.history.at(-1).note,'Trip not necessary');
 await act(admin,rejected,'approve',{},409);
 const second=await reply(hr.post(base).send({...body,employeeId:hrEmployee.id}),201);
 const waiting=await act(hr,second,'submit');
 await act(ordinary,waiting,'approve',{},404);
 const cancelled=await act(hr,waiting,'cancel',{reason:'Travel cancelled'});
 assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.history.at(-1).note,'Travel cancelled');
 await act(admin,cancelled,'approve',{},409);
 await assert.rejects(q("DELETE FROM per_diem_requests WHERE id=$1",[cancelled.id]));
});

test('Phase 3: custom payment scope does not expand broader request reading or audit scope',async()=>{
 const base='/api/per-diem';
 const selected=(await reply(admin.get(url+'?search=Bahir'))).items[0];
 const {rows:[scopedEmployee]}=await q("SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id WHERE u.username='diem4'");
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Pay one employee',activities:['per_diem.pay']}),201);
 await reply(admin.post('/api/custom-access/employees/'+scopedEmployee.id+'/custom-grants').send({roleId:role.id,scopeType:'employees',employeeIds:[employee.id],departmentIds:[]}),201);
 const body={employeeId:employee.id,rateId:selected.id,rateVersion:selected.version,purpose:'Visit',departureDate:'2026-12-10',returnDate:'2026-12-11',eligibleDays:2};
 const act=(client,r,action,extra={},status=200)=>reply(client.post(base+'/'+r.id+'/'+action).send({version:r.version,...extra}),status);
 const save=async employeeId=>{
   const draft=await reply(hr.post(base).send({...body,employeeId}),201);
   return act(admin,await act(hr,draft,'submit'),'approve');
 };
 const outside=await save(financeEmployee.id),inside=await save(employee.id);
 const payment=r=>({amountMinor:10000,paidOn:r.companyToday,paymentMethod:'cash',paymentReference:'Scoped-cash',confirmed:true});
 assert.equal((await reply(scoped.get(base+'/'+outside.id))).canPay,false);
 assert.equal((await reply(scoped.get(base+'/'+inside.id))).canPay,true);
 await act(scoped,outside,'pay',payment(outside),404);
 const paid=await act(scoped,inside,'pay',payment(inside));
 assert.equal(paid.advanceMinor,10000);
 const otherPaid=await act(admin,outside,'pay',payment(outside),403); // independent reviewer cannot pay
 assert.ok(otherPaid);
 const audit=await reply(scoped.get('/api/audit-history?area=per_diem'));
 assert.ok(audit.items.some(e=>e.recordId===String(paid.id)&&e.action==='per_diem_request.pay'));
 assert.ok(audit.items.every(e=>e.action==='per_diem_request.pay'&&e.recordId!==String(outside.id)));
});

test('Phase 4: reconcile actual days at the saved rate, independently confirm an exact additional payment, and preserve history',async()=>{
 const base='/api/per-diem',selected=await reply(admin.post(url).send({travelType:'domestic',destination:'Reconcile-Additional',dailyRateMinor:200005}),201);
 const body={employeeId:employee.id,rateId:selected.id,rateVersion:selected.version,purpose:'Visit',departureDate:'2026-12-10',returnDate:'2026-12-14',eligibleDays:4};
 const act=(client,r,action,extra={},status=200)=>reply(client.post(base+'/'+r.id+'/'+action).send({version:r.version,...extra}),status);
 const draft=await reply(hr.post(base).send(body),201),approved=await act(admin,await act(hr,draft,'submit'),'approve');
 const advance=await act(finance,approved,'pay',{amountMinor:300001,paidOn:approved.companyToday,paymentMethod:'cash',paymentReference:'Advance-additional',confirmed:true});
 const actual={actualDepartureDate:'2026-12-10',actualReturnDate:'2026-12-12',actualEligibleDays:3,reason:'Actual return verified',evidenceReference:'Travel order 123'};
 await act(hr,advance,'reconcile',actual,403);
 for(const invalid of [{actualEligibleDays:4},{actualEligibleDays:-1},{actualReturnDate:'9999-12-31'},{actualDepartureDate:null},{reason:''},{evidenceReference:''}])
   await act(finance,advance,'reconcile',{...actual,...invalid},400);
 await reply(admin.patch(url+'/'+selected.id).send({version:selected.version,dailyRateMinor:300000,active:false}));
 const rec=await act(finance,advance,'reconcile',{...actual,actualTotalMinor:1,balanceMinor:0});
 assert.equal(rec.settlementStatus,'pending');assert.equal(rec.reconciliation.dailyRateMinor,200005);
 assert.equal(rec.totalMinor,800020);assert.equal(rec.reconciliation.actualTotalMinor,600015);assert.equal(rec.reconciliation.balanceMinor,300014);
 assert.equal(rec.canSettle,false);assert.equal(rec.canPay,false);assert.equal(rec.canReconcile,true);
 assert.equal(rec.history.at(-1).action,'reconcile');assert.equal((await reply(admin.get(base+'/'+rec.id))).canSettle,true);
 const payment={direction:'additional_payment',amountMinor:300014,settlementDate:rec.companyToday,paymentMethod:'bank_transfer',paymentReference:'Final-additional',confirmed:true};
 const list=await reply(finance.get(base+'?search='+rec.requestCode+'&settlementStatus=pending'));
 assert.equal(list.total,1);assert.equal(list.summary.additionalDueMinor,'300014');assert.equal(list.summary.refundDueMinor,'0');
 await act(finance,rec,'settle',payment,403);
 await act(admin,rec,'settle',{...payment,amountMinor:300015},409);
 await act(admin,rec,'settle',{...payment,direction:'refund'},409);
 for(const invalid of [{confirmed:false},{settlementDate:'0001-01-01'},{settlementDate:'9999-12-31'},{paymentReference:''},{paymentMethod:null}])
   await act(admin,rec,'settle',{...payment,...invalid},400);
 // A stale confirmer cannot accidentally settle a revised amount.
 const revised=await act(finance,rec,'reconcile',{...actual,actualEligibleDays:2,reason:'One day not eligible'});
 assert.equal(revised.reconciliation.actualTotalMinor,400010);assert.equal(revised.reconciliation.balanceMinor,100009);
 await act(admin,rec,'settle',payment,409);
 const settled=await act(admin,revised,'settle',{...payment,amountMinor:100009});
 assert.equal(settled.status,'approved');assert.equal(settled.settlementStatus,'settled');assert.equal(settled.canReconcile,false);assert.equal(settled.canSettle,false);
 assert.equal(settled.totalMinor,800020);assert.equal(settled.advanceMinor,300001);assert.equal(settled.reconciliation.balanceMinor,100009);
 assert.equal(settled.reconciliation.paymentReference,'Final-additional');assert.equal(settled.history.at(-1).action,'settle');
 assert.equal(settled.version,revised.version+1);
 await act(admin,settled,'settle',{...payment,amountMinor:100009},409);
 await act(finance,settled,'reconcile',actual,409);
 await assert.rejects(q('UPDATE per_diem_reconciliations SET actual_eligible_days=0 WHERE request_id=$1',[settled.id]));
 await assert.rejects(q('DELETE FROM per_diem_reconciliations WHERE request_id=$1',[settled.id]));
 const closedList=await reply(finance.get(base+'?search='+rec.requestCode+'&settlementStatus=settled'));
 assert.equal(closedList.summary.settledTotalMinor,'400010');assert.equal(closedList.summary.additionalDueMinor,'0');
 assert.equal(closedList.items[0].balanceMinor,100009);assert.equal(closedList.items[0].settlementDate,rec.companyToday);
});

test('Phase 4: cancellation refund, no-advance reimbursement and exact zero-balance closure',async()=>{
 const base='/api/per-diem',selected=await reply(admin.post(url).send({travelType:'domestic',destination:'Reconcile-Multicase',dailyRateMinor:100025}),201);
 const body={employeeId:employee.id,rateId:selected.id,rateVersion:selected.version,purpose:'Visit',departureDate:'2026-12-10',returnDate:'2026-12-11',eligibleDays:2};
 const act=(client,r,action,extra={},status=200)=>reply(client.post(base+'/'+r.id+'/'+action).send({version:r.version,...extra}),status);
 const save=async(advance=0)=>{
  const draft=await reply(hr.post(base).send(body),201),approved=await act(admin,await act(hr,draft,'submit'),'approve');
  return advance?act(finance,approved,'pay',{amountMinor:advance,paidOn:approved.companyToday,paymentMethod:'cash',paymentReference:'Advance-multi',confirmed:true}):approved;
 };
 const actual={actualDepartureDate:'2026-12-10',actualReturnDate:'2026-12-11',actualEligibleDays:2,reason:'Actual travel confirmed',evidenceReference:'Trip report'};
 const refundTrip=await save(100001);
 const refund=await act(finance,refundTrip,'reconcile',{actualDepartureDate:null,actualReturnDate:null,actualEligibleDays:0,reason:'Trip cancelled',evidenceReference:'Cancellation approval'});
 assert.equal(refund.reconciliation.actualTotalMinor,0);assert.equal(refund.reconciliation.balanceMinor,-100001);
 const noAdvance=await save();
 const rec=await act(finance,noAdvance,'reconcile',actual);
 assert.equal(rec.paymentStatus,'not_required');assert.equal(rec.reconciliation.balanceMinor,200050);assert.equal(rec.canPay,false);
 await act(finance,rec,'pay',{amountMinor:1,paidOn:rec.companyToday,paymentMethod:'cash',paymentReference:'Late',confirmed:true},409);
 await assert.rejects(q("INSERT INTO per_diem_advances(request_id,amount_minor,paid_on,payment_method,payment_reference,recorded_by_user_id) VALUES($1,1,$2,'cash','late',$3)",[rec.id,rec.companyToday,financeEmployee.userId]));
 const equalTrip=await save(200050),equal=await act(finance,equalTrip,'reconcile',actual);
 assert.equal(equal.reconciliation.balanceMinor,0);
 const pending=await reply(finance.get(base+'?search=Reconcile-Multicase&settlementStatus=pending&pageSize=1'));
 assert.equal(pending.total,3);assert.equal(pending.summary.pendingSettlement,3);
 assert.equal(pending.summary.additionalDueMinor,'200050');assert.equal(pending.summary.refundDueMinor,'100001');
 await act(admin,equal,'settle',{direction:'no_transfer',amountMinor:0,confirmed:true,paymentReference:'Invalid transfer'},400);
 const closedZero=await act(admin,equal,'settle',{direction:'no_transfer',amountMinor:0,confirmed:true});
 assert.equal(closedZero.settlementStatus,'settled');assert.equal(closedZero.reconciliation.paymentReference,null);
 const closedRefund=await act(admin,refund,'settle',{direction:'refund',amountMinor:100001,settlementDate:refund.companyToday,paymentMethod:'cash',paymentReference:'Refund receipt',confirmed:true});
 assert.equal(closedRefund.reconciliation.balanceMinor,-100001);assert.equal(closedRefund.reconciliation.paymentReference,'Refund receipt');
 const final=await act(admin,rec,'settle',{direction:'additional_payment',amountMinor:200050,settlementDate:rec.companyToday,paymentMethod:'cash',paymentReference:'Full reimbursement',confirmed:true});
 assert.equal(final.reconciliation.actualTotalMinor,200050);assert.equal(final.advanceMinor,0);
 const totals=await reply(finance.get(base+'?search=Reconcile-Multicase&settlementStatus=settled&pageSize=1'));
 assert.equal(totals.total,3);assert.equal(totals.summary.settledTotalMinor,'400100');assert.equal(totals.summary.additionalDueMinor,'0');assert.equal(totals.summary.refundDueMinor,'0');
 assert.equal(await count('payroll_entries'),0);assert.equal(await count('payroll_periods'),0);assert.equal(await count('payroll_settlements'),0);
});

test('Phase 4: scoped reconciliation permissions, self-settlement and previous preparer controls',async()=>{
 const base='/api/per-diem',selected=await reply(admin.post(url).send({travelType:'domestic',destination:'Reconcile-Scoped',dailyRateMinor:100000}),201);
 const {rows:[scopedEmployee]}=await q("SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id WHERE u.username='diem4'");
 const role=await reply(admin.post('/api/custom-access/roles').send({name:'Settle one employee',activities:['per_diem.settle']}),201);
 for(const e of [scopedEmployee,employee])await reply(admin.post('/api/custom-access/employees/'+e.id+'/custom-grants').send({roleId:role.id,scopeType:'employees',employeeIds:[employee.id],departmentIds:[]}),201);
 const body={employeeId:employee.id,rateId:selected.id,rateVersion:selected.version,purpose:'Visit',departureDate:'2026-12-10',returnDate:'2026-12-11',eligibleDays:2};
 const act=(client,r,action,extra={},status=200)=>reply(client.post(base+'/'+r.id+'/'+action).send({version:r.version,...extra}),status);
 const save=async employeeId=>act(admin,await act(hr,await reply(hr.post(base).send({...body,employeeId}),201),'submit'),'approve');
 const inside=await save(employee.id),outside=await save(hrEmployee.id);
 const actual={actualDepartureDate:'2026-12-10',actualReturnDate:'2026-12-11',actualEligibleDays:2,reason:'Travel verified',evidenceReference:'Trip record'};
 assert.equal((await reply(scoped.get(base+'/'+outside.id))).canReconcile,false);
 await act(scoped,outside,'reconcile',actual,404);
 await act(ordinary,inside,'reconcile',actual,403);
 const original=await act(finance,inside,'reconcile',actual);
 const edited=await act(admin,original,'reconcile',{...actual,reason:'Corrected evidence'});
 const editedAgain=await act(scoped,edited,'reconcile',{...actual,reason:'Verified by another preparer'});
 const payment={direction:'additional_payment',amountMinor:200000,settlementDate:editedAgain.companyToday,paymentMethod:'cash',paymentReference:'Scope-confirm',confirmed:true};
 for(const client of [finance,admin,scoped,ordinary])await act(client,editedAgain,'settle',payment,403);
 // The trigger also blocks bypassing an intermediate preparer restriction.
 await assert.rejects(q("UPDATE per_diem_reconciliations SET status='settled',confirmed_by_user_id=$2,confirmed_at=now(),settlement_date=$3,payment_method='cash',payment_reference='bypass' WHERE request_id=$1",[inside.id,root,payment.settlementDate]));
 const other=await act(finance,outside,'reconcile',actual);
 await act(scoped,other,'settle',payment,404);
 const audit=await reply(scoped.get('/api/audit-history?area=per_diem'));
 assert.ok(audit.items.some(e=>e.recordId===String(inside.id)&&e.action==='per_diem_request.reconcile'));
 assert.ok(audit.items.every(e=>e.recordId!==String(outside.id)));
});

test('Phase 5: register and expenditure reports reconcile approved travel, confirmed cash and entitlement without double counting',async()=>{
 const base='/api/reports/',destination='Reconcile-Multicase';
 const {companyDate}=await import('../src/services/attendance.js'),today=companyDate(),month=today.slice(0,7);
 const query='?destination='+destination,range=query+'&from='+today+'&to='+today;
 const {total,items,summaryMetrics}=await reply(admin.get(base+'per-diem-register/preview'+query+'&pageSize=1'));
 assert.equal(total,3);assert.equal(items.length,1);
 const metrics=Object.fromEntries(summaryMetrics.map(r=>[r.label,r.value]));
 assert.equal(metrics['Approved estimates (ETB)'],'6,001.50');assert.equal(metrics['Confirmed entitlement (ETB)'],'4,001.00');
 const activity=await reply(admin.get(base+'per-diem-activity/preview'+range+'&pageSize=1'));
 assert.equal(activity.total,7);assert.equal(activity.items.length,1);
 const sums=Object.fromEntries(activity.summaryMetrics.map(r=>[r.label,r.value]));
 assert.equal(sums['Cash paid (ETB)'],'5,001.01');assert.equal(sums['Refunds received (ETB)'],'1,000.01');
 assert.equal(sums['Net cash outflow (ETB)'],'4,001.00');assert.equal(sums['Confirmed entitlement (ETB)'],'4,001.00');
 assert.equal((await reply(admin.get(base+'per-diem-activity/preview'+range+'&eventKind=settled_entitlement'))).total,3);
 await reply(admin.get(base+'per-diem-register/preview?from='+today),400);
 assert.equal((await reply(admin.get(base+'per-diem-register/preview?search=%25'))).total,0);
 const portfolio=(await reply(admin.get(base+'analytics/per-diem-portfolio'+query))).datasets[0];
 assert.equal(portfolio.current.settledCount,3);assert.equal(portfolio.current.openAdvanceMinor,'0');assert.equal(portfolio.current.settledEntitlementMinor,'400100');
 const period=query+'&fromMonth='+month+'&toMonth='+month+'&comparison=previous_year';
 const flow=(await reply(admin.get(base+'analytics/per-diem-expenditure'+period))).datasets[0];
 assert.equal(flow.current.cashPaidMinor,'500101');assert.equal(flow.current.refundReceivedMinor,'100001');
 assert.equal(flow.current.netCashMinor,'400100');assert.equal(flow.current.settledEntitlementMinor,'400100');
 assert.equal(flow.comparison.netCashMinor,'0');assert.equal(flow.trend[0].totals.netCashMinor,'400100');
 assert.equal(flow.departments[0].netCashMinor,'400100');assert.equal(flow.destinations[0].settledEntitlementMinor,'400100');
 assert.equal(flow.types[0].settledCount,3);
 const catalogue=await reply(ordinary.get(base));
 assert.ok(catalogue.items.some(r=>r.id==='per-diem-register'));assert.ok(catalogue.analytics.some(r=>r.id==='per-diem-expenditure'));
 assert.equal((await reply(ordinary.get(base+'per-diem-register/preview?destination=Reconcile-Scoped'))).total,1);
 assert.equal((await reply(admin.get(base+'per-diem-register/preview?destination=Reconcile-Scoped'))).total,2);
});

test('Phase 5: scope applies to destinations, saved views, all exported rows and export audit history',async()=>{
 const base='/api/reports/',{companyDate}=await import('../src/services/attendance.js'),today=companyDate(),month=today.slice(0,7);
 const secret=await reply(admin.post(url).send({travelType:'international',destination:'Restricted-destination',dailyRateMinor:100000}),201);
 const draft=await reply(hr.post('/api/per-diem').send({employeeId:hrEmployee.id,rateId:secret.id,rateVersion:secret.version,purpose:'Restricted travel',departureDate:'2026-12-10',returnDate:'2026-12-11',eligibleDays:2}),201);
 const lookups=await reply(ordinary.get(base+'per-diem-lookups'));
 assert.ok(!lookups.destinations.some(r=>r.name===secret.destination));assert.ok(lookups.destinations.some(r=>r.name==='Reconcile-Multicase'));
 assert.ok(!(await reply(ordinary.get(base+'analytics/per-diem-portfolio/lookups'))).destinations.some(r=>r.name===secret.destination));
 assert.equal((await reply(ordinary.get(base+'per-diem-register/preview?destination='+secret.destination))).total,0);
 const filters={fromMonth:month,toMonth:month,comparison:'none',destination:secret.destination};
 await reply(ordinary.post(base+'analytics/views').send({name:'Restricted',analysisId:'per-diem-expenditure',filters,currencyKey:'currency:ETB'}),400);
 const view=await reply(ordinary.post(base+'analytics/views').send({name:'My travel activity',analysisId:'per-diem-expenditure',filters:{...filters,destination:'Reconcile-Multicase'},currencyKey:'currency:ETB'}),201);
 assert.equal(view.filters.destination,'Reconcile-Multicase');
 const binary=async(client,path)=>{const response=await client.get(path).buffer(true).parse((stream,done)=>{const chunks=[];stream.on('data',c=>chunks.push(c));stream.on('end',()=>done(null,Buffer.concat(chunks)));stream.on('error',done);});assert.equal(response.status,200,response.body.toString());return response.body;};
 const ExcelJS=(await import('exceljs')).default,book=new ExcelJS.Workbook();
 await book.xlsx.load(await binary(ordinary,base+'per-diem-register/export.xlsx?destination=Reconcile-Scoped&pageSize=1'));
 const rows=book.getWorksheet('Per diem').getSheetValues();
 assert.ok(JSON.stringify(rows).includes(employee.employeeCode));assert.ok(!JSON.stringify(rows).includes(hrEmployee.employeeCode));
 const all=new ExcelJS.Workbook(),range='?destination=Reconcile-Multicase&from='+today+'&to='+today;
 await all.xlsx.load(await binary(ordinary,base+'per-diem-activity/export.xlsx'+range+'&pageSize=1'));
 const summary=JSON.stringify(all.getWorksheet('Overview').getSheetValues());
 assert.ok(summary.includes('4,001.00'));assert.ok(!JSON.stringify(all.getWorksheet('Per diem').getSheetValues()).includes('Refund receipt'));
 const pdfs={
  'register.pdf':await binary(ordinary,base+'per-diem-register/export.pdf?destination=Reconcile-Multicase'),
  'activity.pdf':await binary(ordinary,base+'per-diem-activity/export.pdf'+range)
 };
 const flow=new ExcelJS.Workbook(),period='?destination=Reconcile-Multicase&fromMonth='+month+'&toMonth='+month+'&comparison=none&datasetKey=currency%3AETB';
 await flow.xlsx.load(await binary(ordinary,base+'analytics/per-diem-expenditure/export.xlsx'+period));
 const values=flow.getWorksheet('Analytics data').getSheetValues().slice(2).map(r=>r.slice(1));
 const metric=key=>values.find(r=>r[1]==='Overview'&&r[2]==='Current'&&r[4]===key)?.[5];
 assert.equal(metric('Net cash outflow'),4001);assert.equal(metric('Confirmed entitlement'),4001);
 assert.ok(values.some(r=>r[1]==='Destination'&&r[2]==='Reconcile-Multicase'));
 pdfs['analytics.pdf']=await binary(ordinary,base+'analytics/per-diem-expenditure/export.pdf'+period);
 for(const [name,bytes] of Object.entries(pdfs)){
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-',name);
  const read=spawnSync('pdftotext',['-layout','-','-'],{input:bytes,encoding:'utf8'});
  if(!read.error){
   assert.equal(read.status,0,read.stderr);
   assert.ok(read.stdout.replace(/\s+/g,' ').includes('4,001.00'),name+' exact entitlement total');
   assert.ok(!read.stdout.includes('Restricted-destination')&&!read.stdout.includes('Refund receipt'),name+' protected details omitted');
   if(name!=='analytics.pdf'){
    assert.match(read.stdout,/PD-\d{6}/,name+' request IDs stay intact');
    assert.ok(read.stdout.includes('2,000.50')&&read.stdout.includes(name==='register.pdf'?'2026-12-10':today),name+' dates and money stay intact');
    assert.ok(read.stdout.includes('Currency')&&read.stdout.includes('Domestic'),name+' readable travel type and currency');
   }
  }
  // Opt-in QA artifacts from synthetic fixtures only. No employee data is used.
  if(process.env.PER_DIEM_PDF_ARTIFACTS){
   await fs.mkdir(process.env.PER_DIEM_PDF_ARTIFACTS,{recursive:true});
   await fs.writeFile(path.join(process.env.PER_DIEM_PDF_ARTIFACTS,name),bytes);
  }
 }
 const audit=await reply(admin.get('/api/audit-history?area=per_diem&pageSize=100'));
 assert.ok(audit.items.some(r=>r.action==='report.export'&&r.recordId==='per-diem-expenditure'));
 assert.ok(audit.items.filter(r=>r.action==='report.export').every(r=>r.recordId.startsWith('per-diem-')));
 const scopedAudit=await reply(scoped.get('/api/audit-history?area=per_diem&pageSize=100'));
 assert.ok(!scopedAudit.items.some(r=>r.action==='report.export'));
 assert.ok(draft.id);
});
