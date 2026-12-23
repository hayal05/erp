import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';

process.env.NODE_ENV='test'; process.env.DATABASE_URL='postgres://unused/typed_allowances';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js'),{hashPassword}=await import('../src/services/password.js');
const {fingerprint}=await import('../src/services/changeRequests.js');
const {computeEntry}=await import('../src/services/payrollEngine.js');
const password='password-123', policy={tables:['departments','positions','position_job_grades','salary_profiles','payroll_entries']};
const name=(type,amountMinor,taxable)=>({type,amountMinor,taxable});
const transport=name('Transport',20000,false),meal=name('Meal',10000,true),phone=name('Phone',5000,false);
let admin,root,shift,legacyDepartment,legacyPosition,legacyEmployee,legacyGrade,hashBefore,hashAfter,department,position,employee,graded,gradeEmployee,n=0;
const pay={basicMinor:100000,allowanceTaxable:false,allowancePensionable:true,pensionApplies:true};
const response=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
const createEmployee=extra=>response(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test study',username:`allowance${++n}`,employeeCode:`TA-${n}`,fullName:`Employee ${n}`,startDate:'2020-01-01',password,shiftId:Number(shift),...extra}),201);
const profile=id=>response(admin.get(`/api/salary-profiles/${id}`));

before(async()=>{
 const dir=new URL('../../database/migrations/',import.meta.url),files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
 for(const f of files.filter(f=>f<'034_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
 legacyDepartment=Number((await q("INSERT INTO departments(name) VALUES('Legacy') RETURNING id")).rows[0].id);
 legacyPosition=Number((await q("INSERT INTO positions(department_id,name,basic_minor,allowance_minor,allowance_taxable) VALUES($1,'Legacy position',100000,15000,false) RETURNING id",[legacyDepartment])).rows[0].id);
 legacyGrade=Number((await q("INSERT INTO position_job_grades(position_id,name,basic_minor,allowance_minor) VALUES($1,'Legacy grade',120000,25000) RETURNING id",[legacyPosition])).rows[0].id);
 const uid=(await q("INSERT INTO users(username,full_name,password_hash,role) VALUES('typed.legacy','Legacy employee',$1,'employee') RETURNING id",[await hashPassword(password)])).rows[0].id;
 legacyEmployee=Number((await q("INSERT INTO employees(employee_code,user_id,start_date,shift_id,gender,date_of_birth,field_of_study,department_id,position_id) VALUES('LEGACY-TA',$1,'2020-01-01',$2,'male','1990-01-01','Economics',$3,$4) RETURNING id",[uid,shift,legacyDepartment,legacyPosition])).rows[0].id);
 await q('INSERT INTO salary_profiles(employee_id,basic_minor,allowance_minor,allowance_taxable) VALUES($1,100000,15000,false)',[legacyEmployee]);
 hashBefore=await fingerprint({query:q},policy);
 await db.exec(await fs.readFile(new URL(files.find(f=>f.startsWith('034_')),dir),'utf8'));
 hashAfter=await fingerprint({query:q},policy);
 await db.exec(await fs.readFile(new URL(files.find(f=>f.startsWith('035_')),dir),'utf8'));
 await db.exec(await fs.readFile(new URL('049_department_codes.sql',dir),'utf8'));
 root=(await seedAdmin({username:'root',password})).id;
 admin=await signIn(app,{username:'root',password});
});
after(()=>db.close());

test('migration preserves old salary values and pending request fingerprints',async()=>{
 assert.equal(hashBefore,hashAfter);
 const prior=await profile(legacyEmployee);assert.equal(prior.allowanceMinor,15000);assert.equal(prior.allowanceTaxable,false);assert.equal(prior.allowances,undefined);
 const positions=await response(admin.get(`/api/departments/${legacyDepartment}/positions`));assert.equal(positions.items[0].allowances,undefined);
 const grades=await response(admin.get(`/api/positions/${legacyPosition}/grades`));assert.equal(grades.items[0].allowances,undefined);
 await response(admin.patch(`/api/employees/${legacyEmployee}`).send({positionId:legacyPosition,jobGradeId:legacyGrade,applyPositionSalary:true}));
 const next=await profile(legacyEmployee);assert.equal(next.basicMinor,120000);assert.equal(next.allowanceMinor,25000);assert.equal(next.allowanceTaxable,false);assert.equal(next.allowances,undefined);
});

test('departments have no allowance column or API settings; create, list, edit and validate position types',async()=>{
 department=await response(admin.post('/api/departments').send({name:'Operations',allowances:[transport,meal]}),201);
 assert.equal(department.allowances,undefined);
 assert.equal((await q("SELECT count(*)::int n FROM information_schema.columns WHERE table_name='departments' AND column_name='allowances'")).rows[0].n,0);
 assert.equal((await response(admin.get('/api/departments?search=Operations'))).items[0].allowances,undefined);
 assert.equal((await response(admin.get(`/api/departments/${department.id}`))).allowances,undefined);
 for(const allowances of [[name('',100,true)],[name('Meal',-1,true)],[name('Meal',0,'false')],[meal,name(' meal ',100,false)],{},[name('One',9999999999999,true),meal]]){
  const r=await admin.post(`/api/departments/${department.id}/positions`).send({name:'Invalid types',...pay,allowances});assert.equal(r.status,400,JSON.stringify(r.body));assert.ok(r.body.error.details.fields.allowances);
 }
 position=await response(admin.post(`/api/departments/${department.id}/positions`).send({name:'Officer',...pay,allowances:[name('transport',30000,true),meal,phone]}),201);
 assert.equal(position.allowanceMinor,45000);assert.deepEqual(position.allowances,[name('transport',30000,true),meal,phone]);
 assert.equal(position.departmentAllowances,undefined);
 await assert.rejects(q('UPDATE positions SET allowances=$2::jsonb WHERE id=$1',[position.id,JSON.stringify([name('Meal',1.5,true)])]),/check constraint/);
 const listed=await response(admin.get(`/api/employees/positions?departmentId=${department.id}`));assert.deepEqual(listed.items[0].allowances,position.allowances);assert.equal(listed.items[0].departmentAllowances,undefined);
 await response(admin.patch(`/api/departments/${department.id}`).send({name:'Operations revised'}));
 const rename=await response(admin.patch(`/api/positions/${position.id}`).send({name:'Senior officer',...pay,allowanceMinor:45000}));
 assert.deepEqual(rename.allowances,position.allowances);
 assert.equal((await admin.patch(`/api/positions/${position.id}`).send({name:'Senior officer',...pay,allowanceMinor:100})).status,400);
 assert.equal((await admin.patch(`/api/positions/${position.id}`).send({name:'Senior officer',...pay,allowances:[meal,meal]})).status,400);
});

test('copy position and grade allowance types without double counting; leave existing salary snapshots untouched',async()=>{
 employee=await createEmployee({departmentId:department.id,positionId:position.id});
 const expected=[name('transport',30000,true),meal,phone];
 let p=await profile(employee.id);assert.deepEqual(p.allowances,expected);assert.equal(p.allowanceMinor,45000);assert.equal(p.allowanceTaxable,true);
 const form=await response(admin.get(`/api/employees/${employee.id}/salary-preview`));assert.deepEqual(form.allowances,expected);
 const common=name('Medical',7000,false);
 const gradeMeal=name('meal',20000,false);
 graded=await response(admin.post(`/api/departments/${department.id}/positions`).send({name:'Engineer',...pay,allowances:[transport,meal,common],initialGrades:[{name:'Grade I',basicMinor:200000,allowanceMinor:1,allowances:[gradeMeal]}]}),201);
 assert.equal(graded.requiresJobGrade,true);assert.equal(graded.basicMinor,0);assert.equal(graded.allowanceMinor,37000);
 const grade=(await response(admin.get(`/api/positions/${graded.id}/grades`))).items[0];assert.deepEqual(grade.allowances,[gradeMeal]);assert.equal(grade.allowanceMinor,20000);
 gradeEmployee=await createEmployee({departmentId:department.id,positionId:graded.id,jobGradeId:grade.id});
 p=await profile(gradeEmployee.id);assert.deepEqual(p.allowances,[transport,gradeMeal,common]);assert.equal(p.allowanceMinor,47000);assert.equal(p.allowanceTaxable,false);
 const changed=await response(admin.patch(`/api/positions/${graded.id}/grades/${grade.id}`).send({name:'Grade I',basicMinor:200000,allowanceMinor:0,allowances:[]}));
 assert.deepEqual(changed.allowances,[]);assert.equal(changed.allowanceMinor,0);assert.deepEqual((await profile(gradeEmployee.id)).allowances,p.allowances);
 const cleared=await response(admin.patch(`/api/positions/${position.id}`).send({name:'Senior officer',...pay,allowances:[]}));
 assert.equal(cleared.allowanceMinor,0);assert.deepEqual(cleared.allowances,[]);assert.deepEqual((await profile(employee.id)).allowances,expected);
});

test('payroll uses per-type taxability and freezes the breakdown on approval',async()=>{
 const p=await profile(employee.id);
 await q("UPDATE payroll_settings SET tax_base='basic_plus_taxable_allowance',pension_base='basic_plus_pensionable_allowance',employee_pension_rate=5,company_pension_rate=10,absence_deduction_enabled=false,unpaid_leave_deduction_enabled=false");
 await q('INSERT INTO income_tax_brackets(from_minor,rate,fixed_deduction_minor) VALUES(0,10,0)');
 const period=await response(admin.post('/api/payroll/periods').send({month:'2026-11'}),201);
 const base=`/api/payroll/periods/${period.id}`;
 const items=(await response(admin.get(base+'/entries'))).items;
 const entry=items.find(e=>e.employeeId===employee.id);
 assert.equal(entry.grossMinor,145000);assert.equal(entry.taxableIncomeMinor,140000);assert.equal(entry.incomeTaxMinor,14000);
 assert.equal(entry.pensionableMinor,145000);assert.deepEqual(entry.allowances,p.allowances);
 const gradeEntry=items.find(e=>e.employeeId===gradeEmployee.id);assert.equal(gradeEntry.taxableIncomeMinor,200000);
 const editPath=base+'/entries/'+entry.id;
 assert.equal((await admin.patch(editPath).send({allowanceMinor:1})).status,422);
 const edited=await response(admin.patch(editPath).send({basicMinor:120000}));assert.equal(edited.taxableIncomeMinor,160000);assert.equal(edited.allowanceMinor,45000);
 const altered=p.allowances.map(x=>({...x,taxable:!x.taxable}));
 const save={basicMinor:p.basicMinor,allowancePensionable:p.allowancePensionable,pensionApplies:p.pensionApplies,allowances:altered};
 await response(admin.put(`/api/salary-profiles/${employee.id}`).send(save));
 assert.equal((await admin.post(base+'/approve').send({})).status,409);
 const recalculated=await response(admin.patch(editPath).send({basicMinor:120000}));
 assert.equal(recalculated.taxableIncomeMinor,125000);assert.deepEqual(recalculated.allowances,altered);
 await response(admin.post(base+'/approve').send({}));
 const frozen=await response(admin.get(editPath));
 assert.deepEqual(frozen.entry.allowances,altered);
 const snapshot=(await response(admin.get(base))).configSnapshot.entries.find(e=>e.employeeId===employee.id);
 assert.deepEqual(snapshot.profile.allowances,altered);
 await response(admin.put(`/api/salary-profiles/${employee.id}`).send({...save,allowances:[transport]}));
 assert.deepEqual(await response(admin.get(editPath)),frozen);
 assert.equal((await admin.put(`/api/salary-profiles/${employee.id}`).send({...pay,allowanceMinor:1})).status,400);
});

test('basic-only tax setting still excludes every allowance, regardless of individual flags',()=>{
 const settings={taxBase:'basic',pensionBase:'basic',employeePensionRate:0,companyPensionRate:0};
 const result=computeEntry({settings,brackets:[{fromMinor:0,toMinor:null,rate:10,fixedDeductionMinor:0}],profile:{...pay,basicMinor:100000,allowanceMinor:30000,allowances:[transport,meal]}});
 assert.equal(result.taxableIncomeMinor,100000);assert.equal(result.grossMinor,130000);
});

test('typed changes are independently approved and permission protected',async()=>{
 const e=await createEmployee({username:'allowance.hr',departmentId:department.id});
 assert.equal((await profile(e.id)).saved,false,'Department assignment alone creates no salary or allowances');
 await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
 await q("INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,'hr',$2)",[e.userId,root]);
 const hr=await signIn(app,{username:e.username,password});
 const request=await response(hr.patch(`/api/positions/${position.id}`).send({name:'Senior officer',...pay,allowances:[phone]}),202);
 const positionList=()=>response(admin.get(`/api/departments/${department.id}/positions`));
 assert.deepEqual((await positionList()).items.find(p=>p.id===position.id).allowances,[]);
 assert.equal((await hr.post(`/api/change-requests/${request.requestId}/approve`).send({})).status,403);
 await response(admin.post(`/api/change-requests/${request.requestId}/approve`).send({}));
 assert.deepEqual((await positionList()).items.find(p=>p.id===position.id).allowances,[phone]);
 assert.equal((await hr.patch(`/api/positions/${position.id}`).send({name:'Senior officer',...pay,allowances:[meal,meal]})).status,400);
});
