import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/staff_loans';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {fingerprint}=await import('../src/services/changeRequests.js'),{approvalPolicy}=await import('../src/services/approvalPolicy.js');
const {staffLoanInstallments}=await import('../src/services/staffLoanSchedule.js');
const password='password-123',url='/api/staff-loans/types';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
let admin,hr,finance,employeeClient,scoped,root,employee,hrEmployee,type,periodId,payrollEntryId;
before(async()=>{
  const dir=new URL('../../database/migrations/',import.meta.url);
  const files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
  for(const f of files.filter(f=>f<'042_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
  root=(await seedAdmin({username:'root',password})).id;
  admin=await signIn(app,{username:'root',password});
  const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
  const dept=await reply(admin.post('/api/departments').send({name:'Operations'}),201);
  const create=async n=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'staffloan'+n,employeeCode:'SL-'+n,fullName:'Loan employee '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId:dept.id}),201);
  employee=await create(1);hrEmployee=await create(2);const financeEmployee=await create(3),scopedEmployee=await create(4);
  for(const e of [employee,hrEmployee,financeEmployee,scopedEmployee])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  for(const [e,role] of [[hrEmployee,'hr'],[financeEmployee,'finance']])await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
  const role=await reply(admin.post('/api/custom-access/roles').send({name:'Scoped Loan',activities:['staff_loans.read','staff_loans.types.manage']}),201);
  await reply(admin.post('/api/custom-access/employees/'+scopedEmployee.id+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
  // A paid period already exists before introducing any staff-loan table.
  periodId=(await q("INSERT INTO payroll_periods(period_month) VALUES('2026-01-01') RETURNING id")).rows[0].id;
  payrollEntryId=(await q(`INSERT INTO payroll_entries(period_id,employee_id,employee_code,employee_name,basic_minor,allowance_minor,gross_minor,taxable_income_minor,income_tax_rate,income_tax_fixed_deduction_minor,income_tax_minor,other_tax_minor,pensionable_minor,employee_pension_rate,employee_pension_minor,employer_pension_rate,employer_pension_minor,other_deductions_minor,net_minor,employer_cost_minor)
    VALUES($1,$2,'SL-1','Loan employee 1',100000,0,100000,100000,0,0,0,0,100000,0,0,0,0,0,100000,100000) RETURNING id`,[periodId,employee.id])).rows[0].id;
  await q("UPDATE payroll_periods SET status='approved',config_snapshot='{}',approved_at=now(),approved_by_user_id=$2 WHERE id=$1",[periodId,root]);
  await q("UPDATE payroll_periods SET status='paid',paid_on='2026-01-31',paid_by_user_id=$2 WHERE id=$1",[periodId,root]);
  const policies=[approvalPolicy('POST','/api/payroll/periods'),approvalPolicy('POST','/api/payroll/periods/1/pay')];
  const old=await Promise.all(policies.map(p=>fingerprint({query:q},p)));
  await db.exec(await fs.readFile(new URL('042_staff_loans.sql',dir),'utf8'));
  assert.deepEqual(await Promise.all(policies.map(p=>fingerprint({query:q},p))),old);
  hr=await signIn(app,{username:hrEmployee.username,password});
  finance=await signIn(app,{username:financeEmployee.username,password});
  scoped=await signIn(app,{username:scopedEmployee.username,password});
  employeeClient=await signIn(app,{username:employee.username,password});
});
after(()=>db.close());

test('migration starts empty; only authorized managers read or configure loan types',async()=>{
  for(const table of ['staff_loan_types','staff_loans','staff_loan_installments','staff_loan_transactions','staff_loan_adjustments']){
    assert.equal(Number((await q('SELECT count(*) FROM '+table)).rows[0].count),0);
  }
  assert.deepEqual(await reply(admin.get(url)),{canManage:true,items:[]});
  assert.deepEqual(await reply(finance.get(url)),{canManage:false,items:[]});
  assert.deepEqual(await reply(scoped.get(url)),{canManage:false,items:[]});
  await reply(employeeClient.get(url),403);
  await reply(scoped.post(url).send({name:'Restricted'}),403);
  await reply(finance.post(url).send({name:'Restricted'}),403);
  await reply(admin.post(url).send({name:'  '}),400);
  type=await reply(admin.post(url).send({name:'Emergency',description:'Emergency loan'}),201);
  assert.deepEqual([type.name,type.active,type.version],['Emergency',true,1]);
  await reply(admin.post(url).send({name:' emergency '}),409);
  assert.equal((await reply(finance.get(url))).items[0].name,'Emergency');
  assert.equal((await reply(scoped.get(url))).items[0].name,'Emergency');
});
test('HR configuration follows the existing independent approval workflow',async()=>{
  const req=await reply(hr.post(url).send({name:'Education'}),202);
  assert.equal((await reply(admin.get(url))).items.length,1);
  await reply(hr.post('/api/change-requests/'+req.requestId+'/approve').send({}),403);
  await reply(admin.post('/api/change-requests/'+req.requestId+'/approve').send({}));
  assert.equal((await reply(admin.get(url))).items.length,2);
  const pending=await reply(hr.patch(url+'/'+type.id).send({version:1,name:'Emergency support'}),202);
  assert.equal((await reply(admin.get(url))).items.find(t=>t.id===type.id).name,'Emergency');
  await reply(admin.post('/api/change-requests/'+pending.requestId+'/approve').send({}));
  type=(await reply(admin.get(url))).items.find(t=>t.id===type.id);
  assert.equal(type.name,'Emergency support');assert.equal(type.version,2);
  await reply(admin.patch(url+'/'+type.id).send({version:1,active:false}),409);
  assert.ok((await q("SELECT action FROM audit_logs WHERE entity_type='staff_loan_type'")).rows.some(r=>r.action==='staff_loan_type.update'));
  const activity=await reply(admin.get('/api/audit-history?area=staff_loans'));
  assert.ok(activity.items.some(r=>r.action==='staff_loan_type.update'));
  await reply(scoped.get('/api/audit-history?area=staff_loans'),403);
  await reply(finance.get('/api/audit-history?area=staff_loans'),403);
});
test('database safeguards custom terms, immutable repayment history and exact balances',async()=>{
  const createLoan=(months=18,principal=180001)=>q(`INSERT INTO staff_loans(employee_id,loan_type_id,loan_type_name,purpose,principal_minor,repayment_months,repayment_start_month,created_by_user_id)
    VALUES($1,$2,$3,'Emergency expense',$4,$5,'2026-12-01',$6) RETURNING id`,[employee.id,type.id,type.name,principal,months,root]);
  for(const months of [0,-1,2.5,180002])await assert.rejects(createLoan(months));
  const loanId=(await createLoan()).rows[0].id;
  const loan2=(await createLoan(36)).rows[0].id;
  assert.notEqual(loanId,loan2);
  const terms={principalMinor:180001,repaymentMonths:18,repaymentStartMonth:'2026-12-01'};
  for(const i of staffLoanInstallments(terms))await q('INSERT INTO staff_loan_installments(loan_id,schedule_version,installment_no,due_month,amount_minor) VALUES($1,1,$2,$3,$4)',[loanId,i.installmentNo,i.dueMonth,i.amountMinor]);
  assert.equal(Number((await q('SELECT sum(amount_minor) FROM staff_loan_installments WHERE loan_id=$1',[loanId])).rows[0].sum),180001);
  await assert.rejects(q("INSERT INTO staff_loan_installments(loan_id,schedule_version,installment_no,due_month,amount_minor) VALUES($1,1,1,'2028-01-01',1)",[loanId]));
  const balance=async()=>Number((await q('SELECT outstanding_minor FROM staff_loan_balances WHERE loan_id=$1',[loanId])).rows[0].outstanding_minor);
  const transaction=(kind,amount,key,entry=null)=>q(`INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,request_key,transaction_date,recorded_by_user_id,payroll_entry_id)
    VALUES($1,$2,$3,$4,'2026-12-01',$5,$6) RETURNING id`,[loanId,kind,amount,key,root,entry]);
  assert.equal(await balance(),0);
  await assert.rejects(transaction('direct_repayment',1,'unfunded'));
  await assert.rejects(transaction('disbursement',180001,'unapproved'));
  await q("UPDATE staff_loans SET status='approved',submitted_by_user_id=$2,submitted_at=now(),approved_by_user_id=$3,approved_at=now() WHERE id=$1",[loanId,hrEmployee.userId,root]);
  await assert.rejects(transaction('disbursement',180000,'wrong-amount'));
  const disbursement=(await transaction('disbursement',180001,'fund-1')).rows[0].id;
  assert.equal(await balance(),180001);
  await q("UPDATE staff_loans SET status='active' WHERE id=$1",[loanId]);
  await assert.rejects(q('UPDATE staff_loans SET principal_minor=1 WHERE id=$1',[loanId]));
  await assert.rejects(q('UPDATE staff_loans SET employee_id=$2 WHERE id=$1',[loanId,hrEmployee.id]));
  await assert.rejects(transaction('disbursement',180001,'fund-2'));
  await assert.rejects(transaction('direct_repayment',180002,'overpayment'));
  await assert.rejects(transaction('payroll_repayment',10000,'without-entry'));
  await assert.rejects(transaction('payroll_repayment',10000,'old-payroll',payrollEntryId));
  // No live payroll integration: exercise the future reference constraint using SQL only.
  await transaction('direct_repayment',10000,'payment-1');
  await assert.rejects(transaction('direct_repayment',10000,'payment-1'));
  assert.equal(await balance(),170001);
  await assert.rejects(q('UPDATE staff_loan_transactions SET amount_minor=1 WHERE id=$1',[disbursement]));
  await assert.rejects(q('DELETE FROM staff_loan_transactions WHERE id=$1',[disbursement]));
  await transaction('direct_repayment',170001,'payment-final');
  assert.equal(await balance(),0);
  await assert.rejects(transaction('direct_repayment',1,'after-final'));
  assert.equal(Number((await q('SELECT net_minor FROM payroll_entries WHERE id=$1',[payrollEntryId])).rows[0].net_minor),100000);
});
test('deactivating or renaming a loan type does not change existing loan history',async()=>{
  const before=(await q('SELECT loan_type_name,principal_minor FROM staff_loans WHERE loan_type_id=$1 ORDER BY id',[type.id])).rows;
  type=await reply(admin.patch(url+'/'+type.id).send({version:type.version,name:'Archived support',active:false}));
  assert.equal(type.active,false);
  assert.ok(!(await reply(finance.get(url))).items.some(t=>t.id===type.id));
  assert.ok((await reply(admin.get(url))).items.some(t=>t.id===type.id&&!t.active));
  assert.deepEqual((await q('SELECT loan_type_name,principal_minor FROM staff_loans WHERE loan_type_id=$1 ORDER BY id',[type.id])).rows,before);
  await assert.rejects(q('DELETE FROM staff_loan_types WHERE id=$1',[type.id]));
  await reply(admin.post('/api/staff-loans').send({employeeId:employee.id}),404);
});
