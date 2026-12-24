import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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
 await reply(finance.get('/api/audit-history?area=per_diem'),403);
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
 await q("UPDATE per_diem_requests SET status='pending',submitted_by_user_id=$2,submitted_at=now() WHERE id=$1",[rec.id,root]);
 await assert.rejects(q("UPDATE per_diem_requests SET status='approved',approved_by_user_id=$2,approved_at=now() WHERE id=$1",[rec.id,root]));
 await q("UPDATE per_diem_requests SET status='approved',approved_by_user_id=$2,approved_at=now() WHERE id=$1",[rec.id,hrEmployee.userId]);
 await assert.rejects(q("UPDATE per_diem_requests SET daily_rate_minor=900,override_reason='Change' WHERE id=$1",[rec.id]));
 const updated=await reply(admin.patch(url+'/'+rate.id).send({version:rate.version,dailyRateMinor:190000,active:false}));
 assert.equal(updated.active,false);
 const {rows:[historical]}=await q('SELECT total_minor,daily_rate_minor,rate_version FROM per_diem_requests WHERE id=$1',[rec.id]);
 assert.deepEqual([Number(historical.total_minor),Number(historical.daily_rate_minor),historical.rate_version],[850375,170075,2]);
 await assert.rejects(insert({rateVersion:updated.version,configured:updated.dailyRateMinor,daily:updated.dailyRateMinor}));
 await assert.rejects(q('DELETE FROM per_diem_rates WHERE id=$1',[rate.id]));
});
