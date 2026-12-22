import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';

process.env.NODE_ENV='test'; process.env.DATABASE_URL='postgres://unused/typed_benefits';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {fingerprint}=await import('../src/services/changeRequests.js');
const {computeEntry}=await import('../src/services/payrollEngine.js');
const {payrollCsv}=await import('../src/services/payrollCsv.js');
const item=(type,amountMinor,taxable)=>({type,amountMinor,taxable});
const meal=item('Meal',10000,true),medical=item('Medical',5000,false),transport=item('Transport',20000,false),gradeMeal=item('meal',15000,false);
const pay={basicMinor:100000,allowanceMinor:20000,allowances:[transport],allowanceTaxable:false,allowancePensionable:true,pensionApplies:true};
const policy={tables:['positions','position_job_grades','salary_profiles','payroll_entries']};
let admin,root,shift,department,position,employee,graded,gradeEmployee,legacyEmployee,legacyPeriod,n=0,priorFingerprint,afterFingerprint;
const response=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const profile=id=>response(admin.get(`/api/salary-profiles/${id}`));
const createEmployee=extra=>response(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test study',username:`benefit${++n}`,employeeCode:`TB-${n}`,fullName:`Employee ${n}`,startDate:'2020-01-01',password:'password-123',shiftId:Number(shift),...extra}),201);
before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url),files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 for(const f of files.filter(f=>f<'035_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 root=(await seedAdmin({username:'root',password:'password-123'})).id;
 admin=await signIn(app,{username:'root',password:'password-123'});
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 legacyEmployee=await createEmployee({});
 await q('INSERT INTO salary_profiles(employee_id,basic_minor,allowance_minor) VALUES($1,100000,20000)',[legacyEmployee.id]);
 legacyPeriod=(await q("INSERT INTO payroll_periods(period_month) VALUES('2026-10-01') RETURNING id")).rows[0].id;
 await q(`INSERT INTO payroll_entries(period_id,employee_id,employee_code,employee_name,basic_minor,allowance_minor,gross_minor,taxable_income_minor,income_tax_rate,income_tax_fixed_deduction_minor,income_tax_minor,other_tax_minor,pensionable_minor,employee_pension_rate,employee_pension_minor,employer_pension_rate,employer_pension_minor,other_deductions_minor,net_minor,employer_cost_minor) VALUES($1,$2,'TB-1','Legacy',100000,20000,120000,100000,0,0,0,0,100000,0,0,0,0,0,120000,120000)`,[legacyPeriod,legacyEmployee.id]);
 await q("UPDATE payroll_periods SET status='approved',config_snapshot='{}',approved_at=now(),approved_by_user_id=$2 WHERE id=$1",[legacyPeriod,root]);
 priorFingerprint=await fingerprint({query:q},policy);
 await db.exec(await fs.readFile(new URL(files.find(f=>f.startsWith('035_')),dir),'utf8'));
 afterFingerprint=await fingerprint({query:q},policy);
 await db.exec(await fs.readFile(new URL('049_department_codes.sql',dir),'utf8'));
});
after(()=>db.close());

test('migration leaves existing payroll, salary profiles and approval fingerprints intact',async()=>{
 assert.equal(priorFingerprint,afterFingerprint);
 assert.equal((await profile(legacyEmployee.id)).benefits,undefined);
 const {items:[entry]}=await response(admin.get(`/api/payroll/periods/${legacyPeriod}/entries`));
 assert.equal(entry.grossMinor,120000);assert.equal(entry.benefits,undefined);assert.equal(entry.benefitMinor,undefined);
 assert.ok(!payrollCsv([entry]).includes('"Benefits"'));
});

test('position and grade benefits are independent of allowances and department data',async()=>{
 department=await response(admin.post('/api/departments').send({name:'Benefits dept',benefits:[meal]}),201);
 assert.equal(department.benefits,undefined);
 assert.equal((await q("SELECT count(*)::int n FROM information_schema.columns WHERE table_name='departments' AND column_name='benefits'")).rows[0].n,0);
 for(const benefits of [[item('',100,true)],[item('Meal',-1,true)],[item('Meal',0,'false')],[meal,item(' meal ',100,false)],{},[item('One',9999999999999,true),meal]]){
  const r=await admin.post(`/api/departments/${department.id}/positions`).send({name:'Invalid benefits',...pay,benefits});
  assert.equal(r.status,400,JSON.stringify(r.body));assert.ok(r.body.error.details.fields.benefits);
 }
 position=await response(admin.post(`/api/departments/${department.id}/positions`).send({name:'Officer',...pay,benefits:[meal,medical]}),201);
 assert.deepEqual(position.benefits,[meal,medical]);assert.equal(position.benefitMinor,15000);assert.deepEqual(position.allowances,[transport]);
 await assert.rejects(q('UPDATE positions SET benefits=$2::jsonb WHERE id=$1',[position.id,JSON.stringify([item('Meal',1.5,true)])]),/check constraint/);
 const listed=await response(admin.get(`/api/employees/positions?departmentId=${department.id}`));
 assert.deepEqual(listed.items[0].benefits,position.benefits);
 const rename=await response(admin.patch(`/api/positions/${position.id}`).send({name:'Senior officer',...pay}));
 assert.deepEqual(rename.benefits,position.benefits);
 employee=await createEmployee({departmentId:department.id,positionId:position.id});
 assert.deepEqual((await profile(employee.id)).benefits,position.benefits);
 assert.deepEqual((await response(admin.get(`/api/employees/${employee.id}/salary-preview`))).benefits,position.benefits);
 graded=await response(admin.post(`/api/departments/${department.id}/positions`).send({name:'Engineer',...pay,benefits:[meal,medical],initialGrades:[{name:'Grade I',basicMinor:200000,allowanceMinor:0,benefits:[gradeMeal]}]}),201);
 const grade=(await response(admin.get(`/api/positions/${graded.id}/grades`))).items[0];
 assert.deepEqual(grade.benefits,[gradeMeal]);assert.equal(grade.benefitMinor,15000);
 gradeEmployee=await createEmployee({departmentId:department.id,positionId:graded.id,jobGradeId:grade.id});
 const p=await profile(gradeEmployee.id);
 assert.deepEqual(p.benefits,[gradeMeal,medical]);assert.equal(p.benefitMinor,20000);
 await response(admin.patch(`/api/positions/${graded.id}/grades/${grade.id}`).send({name:'Grade I',basicMinor:200000,allowanceMinor:0,benefits:[]}));
 assert.deepEqual((await profile(gradeEmployee.id)).benefits,p.benefits);
 await response(admin.patch(`/api/positions/${position.id}`).send({name:'Senior officer',...pay,benefits:[]}));
 assert.deepEqual((await profile(employee.id)).benefits,[meal,medical]);
 const preserved=await response(admin.put(`/api/salary-profiles/${employee.id}`).send(pay));
 assert.deepEqual(preserved.benefits,[meal,medical]);
});

test('cash benefits accrue to gross, taxable income and configured pension; draft must be regenerated before approval',async()=>{
 await q("UPDATE payroll_settings SET tax_base='basic_plus_taxable_allowance',pension_base='basic_plus_pensionable_allowance',employee_pension_rate=5,company_pension_rate=10,absence_deduction_enabled=false,unpaid_leave_deduction_enabled=false");
 await q('INSERT INTO income_tax_brackets(from_minor,rate,fixed_deduction_minor) VALUES(0,10,0)');
 const period=await response(admin.post('/api/payroll/periods').send({month:'2026-11'}),201);
 const base=`/api/payroll/periods/${period.id}`;
 const entry=(await response(admin.get(base+'/entries'))).items.find(e=>e.employeeId===employee.id);
 assert.equal(entry.allowanceMinor,20000);assert.equal(entry.benefitMinor,15000);assert.deepEqual(entry.benefits,[meal,medical]);
 assert.equal(entry.grossMinor,135000);assert.equal(entry.taxableIncomeMinor,110000);assert.equal(entry.pensionableMinor,135000);assert.equal(entry.netMinor,117250);assert.equal(entry.employerCostMinor,148500);
 assert.ok(payrollCsv([entry]).includes('"Benefits"'));
 await assert.rejects(q('UPDATE payroll_entries SET benefit_minor=1 WHERE id=$1',[entry.id]),/check constraint/);
 const edited=await response(admin.patch(base+'/entries/'+entry.id).send({basicMinor:120000}));
 assert.equal(edited.grossMinor,155000);assert.deepEqual(edited.benefits,[meal,medical]);
 const altered=[{...meal,taxable:false},medical];
 await response(admin.put(`/api/salary-profiles/${employee.id}`).send({...pay,benefits:altered}));
 assert.equal((await admin.post(base+'/approve').send({})).status,409);
 assert.equal((await admin.patch(base+'/entries/'+entry.id).send({basicMinor:120000})).status,409);
 await response(admin.post(base+'/regenerate').send({}));
 const regenerated=(await response(admin.get(base+'/entries'))).items.find(e=>e.employeeId===employee.id);
 assert.equal(regenerated.taxableIncomeMinor,100000);assert.equal(regenerated.grossMinor,135000);
 await response(admin.post(base+'/approve').send({}));
 const path=base+'/entries/'+regenerated.id, frozen=await response(admin.get(path));
 assert.deepEqual(frozen.entry.benefits,altered);
 const snapshot=(await response(admin.get(base))).configSnapshot.entries.find(e=>e.employeeId===employee.id);
 assert.equal(snapshot.profile.benefitMinor,15000);assert.deepEqual(snapshot.profile.benefits,altered);
 await response(admin.put(`/api/salary-profiles/${employee.id}`).send({...pay,benefits:[]}));
 assert.deepEqual(await response(admin.get(path)),frozen);
});

test('basic-only tax and pension settings exclude cash benefits, independent of taxable flags',()=>{
 const result=computeEntry({settings:{taxBase:'basic',pensionBase:'basic',employeePensionRate:5,companyPensionRate:10},brackets:[{fromMinor:0,toMinor:null,rate:10,fixedDeductionMinor:0}],profile:{...pay,benefits:[meal,medical]}});
 assert.equal(result.grossMinor,135000);assert.equal(result.taxableIncomeMinor,100000);assert.equal(result.pensionableMinor,100000);
});
