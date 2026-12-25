import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
process.env.NODE_ENV='test';process.env.DATABASE_URL='postgres://unused/staff_loans';
const db=new PGlite({extensions:{btree_gist}}),q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {app}=await import('../src/server.js'),{seedAdmin}=await import('../src/db/seed.js'),{signIn}=await import('./hrClient.js');
const {fingerprint}=await import('../src/services/changeRequests.js'),{approvalPolicy}=await import('../src/services/approvalPolicy.js');
const {staffLoanInstallments}=await import('../src/services/staffLoanSchedule.js');
const {companyDate}=await import('../src/services/attendance.js');
const {loadDashboardIssueRecords}=await import('../src/services/dashboardIssues.js');
const password='password-123',url='/api/staff-loans/types';
const reply=async(p,status=200)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r.body));return r.body;};
let admin,hr,finance,employeeClient,scoped,scopedManager,scopedReviewer,root,employee,hrEmployee,financeEmployee,outside,type,periodId,payrollEntryId;
before(async()=>{
  const dir=new URL('../../database/migrations/',import.meta.url);
  const files=(await fs.readdir(dir)).filter(f=>f.endsWith('.sql')).sort();
  for(const f of files.filter(f=>f<'042_'))await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 await db.exec(await fs.readFile(new URL('049_department_codes.sql',dir),'utf8'));
  root=(await seedAdmin({username:'root',password})).id;
  admin=await signIn(app,{username:'root',password});
  const shift=(await q("INSERT INTO shifts(name,start_time,end_time) VALUES('Day','08:00','17:00') RETURNING id")).rows[0].id;
  const dept=await reply(admin.post('/api/departments').send({name:'Operations'}),201);
  const create=async n=>reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'staffloan'+n,employeeCode:'SL-'+n,fullName:'Loan employee '+n,startDate:'2020-01-01',password,shiftId:Number(shift),departmentId:dept.id}),201);
  employee=await create(1);hrEmployee=await create(2);financeEmployee=await create(3);const scopedEmployee=await create(4);
  for(const e of [employee,hrEmployee,financeEmployee,scopedEmployee])await q('UPDATE users SET must_change_password=false WHERE id=$1',[e.userId]);
  for(const [e,role] of [[hrEmployee,'hr'],[financeEmployee,'finance']])await q('INSERT INTO access_grants(user_id,access_role,granted_by_user_id) VALUES($1,$2,$3)',[e.userId,role,root]);
  const otherDept=await reply(admin.post('/api/departments').send({name:'Other department'}),201);
  outside=await reply(admin.post('/api/employees').send({gender:'male',dateOfBirth:'1990-01-01',fieldOfStudy:'Test',username:'staffloanoutside',employeeCode:'SL-OUT',fullName:'Outside borrower',startDate:'2020-01-01',password,shiftId:Number(shift),departmentId:otherDept.id}),201);
  const manager=await create(5);
  await q('UPDATE users SET must_change_password=false WHERE id=$1',[manager.userId]);
  const managerRole=await reply(admin.post('/api/custom-access/roles').send({name:'Loan registrar',activities:['staff_loans.manage']}),201);
  await reply(admin.post('/api/custom-access/employees/'+manager.id+'/custom-grants').send({roleId:managerRole.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
  const role=await reply(admin.post('/api/custom-access/roles').send({name:'Scoped Loan',activities:['staff_loans.read','staff_loans.types.manage']}),201);
  await reply(admin.post('/api/custom-access/employees/'+scopedEmployee.id+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
  const reviewer=await create(6);
  await q('UPDATE users SET must_change_password=false WHERE id=$1',[reviewer.userId]);
  const reviewerRole=await reply(admin.post('/api/custom-access/roles').send({name:'Loan reviewer',activities:['staff_loans.approve']}),201);
  await reply(admin.post('/api/custom-access/employees/'+reviewer.id+'/custom-grants').send({roleId:reviewerRole.id,scopeType:'departments',departmentIds:[dept.id],employeeIds:[]}),201);
  // A paid period already exists before introducing any staff-loan table.
  periodId=(await q("INSERT INTO payroll_periods(period_month) VALUES('2026-01-01') RETURNING id")).rows[0].id;
  payrollEntryId=(await q(`INSERT INTO payroll_entries(period_id,employee_id,employee_code,employee_name,basic_minor,allowance_minor,gross_minor,taxable_income_minor,income_tax_rate,income_tax_fixed_deduction_minor,income_tax_minor,other_tax_minor,pensionable_minor,employee_pension_rate,employee_pension_minor,employer_pension_rate,employer_pension_minor,other_deductions_minor,net_minor,employer_cost_minor)
    VALUES($1,$2,'SL-1','Loan employee 1',100000,0,100000,100000,0,0,0,0,100000,0,0,0,0,0,100000,100000) RETURNING id`,[periodId,employee.id])).rows[0].id;
  await q("UPDATE payroll_periods SET status='approved',config_snapshot='{}',approved_at=now(),approved_by_user_id=$2 WHERE id=$1",[periodId,root]);
  await q("UPDATE payroll_periods SET status='paid',paid_on='2026-01-31',paid_by_user_id=$2 WHERE id=$1",[periodId,root]);
  const policies=[approvalPolicy('POST','/api/payroll/periods'),approvalPolicy('POST','/api/payroll/periods/1/pay')];
  const old=await Promise.all(policies.map(p=>fingerprint({query:q},p)));
  for(const f of ['042_staff_loans.sql','043_staff_loan_workflow.sql','044_staff_loan_payroll.sql','045_staff_loan_servicing.sql'])await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
  assert.deepEqual(await Promise.all(policies.map(p=>fingerprint({query:q},p))),old);
  hr=await signIn(app,{username:hrEmployee.username,password});
  finance=await signIn(app,{username:financeEmployee.username,password});
  scoped=await signIn(app,{username:scopedEmployee.username,password});
  scopedManager=await signIn(app,{username:manager.username,password});
  scopedReviewer=await signIn(app,{username:reviewer.username,password});
  employeeClient=await signIn(app,{username:employee.username,password});
});
after(()=>db.close());

test('migration starts empty; only authorized managers read or configure loan types',async()=>{
  for(const table of ['staff_loan_types','staff_loans','staff_loan_installments','staff_loan_transactions','staff_loan_adjustments','staff_loan_workflow_events']){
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
  assert.deepEqual((await reply(finance.get('/api/audit-history?area=staff_loans'))).items,[]);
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
  const transaction=(kind,amount,key,entry=null,date='2026-12-01')=>q(`INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,request_key,transaction_date,recorded_by_user_id,payroll_entry_id,payment_method,payment_reference)
    VALUES($1,$2,$3,$4,$9,$5,$6,$7,$8) RETURNING id`,[loanId,kind,amount,key,root,entry,kind!=='payroll_repayment'?'cash':null,kind!=='payroll_repayment'?key:null,date]);
  assert.equal(await balance(),0);
  await assert.rejects(transaction('direct_repayment',1,'unfunded'));
  await assert.rejects(transaction('disbursement',180001,'unapproved'));
  await assert.rejects(q("UPDATE staff_loans SET status='approved',submitted_by_user_id=$2,submitted_at=now(),approved_by_user_id=$3,approved_at=now() WHERE id=$1",[loanId,root,hrEmployee.userId]));
  await assert.rejects(q("UPDATE staff_loans SET status='pending',submitted_by_user_id=$2,submitted_at=now() WHERE id=$1",[loan2,root])); // incomplete schedule
  await q("UPDATE staff_loans SET status='pending',submitted_by_user_id=$2,submitted_at=now() WHERE id=$1",[loanId,root]);
  await assert.rejects(q("UPDATE staff_loan_installments SET amount_minor=1 WHERE loan_id=$1",[loanId]));
  await q("UPDATE staff_loans SET status='approved',approved_by_user_id=$2,approved_at=now() WHERE id=$1",[loanId,hrEmployee.userId]);
  await assert.rejects(q("UPDATE staff_loans SET status='active' WHERE id=$1",[loanId]));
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
  // Direct history remains immutable; no loan can post to an unrelated old payroll.
  await transaction('direct_repayment',10000,'payment-1');
  await assert.rejects(transaction('direct_repayment',10000,'payment-1'));
  assert.equal(await balance(),170001);
  await assert.rejects(q("UPDATE staff_loans SET status='repaid' WHERE id=$1",[loanId]));
  await assert.rejects(q('UPDATE staff_loan_transactions SET amount_minor=1 WHERE id=$1',[disbursement]));
  await assert.rejects(q('DELETE FROM staff_loan_transactions WHERE id=$1',[disbursement]));
  await transaction('direct_repayment',170001,'payment-final',null,'2026-12-02');
  assert.equal(await balance(),0);
  await q("UPDATE staff_loans SET status='repaid' WHERE id=$1",[loanId]);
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
  const closed=(await q("SELECT id,version FROM staff_loans WHERE status='repaid' LIMIT 1")).rows[0];
  await reply(admin.post('/api/staff-loans/'+closed.id+'/repay').send({version:closed.version,amountMinor:1,paidOn:companyDate(),paymentMethod:'cash',paymentReference:'repaid-loan'}),409);
});

test('Phase 2: active employee search is scoped, and direct registration saves only a draft',async()=>{
  const base='/api/staff-loans';
  const position=(await q("INSERT INTO positions(department_id,name) VALUES($1,'Operations officer') RETURNING id",[employee.departmentId])).rows[0];
  await q("UPDATE employees SET position_id=$2,job_title='Previous title' WHERE id=$1",[employee.id,position.id]);
  await q("UPDATE employees SET job_title='Legacy title' WHERE id=$1",[outside.id]);
  const education=(await reply(admin.get(url))).items.find(t=>t.name==='Education');
  const body={employeeId:employee.id,loanTypeId:education.id,purpose:'Course fees',principalMinor:100001,repaymentMonths:24,repaymentStartMonth:'2026-12-01',remarks:'Private note'};
  await reply(employeeClient.get(base),403);
  await reply(finance.get(base+'/employees?search=SL'),403);
  await reply(scopedManager.get(base+'/employees'),400);
  const eligible=await reply(scopedManager.get(base+'/employees?search=SL-1'));
  assert.equal(eligible.items.length,1);assert.equal(eligible.items[0].id,employee.id);
  assert.equal((await reply(scopedManager.get(base+'/employees?search=outside'))).total,0);
  assert.equal((await reply(hr.get(base+'/employees?search=outside'))).items[0].id,outside.id);
  await reply(finance.post(base).send(body),403);
  await reply(scoped.post(base).send(body),403);
  await reply(scopedManager.post(base).send({...body,employeeId:outside.id}),404);
  await reply(hr.post(base).send({...body,loanTypeId:type.id}),400); // inactive type
  await reply(hr.post(base).send({...body,repaymentMonths:0}),400);
  await reply(hr.post(base).send({...body,repaymentStartMonth:'2026-12-15'}),400);
  const loan=await reply(scopedManager.post(base).send({...body,status:'active',outstandingMinor:100001,approvedBy:root}),201);
  assert.equal(loan.status,'draft');assert.equal(loan.outstandingMinor,0);
  assert.equal(loan.disbursedMinor,0);assert.equal(loan.repaidMinor,0);assert.equal(loan.repaymentMonths,24);assert.equal(loan.canEdit,true);
  assert.equal(loan.quote.repaymentEndMonth,'2028-11-01');
  const schedule=await reply(scopedManager.get(base+'/'+loan.id+'/installments?page=2&pageSize=20'));
  assert.equal(schedule.total,24);assert.equal(schedule.items.length,4);
  assert.equal(schedule.items.at(-1).amountMinor,loan.quote.finalMinor);
  assert.equal(Number((await q('SELECT sum(amount_minor) FROM staff_loan_installments WHERE loan_id=$1',[loan.id])).rows[0].sum),body.principalMinor);
  assert.equal((await reply(finance.get(base+'/'+loan.id))).canEdit,false);
  const outsideLoan=await reply(hr.post(base).send({...body,employeeId:outside.id}),201);
  await reply(scopedManager.get(base+'/'+outsideLoan.id),404);
  await reply(scopedManager.get(base+'/'+outsideLoan.id+'/installments'),404);
  const filtered=await reply(scopedManager.get(base+'?search=SL-1&status=draft&loanTypeId='+education.id));
  assert.equal(filtered.total,1);
  assert.equal(filtered.items[0].id,loan.id);
  assert.equal(filtered.items[0].employeeCode,'SL-1');
  assert.equal(filtered.items[0].disbursedOn,null);
  assert.equal(filtered.items[0].departmentName,'Operations');
  assert.equal(filtered.items[0].positionName,'Operations officer');
  assert.equal(filtered.items[0].jobTitle,'Previous title');
  await q("UPDATE positions SET name='Senior operations officer' WHERE id=$1",[position.id]);
  const refreshed=await reply(scopedManager.get(base+'?search=SL-1&status=draft&loanTypeId='+education.id));
  assert.equal(refreshed.items[0].positionName,'Senior operations officer');
  assert.deepEqual(filtered.summary,{total:1,drafts:1,active:0,paused:0,overdue:0,reservedMinor:'0',outstandingMinor:'0'});
  assert.equal((await reply(scopedManager.get(base+'?search=Outside'))).total,0);
  const allFinance=await reply(finance.get(base+'?search='+outsideLoan.loanCode));
  assert.equal(allFinance.total,1);assert.equal(allFinance.items[0].id,outsideLoan.id);
  assert.equal(allFinance.items[0].departmentName,'Other department');
  assert.equal(allFinance.items[0].positionName,null);
  assert.equal(allFinance.items[0].jobTitle,'Legacy title');
  const edit={...body,version:loan.version,repaymentMonths:36,purpose:'Updated course fees'};
  await reply(finance.patch(base+'/'+loan.id).send(edit),403);
  await reply(scopedManager.patch(base+'/'+outsideLoan.id).send(edit),404);
  const updated=await reply(scopedManager.patch(base+'/'+loan.id).send({...edit,employeeId:outside.id}));
  assert.equal(updated.employeeId,employee.id);assert.equal(updated.scheduleVersion,2);assert.equal(updated.version,2);
  assert.equal(updated.repaymentMonths,36);assert.equal(updated.quote.repaymentEndMonth,'2029-11-01');
  await reply(scopedManager.patch(base+'/'+loan.id).send(edit),409);
  const schedules=(await q('SELECT schedule_version,count(*)::int n,sum(amount_minor)::bigint total FROM staff_loan_installments WHERE loan_id=$1 GROUP BY schedule_version ORDER BY schedule_version',[loan.id])).rows;
  assert.deepEqual(schedules.map(r=>[r.schedule_version,r.n,Number(r.total)]),[[1,24,100001],[2,36,100001]]);
  assert.equal((await reply(admin.get(base+'/'+loan.id))).status,'draft');
  assert.equal(Number((await q('SELECT count(*) FROM staff_loan_transactions WHERE loan_id=$1',[loan.id])).rows[0].count),0);
  assert.equal(Number((await q('SELECT net_minor FROM payroll_entries WHERE id=$1',[payrollEntryId])).rows[0].net_minor),100000);
  const activity=await reply(scopedManager.get('/api/audit-history?area=staff_loans'));
  assert.ok(activity.items.some(r=>r.type==='staff_loan'&&String(r.recordId)===String(loan.id)));
  assert.ok(!activity.items.some(r=>r.type==='staff_loan'&&String(r.recordId)===String(outsideLoan.id)));
  assert.ok(!JSON.stringify(activity).includes('Private note'));
  await reply(scopedManager.post(base+'/'+loan.id+'/approve').send({version:updated.version}),403);
  await reply(admin.post(base+'/'+loan.id+'/disburse').send({version:updated.version,paidOn:companyDate(),paymentMethod:'cash',paymentReference:'V-001'}),409);
});

test('Phase 3: independent approval and confirmed disbursement activate exactly once and preserve payroll',async()=>{
  const base='/api/staff-loans',today=companyDate(),start=today.slice(0,7)+'-01';
  const education=(await reply(admin.get(url))).items.find(t=>t.name==='Education');
  const body={employeeId:employee.id,loanTypeId:education.id,purpose:'Household expense',principalMinor:6000001,repaymentMonths:36,repaymentStartMonth:start};
  const create=(client,changes={})=>reply(client.post(base).send({...body,...changes}),201);
  const action=(client,loan,name,extra={})=>client.post(base+'/'+loan.id+'/'+name).send({version:loan.version,...extra});
  const before=(await q('SELECT to_jsonb(p) AS record FROM payroll_entries p WHERE id=$1',[payrollEntryId])).rows[0].record;
  const draft=await create(hr);
  assert.ok(draft.canSubmit);assert.equal(draft.canApprove,false);
  await reply(action(finance,draft,'submit'),403);
  const pending=await reply(action(hr,draft,'submit',{note:'Request sent'}));
  assert.equal(pending.status,'pending');assert.equal(pending.outstandingMinor,0);assert.equal(pending.canEdit,false);
  await reply(action(hr,pending,'approve'),403);
  await reply(action(finance,pending,'approve'),403);
  await reply(action(admin,draft,'approve'),409);
  await reply(hr.patch(base+'/'+draft.id).send({...body,version:pending.version}),409);
  assert.equal((await reply(scopedReviewer.get(base+'/'+draft.id))).canApprove,true);
  const approved=await reply(action(scopedReviewer,pending,'approve',{note:'Verified terms'}));
  assert.equal(approved.status,'approved');assert.equal(approved.disbursedMinor,0);assert.equal(approved.outstandingMinor,0);
  assert.equal((await reply(finance.get(base+'?search='+draft.loanCode))).items[0].disbursedOn,null);
  assert.equal((await reply(finance.get(base+'/'+draft.id))).canDisburse,true);
  const payment={paidOn:today,paymentMethod:'bank_transfer',paymentReference:'VOUCHER-164',note:'Payment confirmed'};
  await reply(action(scopedReviewer,approved,'disburse',payment),403);
  await reply(action(hr,approved,'disburse',payment),403);
  await reply(action(finance,approved,'disburse',{...payment,paidOn:'1900-01-01'}),400);
  await reply(action(finance,approved,'disburse',{...payment,paidOn:'9999-01-01'}),400);
  await reply(action(finance,approved,'disburse',{...payment,paymentReference:''}),400);
  const active=await reply(action(finance,approved,'disburse',{...payment,amountMinor:1,status:'repaid'}));
  assert.equal(active.status,'active');assert.equal(active.principalMinor,body.principalMinor);
  assert.equal(active.outstandingMinor,body.principalMinor);assert.equal(active.disbursedMinor,body.principalMinor);
  assert.equal(active.disbursement.paidOn,today);assert.equal(active.disbursement.paymentReference,payment.paymentReference);
  const fundedList=await reply(finance.get(base+'?search='+active.loanCode));
  assert.equal(fundedList.total,1);assert.equal(fundedList.items[0].disbursedOn,payment.paidOn);
  // Fully repaid loans retain the immutable disbursement date, not the latest repayment date.
  const repaidList=await reply(finance.get(base+'?status=repaid&search=SL-1'));
  assert.equal(repaidList.total,1);assert.equal(repaidList.items[0].disbursedOn,'2026-12-01');
  assert.deepEqual(active.history.map(e=>e.action),['submit','approve','disburse']);
  assert.equal(active.canDisburse,false);
  await reply(action(finance,approved,'disburse',payment),409);
  await reply(action(finance,active,'disburse',payment),409);
  await reply(action(admin,active,'cancel',{note:'No'}),409);
  assert.equal(Number((await q("SELECT count(*) FROM staff_loan_transactions WHERE loan_id=$1 AND kind='disbursement'",[active.id])).rows[0].count),1);
  await assert.rejects(q('UPDATE staff_loan_workflow_events SET note=$2 WHERE loan_id=$1',[active.id,'Changed']));
  assert.deepEqual((await q('SELECT to_jsonb(p) AS record FROM payroll_entries p WHERE id=$1',[payrollEntryId])).rows[0].record,before);
  const audit=await reply(finance.get('/api/audit-history?area=staff_loans'));
  assert.ok(audit.items.some(e=>e.action==='staff_loan.disburse'&&e.recordId===String(active.id)));
  assert.ok(!JSON.stringify(audit).includes(payment.paymentReference));
  assert.ok(!audit.items.some(e=>e.type==='staff_loan_type'));
  assert.equal(audit.summary.approved?.id,String(active.id)); // disbursement is not an unapproved edit


  // Borrower, original creator and submitting user are never independent reviewers.
  const own=await create(admin,{employeeId:hrEmployee.id});
  const ownPending=await reply(action(admin,own,'submit'));
  await reply(action(admin,ownPending,'approve'),403);
  await reply(action(hr,ownPending,'approve'),403);
  await reply(action(scopedReviewer,ownPending,'reject',{note:''}),400);
  const rejected=await reply(action(scopedReviewer,ownPending,'reject',{note:'Not eligible'}));
  assert.equal(rejected.status,'rejected');assert.equal(rejected.disbursedMinor,0);
  assert.equal(rejected.history.at(-1).note,'Not eligible');
  await reply(action(scopedReviewer,rejected,'approve'),409);
  const outsideDraft=await create(hr,{employeeId:outside.id});
  const outsidePending=await reply(action(hr,outsideDraft,'submit'));
  await reply(action(scopedReviewer,outsidePending,'approve'),404);
  const outsideApproved=await reply(action(admin,outsidePending,'approve'));
  await reply(action(admin,outsideApproved,'disburse',payment),403); // approver cannot record disbursement
  const cancelled=await reply(action(admin,outsideApproved,'cancel',{note:'Payment not issued'}));
  assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.outstandingMinor,0);
  await reply(action(finance,cancelled,'disburse',payment),409);

  const borrowerFinance=await create(hr,{employeeId:financeEmployee.id});
  const borrowerPending=await reply(action(hr,borrowerFinance,'submit'));
  const borrowerApproved=await reply(action(admin,borrowerPending,'approve'));
  await reply(action(finance,borrowerApproved,'disburse',payment),403);
  const cancelledDraft=await create(hr);
  await reply(action(hr,cancelledDraft,'cancel',{note:''}),400);
  const removed=await reply(action(hr,cancelledDraft,'cancel',{note:'Withdrawn'}));
  assert.equal(removed.status,'cancelled');assert.equal(removed.history.length,1);
  const suspendedDraft=await create(hr,{employeeId:outside.id});
  const suspendedPending=await reply(action(hr,suspendedDraft,'submit'));
  const suspendedApproved=await reply(action(admin,suspendedPending,'approve'));
  await reply(admin.post('/api/employees/'+outside.id+'/suspend').send({reason:'Test suspension'}));
  assert.equal((await reply(finance.get(base+'/'+suspendedApproved.id))).canDisburse,false);
  await reply(action(finance,suspendedApproved,'disburse',payment),403);
  assert.equal((await reply(admin.get(base+'/'+suspendedApproved.id))).outstandingMinor,0);
});

test('Phase 4: draft loan deductions, reservation, stale draft, exact paid ledger, closure and history',async()=>{
  const base='/api/staff-loans',payroll='/api/payroll/periods',today=companyDate(),start=today.slice(0,7)+'-01';
  const monthAt=n=>{const d=new Date(start+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);};
  const typeId=(await reply(admin.get(url))).items.find(t=>t.name==='Education').id;
  const borrower=financeEmployee;
  const loanPath=id=>base+'/'+id;
  let loan=await reply(admin.post(base).send({employeeId:borrower.id,loanTypeId:typeId,purpose:'Payroll integration test',principalMinor:300001,repaymentMonths:3,repaymentStartMonth:start}),201);
  loan=await reply(admin.post(loanPath(loan.id)+'/submit').send({version:loan.version}));
  loan=await reply(hr.post(loanPath(loan.id)+'/approve').send({version:loan.version}));
  loan=await reply(admin.post(loanPath(loan.id)+'/disburse').send({version:loan.version,paidOn:today,paymentMethod:'cash',paymentReference:'PAYROLL-LOAN-TEST'}));
  const id=loan.id;
  const before=(await q('SELECT to_jsonb(p) AS record FROM payroll_entries p WHERE id=$1',[payrollEntryId])).rows[0].record;
  const state=()=>reply(admin.get(loanPath(id)));
  const history=()=>reply(admin.get(loanPath(id)+'/repayments'));
  await reply(employeeClient.get(loanPath(id)+'/repayments'),403);
  await q("UPDATE payroll_settings SET employee_pension_rate=0,company_pension_rate=0,absence_deduction_enabled=false,unpaid_leave_deduction_enabled=false,currency_code='ETB'");
  await q('DELETE FROM income_tax_brackets');await q('INSERT INTO income_tax_brackets(from_minor,rate) VALUES(0,0)');
  await q('INSERT INTO salary_profiles(employee_id,basic_minor,allowance_minor,pension_applies) SELECT id,0,0,false FROM employees WHERE status=\'active\' ON CONFLICT(employee_id) DO UPDATE SET basic_minor=0,allowance_minor=0,pension_applies=false');
  const salary=amount=>q('UPDATE salary_profiles SET basic_minor=$2 WHERE employee_id=$1',[borrower.id,amount]);
  await salary(70000);
  await q("INSERT INTO deduction_items(employee_id,kind,name,amount_minor,recurring) VALUES($1,'loan','Legacy manual deduction',10000,true)",[borrower.id]);
  const generate=month=>reply(admin.post(payroll).send({month}),201);
  const entry=async p=>(await reply(admin.get(payroll+'/'+p.id+'/entries'))).items.find(e=>e.employeeId===borrower.id);
  const detail=async p=>reply(admin.get(payroll+'/'+p.id+'/entries/'+(await entry(p)).id));
  const check=async(p,amount,net)=>{
    const d=await detail(p),auto=d.items.filter(i=>i.kind==='staff_loan_repayment'),manual=d.items.filter(i=>i.kind==='loan');
    assert.deepEqual(auto.map(i=>[i.sourceId,i.amountMinor]),amount?[[id,amount]]:[]);
    assert.equal(manual[0].amountMinor,10000);assert.equal(d.entry.otherDeductionsMinor,amount+10000);assert.equal(d.entry.netMinor,net);
    return d;
  };
  // Month before disbursement is ineligible even if payroll is generated later.
  const priorMonth=monthAt(-1);
  if(priorMonth!=='2026-01'){
    const prior=await generate(priorMonth);await check(prior,0,60000);
    await reply(admin.post(payroll+'/'+prior.id+'/approve').send({}));
    await reply(admin.post(payroll+'/'+prior.id+'/pay').send({paidOn:today}));
    await assert.rejects(q("INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,payroll_entry_id,recorded_by_user_id) VALUES($1,'payroll_repayment',1,$2,'not-approved-deduction',$3,$4)",[id,today,(await entry(prior)).id,root]),/must match approved payroll/);
  }
  const first=await generate(monthAt(0));await check(first,60000,0);
  await reply(admin.get('/api/settlements/'+first.id),409);
  const firstEntry=await entry(first);
  await reply(admin.patch(payroll+'/'+first.id+'/entries/'+firstEntry.id).send({basicMinor:90000}));
  await check(first,80000,0);
  await reply(admin.patch(payroll+'/'+first.id+'/entries/'+firstEntry.id).send({basicMinor:70000}));
  await check(first,60000,0);
  assert.equal((await state()).outstandingMinor,300001);assert.equal((await history()).reservedMinor,0);
  await salary(160000);
  const second=await generate(monthAt(1));await check(second,150000,0);
  // The database also rejects an excessive automatic reservation.
  await q("UPDATE payroll_entry_items SET amount_minor=300001 WHERE entry_id=$1 AND kind='staff_loan_repayment'",[firstEntry.id]);
  await assert.rejects(q("UPDATE payroll_periods SET status='approved',config_snapshot=$2::jsonb,approved_at=now(),approved_by_user_id=$3 WHERE id=$1",[first.id,JSON.stringify({settings:{currencyCode:'ETB'}}),root]),/unreserved scheduled amount/);
  await q("UPDATE payroll_entry_items SET amount_minor=60000 WHERE entry_id=$1 AND kind='staff_loan_repayment'",[firstEntry.id]);
  await reply(admin.post(payroll+'/'+first.id+'/approve').send({}));
  assert.equal((await history()).reservedMinor,60000);assert.equal((await state()).repaidMinor,0);
  await reply(admin.get('/api/settlements/'+first.id),409);
  await reply(admin.post(payroll+'/'+second.id+'/approve').send({}),409);
  await reply(admin.post(payroll+'/'+second.id+'/regenerate').send({}));await check(second,140000,10000);
  await reply(admin.post(payroll+'/'+second.id+'/approve').send({}));
  assert.equal((await history()).reservedMinor,200000);
  assert.equal((await state()).outstandingMinor,300001);
  await assert.rejects(q("UPDATE staff_loans SET status='paused' WHERE id=$1",[id]),/reserved/);
  await assert.rejects(q("INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,recorded_by_user_id,payment_method,payment_reference) VALUES($1,'direct_repayment',100002,$2,'reserved-direct-test',$3,'cash','reserved-direct-test')",[id,today,root]),/reserved principal/);
  // A direct SQL payment without its matching ledger transaction must roll back.
  await assert.rejects(q("UPDATE payroll_periods SET status='paid',paid_on=$2,paid_by_user_id=$3 WHERE id=$1",[first.id,today,root]),/must be posted/);
  assert.equal((await reply(admin.get(payroll+'/'+first.id))).status,'approved');
  await reply(admin.post(payroll+'/'+first.id+'/pay').send({paidOn:'2000-01-01'}),409);
  assert.equal((await history()).reservedMinor,200000);
  const firstFrozen=await check(first,60000,0);
  await db.exec("CREATE FUNCTION fail_loan_post_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='staff_loan.payroll_repayment' THEN RAISE EXCEPTION 'forced loan audit failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER fail_loan_post_test BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_loan_post_test()");
  try{
    await reply(admin.post(payroll+'/'+first.id+'/pay').send({paidOn:today}),500);
    assert.equal((await state()).repaidMinor,0);assert.equal((await history()).reservedMinor,200000);
    assert.equal((await reply(admin.get(payroll+'/'+first.id))).status,'approved');
  }finally{await db.exec('DROP TRIGGER fail_loan_post_test ON audit_logs; DROP FUNCTION fail_loan_post_test()');}
  // Settle the periods out of order, without recalculating their immutable items.
  await reply(admin.post(payroll+'/'+second.id+'/pay').send({paidOn:today}));
  assert.equal((await state()).outstandingMinor,160001);assert.equal((await history()).reservedMinor,60000);
  await reply(admin.post(payroll+'/'+first.id+'/pay').send({paidOn:today}));
  assert.equal((await state()).outstandingMinor,100001);assert.equal((await history()).reservedMinor,0);
  await reply(admin.post(payroll+'/'+first.id+'/pay').send({paidOn:today}),409);
  const firstPaid=await check(first,60000,0);
  assert.deepEqual(firstPaid.entry,firstFrozen.entry);assert.deepEqual(firstPaid.items,firstFrozen.items);
  const third=await generate(monthAt(2));await check(third,100001,49999);
  await reply(admin.post(payroll+'/'+third.id+'/approve').send({}));
  assert.equal((await state()).status,'active');
  // Financial permission follows existing separate payroll approval workflow.
  const queued=await reply(finance.post(payroll+'/'+third.id+'/pay').send({paidOn:today}),202);
  await reply(admin.post('/api/change-requests/'+queued.requestId+'/approve').send({}));
  const closed=await state();assert.equal(closed.status,'repaid');assert.equal(closed.outstandingMinor,0);assert.equal(closed.repaidMinor,300001);
  const payments=await history();assert.equal(payments.total,3);assert.equal(payments.reservedMinor,0);
  assert.deepEqual(payments.items.map(i=>i.amountMinor).sort((a,b)=>a-b),[60000,100001,140000]);
  assert.equal((await reply(admin.get(loanPath(id)+'/repayments?page=2&pageSize=2'))).items.length,1);
  const last=await generate(monthAt(3));await check(last,0,150000);
  assert.deepEqual((await q('SELECT to_jsonb(p) AS record FROM payroll_entries p WHERE id=$1',[payrollEntryId])).rows[0].record,before);
  const audit=await reply(finance.get('/api/audit-history?area=staff_loans'));
  assert.ok(audit.items.some(e=>e.action==='staff_loan.payroll_repayment'&&e.recordId===String(id)&&e.changes.some(c=>c.field==='repaymentMinor')));
});

test('Phase 5: direct repayment, scoped adjustment review, schedule versions, payroll and monitoring',async()=>{
  const base='/api/staff-loans',payroll='/api/payroll/periods',today=companyDate(),start=today.slice(0,7)+'-01';
  const monthAt=n=>{const d=new Date(start+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);};
  const borrower=financeEmployee,typeId=(await reply(admin.get(url))).items.find(t=>t.name==='Education').id;
  const previousPaid=(await q("SELECT to_jsonb(p) AS record FROM payroll_periods p WHERE status='paid' ORDER BY id")).rows;
  let loan=await reply(admin.post(base).send({employeeId:borrower.id,loanTypeId:typeId,purpose:'Servicing test',principalMinor:600003,repaymentMonths:6,repaymentStartMonth:start}),201);
  const path=base+'/'+loan.id,id=loan.id;
  const action=(client,name,extra={},version=loan.version)=>client.post(path+'/'+name).send({version,...extra});
  const reload=async()=>loan=await reply(admin.get(path));
  loan=await reply(action(admin,'submit'));
  loan=await reply(action(hr,'approve'));
  loan=await reply(action(admin,'disburse',{paidOn:today,paymentMethod:'cash',paymentReference:'SERVICING-DISB'}));
  assert.equal(loan.dueMinor,100000);
  assert.equal(loan.overdueMinor,0);assert.equal(loan.canPause,true);
  // New custom role activities are separately grantable with department scope.
  const {rows:[dept]}=await q('SELECT department_id FROM employees WHERE id=$1',[borrower.id]);
  const {rows:[manager]}=await q("SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id WHERE u.username='staffloan5'");
  const {rows:[reviewer]}=await q("SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id WHERE u.username='staffloan6'");
  const grant=async(employeeId,name,activities)=>{
    const role=await reply(admin.post('/api/custom-access/roles').send({name,activities}),201);
    await reply(admin.post('/api/custom-access/employees/'+employeeId+'/custom-grants').send({roleId:role.id,scopeType:'departments',departmentIds:[Number(dept.department_id)],employeeIds:[]}),201);
  };
  await grant(manager.id,'Scoped loan servicing',['staff_loans.adjust','staff_loans.repay']);
  await grant(reviewer.id,'Scoped loan adjustment reviewer',['staff_loans.adjust','changes.hr.approve']);
  const byScoped=await reply(scopedManager.get(path));
  assert.equal(byScoped.canRepay,true);assert.equal(byScoped.canPause,true);
  const {rows:[outsideLoan]}=await q('SELECT id FROM staff_loans WHERE employee_id=$1 LIMIT 1',[outside.id]);
  await reply(scopedManager.get(base+'/'+outsideLoan.id+'/adjustments'),404);
  await reply(scopedManager.post(base+'/'+outsideLoan.id+'/pause').send({version:1,note:'Not in scope'}),404);

  const pay={paidOn:today,paymentMethod:'cash',paymentReference:'SERVICING-1',amountMinor:100001,note:'Confirmed receipt'};
  await reply(action(finance,'repay',pay),403); // borrower cannot record own repayment
  await reply(action(hr,'repay',pay),403); // HR review cannot record receipts
  await reply(action(admin,'repay',{...pay,paidOn:'2000-01-01'}),400);
  await reply(action(admin,'repay',{...pay,amountMinor:600004}),400);
  await reply(action(admin,'repay',{...pay,paymentReference:''}),400);
  loan=await reply(action(scopedManager,'repay',pay));
  assert.equal(loan.outstandingMinor,500002);assert.equal(loan.repaidMinor,100001);assert.equal(loan.dueMinor,0);
  await reply(action(admin,'repay',{...pay,paymentReference:'servicing-1'}),409);
  const history=()=>reply(admin.get(path+'/repayments'));
  assert.equal((await history()).items[0].paymentReference,pay.paymentReference);
  // An unrecorded direct SQL status update cannot bypass the decision history.
  await assert.rejects(q("UPDATE staff_loans SET status='paused',version=version+1 WHERE id=$1",[id]),/decision history/);
  await reply(action(finance,'pause',{note:'Not permitted'}),403);
  const requestedPause=await reply(action(scopedManager,'pause',{note:'Approved temporary hardship'}),202);
  assert.equal((await reload()).status,'active');
  await reply(scopedManager.post('/api/change-requests/'+requestedPause.requestId+'/approve').send({}),403);
  await reply(finance.get('/api/change-requests/'+requestedPause.requestId),404);
  assert.equal((await reply(scopedReviewer.get('/api/change-requests/'+requestedPause.requestId))).canReview,true);
  await reply(scopedReviewer.post('/api/change-requests/'+requestedPause.requestId+'/approve').send({}));
  await reload();assert.equal(loan.status,'paused');assert.equal(loan.canResume,true);assert.equal(loan.dueMinor,0);
  assert.ok((await reply(admin.get(base+'?status=paused'))).items.some(x=>x.id===id));
  const draft=(await reply(admin.get(payroll+'?month='+monthAt(3)))).items[0];
  const regenerate=()=>reply(admin.post(payroll+'/'+draft.id+'/regenerate').send({}));
  const detail=async()=>{
    const entry=(await reply(admin.get(payroll+'/'+draft.id+'/entries'))).items.find(e=>e.employeeId===borrower.id);
    return reply(admin.get(payroll+'/'+draft.id+'/entries/'+entry.id));
  };
  const amount=async()=>(await detail()).items.filter(i=>i.kind==='staff_loan_repayment'&&i.sourceId===id).reduce((a,b)=>a+b.amountMinor,0);
  await regenerate();assert.equal(await amount(),0);
  // A receipt while paused reduces the amount to be rescheduled.
  loan=await reply(action(admin,'repay',{...pay,amountMinor:50001,paymentReference:'SERVICING-2'}));
  assert.equal(loan.status,'paused');assert.equal(loan.outstandingMinor,450001);
  const terms={note:'Extend repayment of remaining principal',repaymentMonths:15,repaymentStartMonth:monthAt(3)+'-01'};
  await reply(action(admin,'reschedule',{...terms,repaymentStartMonth:monthAt(-1)+'-01'}),400);
  const queued=await reply(action(hr,'reschedule',terms),202);
  // A later repayment invalidates the proposed terms; a stale queue request cannot apply them.
  loan=await reply(action(admin,'repay',{...pay,amountMinor:10000,paymentReference:'SERVICING-3'}));
  await reply(admin.post('/api/change-requests/'+queued.requestId+'/approve').send({}),409);
  const revisedRequest=await reply(action(hr,'reschedule',terms),202);
  await reply(admin.post('/api/change-requests/'+revisedRequest.requestId+'/approve').send({}));
  await reload();
  assert.equal(loan.status,'paused');assert.equal(loan.principalMinor,600003);
  assert.equal(loan.scheduleVersion,2);assert.equal(loan.scheduleRepaidMinor,160002);
  assert.equal(loan.schedulePrincipalMinor,440001);assert.equal(loan.outstandingMinor,440001);
  assert.equal(loan.quote.monthlyMinor,29333);assert.equal(loan.quote.finalMinor,29339);
  const current=await reply(admin.get(path+'/installments'));
  assert.equal(current.total,15);assert.equal(current.currentScheduleVersion,2);
  assert.equal(current.items.reduce((sum,i)=>sum+i.amountMinor,0),440001);
  const original=await reply(admin.get(path+'/installments?scheduleVersion=1'));
  assert.equal(original.total,6);assert.equal(original.items.reduce((sum,i)=>sum+i.amountMinor,0),600003);
  await reply(admin.get(path+'/installments?scheduleVersion=99'),404);
  await assert.rejects(q('UPDATE staff_loan_installments SET amount_minor=1 WHERE loan_id=$1 AND schedule_version=1',[id]));
  await assert.rejects(q("UPDATE staff_loans SET repayment_months=1,version=version+1 WHERE id=$1",[id]),/next schedule version/);
  const changes=await reply(admin.get(path+'/adjustments'));
  assert.equal(changes.total,2);assert.equal(changes.items[0].newTerms.schedulePrincipalMinor,440001);
  assert.equal(changes.items[0].previousTerms.scheduleVersion,1);assert.ok(changes.items[0].approvedBy);
  await assert.rejects(q('DELETE FROM staff_loan_adjustments WHERE loan_id=$1',[id]));
  loan=await reply(action(admin,'resume',{note:'Resume revised schedule'}));
  assert.equal(loan.status,'active');
  await regenerate();assert.equal(await amount(),29333); // previously paid 160002 must not offset the NEW 440001 plan
  await reply(admin.post(payroll+'/'+draft.id+'/approve').send({}));
  await reload();assert.equal(loan.reservedMinor,29333);assert.equal(loan.canPause,false);assert.equal(loan.canReschedule,false);
  assert.ok((await reply(admin.get(base+'?monitor=reserved'))).items.some(x=>x.id===id));
  await reply(action(admin,'reschedule',terms),409);
  await reply(action(admin,'pause',{note:'Must settle outstanding payroll'}),409);
  await reply(action(admin,'repay',{...pay,amountMinor:loan.outstandingMinor,paymentReference:'TOO-LARGE'}),400);
  // Direct settlement of all unreserved principal leaves the approved installment intact.
  loan=await reply(action(admin,'repay',{...pay,amountMinor:loan.outstandingMinor-loan.reservedMinor,paymentReference:'SERVICING-FINAL'}));
  assert.equal(loan.outstandingMinor,29333);assert.equal(loan.status,'active');assert.equal(loan.canRepay,false);
  await reply(admin.post(payroll+'/'+draft.id+'/pay').send({paidOn:today}));
  await reload();assert.equal(loan.status,'repaid');assert.equal(loan.outstandingMinor,0);assert.equal(loan.repaidMinor,600003);
  assert.equal((await history()).total,5);
  const old=(await q("SELECT to_jsonb(p) AS record FROM payroll_periods p WHERE status='paid' AND id<>$1 ORDER BY id",[draft.id])).rows;
  assert.deepEqual(old,previousPaid);
  const audit=await reply(finance.get('/api/audit-history?area=staff_loans'));
  assert.ok(audit.items.some(e=>e.action==='staff_loan.direct_repayment'&&e.recordId===String(id)));
  assert.ok(!JSON.stringify(audit).includes('SERVICING-FINAL'));
  assert.ok((await reply(hr.get('/api/audit-history?area=staff_loans'))).items.some(e=>e.action==='staff_loan.reschedule'&&e.recordId===String(id)));
});

test('Phase 5 monitoring separates overdue prior months from current installments and paused loans',async()=>{
  const base='/api/staff-loans',today=companyDate();
  const earlier=new Date(today.slice(0,7)+'-01T00:00:00Z');earlier.setUTCMonth(earlier.getUTCMonth()-1);
  const start=earlier.toISOString().slice(0,10);
  const education=(await reply(admin.get(url))).items.find(t=>t.name==='Education');
  // Simulate an outstanding loan funded last month. The public registration
  // workflow correctly rejects submitting a new application for a past month.
  const {rows:[r]}=await q(`INSERT INTO staff_loans(employee_id,loan_type_id,loan_type_name,purpose,principal_minor,repayment_months,repayment_start_month,created_by_user_id)
    VALUES($1,$2,$3,'Historical funding fixture',300001,3,$4,$5) RETURNING id`,[employee.id,education.id,education.name,start,root]);
  for(const i of staffLoanInstallments({principalMinor:300001,repaymentMonths:3,repaymentStartMonth:start}))
    await q('INSERT INTO staff_loan_installments(loan_id,schedule_version,installment_no,due_month,amount_minor) VALUES($1,1,$2,$3,$4)',[r.id,i.installmentNo,i.dueMonth,i.amountMinor]);
  await q("UPDATE staff_loans SET status='pending',submitted_by_user_id=$2,submitted_at=$3::date WHERE id=$1",[r.id,root,start]);
  await q("UPDATE staff_loans SET status='approved',approved_by_user_id=$2,approved_at=$3::date WHERE id=$1",[r.id,hrEmployee.userId,start]);
  await q("INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,recorded_by_user_id,payment_method,payment_reference) VALUES($1,'disbursement',300001,$2,'monitoring-fixture',$3,'cash','monitoring-fixture')",[r.id,start,root]);
  await q("UPDATE staff_loans SET status='active' WHERE id=$1",[r.id]);
  const path=base+'/'+r.id;
  let loan=await reply(admin.get(path));
  assert.equal(loan.overdueMinor,100000);assert.equal(loan.dueMinor,200000);
  const overdue=()=>reply(admin.get(base+'?monitor=overdue&search='+loan.loanCode));
  assert.equal((await overdue()).summary.overdue,1);
  loan=await reply(admin.post(path+'/pause').send({version:loan.version,note:'Temporary pause'}));
  assert.equal(loan.status,'paused');assert.equal((await overdue()).total,0);
  loan=await reply(admin.post(path+'/resume').send({version:loan.version,note:'Resume'}));
  assert.equal(loan.overdueMinor,100000);assert.equal((await overdue()).total,1);
  loan=await reply(finance.post(path+'/repay').send({version:loan.version,amountMinor:100000,paidOn:today,paymentMethod:'bank_transfer',paymentReference:'OVERDUE-RECEIPT'}));
  assert.equal(loan.overdueMinor,0);assert.equal(loan.dueMinor,100000);assert.equal((await overdue()).total,0);
});

test('Staff loan fund settlement discovers paid deductions without changing loan or payroll history',async()=>{
  const today=companyDate(),month=today.slice(0,7),base='/api/settlements',kind='staff_loan_repayment';
  const snapshot=async()=>Promise.all(['staff_loan_transactions','staff_loans','payroll_periods','payroll_entries','payroll_entry_items'].map(async table=>(await q('SELECT to_jsonb(t) AS record FROM '+table+' t ORDER BY id')).rows));
  const before=await snapshot();
  await db.exec(await fs.readFile(new URL('../../database/migrations/046_staff_loan_fund_settlements.sql',import.meta.url),'utf8'));
  assert.deepEqual(await snapshot(),before);
  const {rows:[first]}=await q("SELECT id FROM payroll_periods WHERE period_month=$1::date",[month+'-01']);
  const id=Number(first.id),path=base+'/'+id;
  const load=()=>reply(admin.get(path));
  const analytics='/api/reports/analytics/',range='?fromMonth='+month+'&toMonth='+month+'&comparison=none';
  const originalPortfolio=(await reply(admin.get(analytics+'loan-portfolio'))).datasets;
  const originalLedger=(await reply(admin.get(analytics+'loan-ledger'+range))).datasets;
  const check=async(settled)=>{
    const p=await load();
    const liabilities=(await reply(admin.get(analytics+'settlement-liabilities'+range))).datasets.find(d=>d.currency==='ETB').current;
    assert.deepEqual([liabilities.loanDueMinor,liabilities.loanSettledMinor,liabilities.loanOutstandingMinor],['60000',String(settled),String(60000-settled)]);
    const transfers=(await reply(admin.get(analytics+'settlement-transfers'+range))).datasets.find(d=>d.currency==='ETB');
    assert.equal(transfers?.current.loanFundMinor??'0',String(settled));
    assert.deepEqual((await reply(admin.get(analytics+'loan-portfolio'))).datasets,originalPortfolio);
    assert.deepEqual((await reply(admin.get(analytics+'loan-ledger'+range))).datasets,originalLedger);
    assert.deepEqual([p.staffLoanRepaymentMinor,p.staffLoanSettledMinor,p.staffLoanBalanceMinor],[60000,settled,60000-settled]);
    assert.deepEqual([p.incomeTaxMinor,p.pensionMinor],[0,0]);
    assert.equal(p.paidOn,today);
    const issue=await loadDashboardIssueRecords(db,'loan_fund_transfer',{page:1,pageSize:100},{user:{id:root,role:'hr',accessRoles:['admin']}});
    assert.equal(issue.items.some(r=>r.recordId===id),settled<60000,'Dashboard follows the outstanding paid-payroll fund liability');
    assert.equal(issue.items.find(r=>r.recordId===id)?.employeeId??null,null);
  };
  await check(0);
  assert.equal((await reply(admin.get(base+'/'+periodId))).staffLoanRepaymentMinor,0);
  assert.ok((await reply(admin.get(base+'?view=unsettled'))).items.some(p=>p.id===id));
  const all=await reply(admin.get(base+'?view=loans'));
  const {rows:[due]}=await q("SELECT sum(i.amount_minor) AS due FROM payroll_entry_items i JOIN payroll_entries e ON e.id=i.entry_id JOIN payroll_periods p ON p.id=e.period_id WHERE p.status='paid' AND i.kind=$1",[kind]);
  assert.equal(all.summary.reduce((s,r)=>s+r.staffLoanBalanceMinor,0),Number(due.due));
  const details=await reply(admin.get(path+'/loan-repayments'));
  assert.equal(details.total,1);
  assert.equal(details.items[0].amountMinor,60000);
  assert.equal(details.items[0].employeeCode,financeEmployee.employeeCode);
  assert.ok(details.items[0].label);
  await reply(employeeClient.get(path),403);
  await reply(employeeClient.get(path+'/loan-repayments'),403);
  await reply(hr.get(path));
  const {rows:[manager]}=await q("SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id WHERE u.username='staffloan5'");
  const grant=async(name,activities,scopeType,employeeIds=[])=>{
    const r=await reply(admin.post('/api/custom-access/roles').send({name,activities}),201);
    await reply(admin.post('/api/custom-access/employees/'+manager.id+'/custom-grants').send({roleId:r.id,scopeType,employeeIds,departmentIds:[]}),201);
  };
  await grant('Settlement viewer',['settlements.read'],'all');
  await reply(scopedManager.get(path));
  await reply(scopedManager.get(path+'/loan-repayments'),403);
  await grant('Limited payroll viewer',['payroll.read'],'employees',[employee.id]);
  assert.equal((await reply(scopedManager.get(path+'/loan-repayments'))).total,0);
  const payment={kind,amountMinor:25000,paymentDate:today,reference:'LOAN-FUND-1',notes:'Partial remittance',requestId:randomUUID()};
  const pay=(client,body)=>client.post(path+'/payments').send(body);
  await reply(pay(hr,payment),403);
  await reply(pay(admin,{...payment,paymentDate:'2000-01-01'}),422);
  await reply(pay(admin,{...payment,amountMinor:60001}),409);
  const receipt=await reply(pay(admin,payment),201);
  assert.deepEqual(await reply(pay(admin,payment)),{id:receipt.id,reused:true});
  await reply(pay(admin,{...payment,amountMinor:1}),409);
  await reply(pay(admin,{...payment,reference:'loan-fund-1',requestId:randomUUID()}),409);
  await check(25000);
  const sqlInsert=(amount,date,ref)=>q("INSERT INTO payroll_settlements(period_id,kind,amount_minor,payment_date,reference,notes,request_id,recorded_by_user_id) VALUES($1,$2,$3,$4,$5,'',$6,$7)",[id,kind,amount,date,ref,randomUUID(),root]);
  await assert.rejects(sqlInsert(35001,today,'OVERPAY'),/remaining payable balance/);
  await assert.rejects(sqlInsert(1,'2000-01-01','BACKDATE'),/cannot precede/);
  const queued=await reply(pay(finance,{...payment,amountMinor:35000,reference:'LOAN-FUND-2',requestId:randomUUID()}),202);
  await check(25000);
  await reply(finance.post('/api/change-requests/'+queued.requestId+'/approve').send({}),403);
  await reply(admin.post('/api/change-requests/'+queued.requestId+'/approve').send({}));
  await check(60000);
  assert.ok(!(await reply(admin.get(base+'?view=unsettled'))).items.some(p=>p.id===id));
  assert.ok((await reply(admin.get(base+'?view=loans'))).items.some(p=>p.id===id));
  const history=await reply(admin.get(path+'/payments?kind='+kind));
  assert.equal(history.total,2);
  assert.equal(history.items.reduce((sum,r)=>sum+r.amountMinor,0),60000);
  const report=await reply(admin.get('/api/reports/settlement-balances/preview?month='+month));
  assert.equal(report.items[0].staffLoanRepayment,600);
  assert.equal(report.items[0].staffLoanBalance,0);
  const payments=await reply(admin.get('/api/reports/settlement-payments/preview?month='+month+'&kind='+kind));
  assert.equal(payments.total,2);
  assert.equal(payments.items[0].kind,'Staff loan fund');
  const audit=await q("SELECT details FROM audit_logs WHERE action='settlement.record'");
  assert.equal(audit.rows.filter(r=>r.details.kind===kind).length,2);
  assert.deepEqual(await snapshot(),before);
});

test('report center: funded staff loans use scoped lookups, exact all-page totals and authorized exports',async()=>{
  const base='/api/reports/staff-loan-balances',lookups='/api/reports/staff-loan-lookups';
  const today=companyDate(),education=(await reply(admin.get(url))).items.find(t=>t.name==='Education');
  // Give the existing outside department a funded loan to verify both report
  // rows and aggregates respect scope, even when it has actual payable money.
  await reply(admin.post('/api/employees/'+outside.id+'/activate').send({}));
  const outsideLoan=await reply(hr.post('/api/staff-loans').send({employeeId:outside.id,loanTypeId:education.id,purpose:'Private purpose',principalMinor:555555,repaymentMonths:6,repaymentStartMonth:today.slice(0,7)+'-01'}),201);
  const submitted=await reply(hr.post('/api/staff-loans/'+outsideLoan.id+'/submit').send({version:outsideLoan.version}));
  const approved=await reply(admin.post('/api/staff-loans/'+outsideLoan.id+'/approve').send({version:submitted.version}));
  await reply(finance.post('/api/staff-loans/'+outsideLoan.id+'/disburse').send({version:approved.version,paidOn:today,paymentMethod:'cash',paymentReference:'REPORT-OUTSIDE-PRIVATE'}));
  assert.ok((await reply(finance.get('/api/reports'))).items.some(r=>r.id==='staff-loan-balances'&&r.group==='Staff loans'));
  assert.ok(!(await reply(employeeClient.get('/api/reports'))).items.some(r=>r.id==='staff-loan-balances'));
  await reply(employeeClient.get(base+'/preview'),403);
  await reply(employeeClient.get(lookups),403);
  const scopedOptions=await reply(scoped.get(lookups));
  assert.ok(scopedOptions.loanTypes.some(t=>t.id===education.id));
  assert.ok(scopedOptions.departments.every(d=>d.id!==outside.departmentId));
  assert.ok((await reply(admin.get(lookups))).departments.some(d=>d.id===outside.departmentId));
  const full=await reply(admin.get(base+'/preview?status=active&pageSize=100'));
  const scopedAll=await reply(scoped.get(base+'/preview?status=active&pageSize=100'));
  assert.equal(full.total,scopedAll.total+1);
  assert.ok(full.items.some(r=>r.id===outsideLoan.id));
  assert.ok(scopedAll.items.every(r=>r.id!==outsideLoan.id));
  assert.ok(!JSON.stringify(full).includes('Private purpose'));
  assert.ok(!JSON.stringify(full).includes('REPORT-OUTSIDE-PRIVATE'));
  const total=(key)=>scopedAll.items.reduce((sum,r)=>sum+Math.round(r[key]*100),0);
  const amount=minor=> (minor/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  assert.deepEqual(scopedAll.summaryMetrics,[
    {label:'Active loans',value:String(scopedAll.total)},
    {label:'Principal (ETB)',value:amount(total('principal'))},
    {label:'Repaid (ETB)',value:amount(total('repaid'))},
    {label:'Outstanding (ETB)',value:amount(total('outstanding'))}
  ]);
  for(const page of [1,2,999]){
    const result=await reply(scoped.get(base+'/preview?status=active&pageSize=1&page='+page));
    assert.equal(result.total,scopedAll.total);assert.deepEqual(result.summaryMetrics,scopedAll.summaryMetrics);
    assert.equal(result.items.length,page>result.total?0:1);
  }
  assert.equal((await reply(scoped.get(base+'/preview?departmentId='+outside.departmentId))).total,0);
  assert.equal((await reply(scoped.get(base+'/preview?search='+outside.employeeCode))).total,0);
  const exact=await reply(admin.get(base+'/preview?search='+outside.employeeCode+'&loanTypeId='+education.id));
  assert.equal(exact.total,1);assert.equal(exact.items[0].outstanding,5555.55);
  assert.equal((await reply(admin.get(base+'/preview?search='+encodeURIComponent('%')))).total,0);
  assert.ok((await reply(admin.get(base+'/preview?status=repaid'))).items.every(r=>r.status==='repaid'));
  await reply(admin.get(base+'/preview?status=draft'),400);
  // Export ignores pagination but still applies the same filters/scope.
  const binary=async(client,path)=>{
    const res=await client.get(path).buffer(true).parse((stream,done)=>{
      const chunks=[];stream.on('data',c=>chunks.push(c));stream.on('end',()=>done(null,Buffer.concat(chunks)));stream.on('error',done);
    });
    assert.equal(res.status,200);return res.body;
  };
  const ExcelJS=(await import('exceljs')).default;
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(await binary(scoped,base+'/export.xlsx?status=active&page=2&pageSize=1'));
  const sheet=workbook.getWorksheet('Staff loans');
  assert.equal(sheet.getCell('D3').value,scopedAll.total);
  assert.deepEqual(sheet.getRows(5,scopedAll.total).map(r=>r.getCell(1).value),scopedAll.items.map(r=>r.employeeCode));
  assert.ok(!JSON.stringify(sheet.getSheetValues()).includes(outside.employeeCode));
  const summary=JSON.stringify(workbook.getWorksheet('Overview').getSheetValues());
  assert.ok(summary.includes('Outstanding')&&summary.includes(amount(total('outstanding'))));
  assert.ok((await binary(scoped,base+'/export.pdf?status=active')).subarray(0,5).equals(Buffer.from('%PDF-')));
  await reply(employeeClient.get(base+'/export.xlsx'),403);
  assert.ok((await q("SELECT details FROM audit_logs WHERE action='report.export' AND entity_type='report'")).rows.some(r=>r.details.report==='staff-loan-balances'));
  // The prior settlement report must now include loan-fund totals in its
  // full-filter preview and exported overview.
  const month=today.slice(0,7);
  const settlement=await reply(admin.get('/api/reports/settlement-balances/preview?month='+month));
  assert.ok(settlement.summaryMetrics.some(m=>m.label==='Loan fund outstanding'));
  const settlementFile=new ExcelJS.Workbook();
  await settlementFile.xlsx.load(await binary(admin,'/api/reports/settlement-balances/export.xlsx?month='+month));
  assert.ok(JSON.stringify(settlementFile.getWorksheet('Overview').getSheetValues()).includes('Loan fund outstanding'));
});


test('BI paid payroll deductions count staff loan payroll items once, excluding fund settlement transfers',async()=>{
  const month=companyDate().slice(0,7),base='/api/reports/analytics/payroll-overview';
  const data=await reply(admin.get(base+'?fromMonth='+month+'&toMonth='+month+'&comparison=none'));
  const dataset=data.datasets.find(d=>d.currency==='ETB');
  assert.ok(dataset);
  assert.equal(dataset.current.staffLoanMinor,'60000');
  const {rows:[actual]}=await q(`SELECT sum(e.gross_minor)::text gross,sum(e.net_minor)::text net,sum(e.income_tax_minor)::text tax,
    sum(e.employee_pension_minor)::text pension FROM payroll_entries e JOIN payroll_periods p ON p.id=e.period_id
    WHERE p.period_month=$1::date AND p.status='paid'`,[month+'-01']);
  assert.equal(dataset.current.grossMinor,actual.gross);
  assert.equal(dataset.current.netMinor,actual.net);
  assert.equal(BigInt(dataset.current.deductionsMinor),BigInt(actual.gross)-BigInt(actual.net));
  assert.equal(BigInt(dataset.current.otherMinor),BigInt(dataset.current.deductionsMinor)-BigInt(actual.tax)-BigInt(actual.pension)-60000n);
  assert.equal(BigInt(dataset.current.otherMinor),10000n); // legacy manual loan remains other
  const deductions=await reply(admin.get('/api/reports/analytics/payroll-deductions?fromMonth='+month+'&toMonth='+month+'&comparison=none'));
  const current=deductions.datasets.find(d=>d.currency==='ETB').current;
  assert.equal(current.staffLoanMinor,'60000');
  assert.equal(current.otherDeductionMinor,'10000');
  assert.equal(current.deductionsMinor,dataset.current.deductionsMinor);
  assert.equal(BigInt(current.deductionsMinor),['incomeTaxMinor','otherTaxMinor','pensionMinor','staffLoanMinor','otherDeductionMinor'].reduce((sum,key)=>sum+BigInt(current[key]),0n));
  const legacy=await reply(admin.get(base+'?fromMonth=2026-01&toMonth=2026-01&comparison=previous_month'));
  assert.equal(legacy.datasets[0].currency,null);
  assert.equal(legacy.datasets[0].comparison,null);
  await reply(employeeClient.get(base+'?fromMonth='+month+'&toMonth='+month),403);
});

test('BI portfolio and dated ledger reconcile posted principal within the selected employee scope',async()=>{
  const base='/api/reports/analytics/',month=companyDate().slice(0,7),range='?fromMonth='+month+'&toMonth='+month+'&comparison=previous_period';
  const scopePortfolio=await reply(scoped.get(base+'loan-portfolio'));
  const current=scopePortfolio.datasets.find(d=>d.currency==='ETB').current;
  const full=(await reply(admin.get(base+'loan-portfolio'))).datasets.find(d=>d.currency==='ETB').current;
  assert.equal(BigInt(full.outstandingMinor)-BigInt(current.outstandingMinor),555555n);
  const loans=(await reply(scoped.get('/api/staff-loans?pageSize=100'))).items.filter(l=>l.disbursedMinor>0&&['active','paused','repaid'].includes(l.status));
  assert.equal(current.fundedCount,loans.length);
  for(const field of ['disbursedMinor','repaidMinor','outstandingMinor','reservedMinor','overdueMinor','dueMinor']){
    assert.equal(current[field],String(loans.reduce((sum,l)=>sum+BigInt(l[field]),0n)),field);
  }
  assert.equal(current.overdueCount,loans.filter(l=>l.overdueMinor>0).length);
  assert.equal(current.activeCount,loans.filter(l=>l.status==='active').length);
  const active=(await reply(scoped.get(base+'loan-portfolio?status=active'))).datasets.find(d=>d.currency==='ETB').current;
  assert.equal(active.fundedCount,current.activeCount);
  assert.equal((await reply(scoped.get(base+'loan-portfolio?departmentId='+outside.departmentId))).datasets.length,0);
  const lookup=await reply(scoped.get(base+'loan-portfolio/lookups'));
  assert.ok(!lookup.departments.some(d=>d.id===outside.departmentId));
  const scopedType=(await reply(scoped.get(base+'loan-portfolio?loanTypeId='+type.id))).datasets.find(d=>d.currency==='ETB').current;
  assert.equal(scopedType.fundedCount,loans.filter(x=>x.loanTypeId===type.id).length);
  await reply(scoped.get(base+'loan-portfolio?status=draft'),400);
  const ledger=(await reply(scoped.get(base+'loan-ledger'+range))).datasets.find(d=>d.currency==='ETB');
  assert.equal(ledger.current.closingMinor,current.outstandingMinor);
  const {rows:[actual]}=await q(`SELECT COALESCE(sum(t.amount_minor) FILTER(WHERE t.kind='payroll_repayment'),0)::text AS payroll,
    COALESCE(sum(t.amount_minor) FILTER(WHERE t.kind='direct_repayment'),0)::text AS direct,
    COALESCE(sum(t.amount_minor) FILTER(WHERE t.kind='disbursement'),0)::text AS disbursed
    FROM staff_loan_transactions t JOIN staff_loans l ON l.id=t.loan_id JOIN employees e ON e.id=l.employee_id
    WHERE e.department_id<>$1 AND to_char(t.transaction_date,'YYYY-MM')=$2 AND t.transaction_date<=$3::date`,[outside.departmentId,month,companyDate()]);
  assert.equal(ledger.current.payrollMinor,actual.payroll);
  assert.equal(ledger.current.directMinor,actual.direct);
  assert.equal(ledger.current.disbursedMinor,actual.disbursed);
  assert.equal(BigInt(ledger.current.closingMinor),BigInt(ledger.current.openingMinor)+BigInt(ledger.current.disbursedMinor)-BigInt(ledger.current.directMinor)-BigInt(ledger.current.payrollMinor));
  assert.equal(ledger.current.openingMinor,ledger.comparison.closingMinor);
  assert.equal(ledger.trend[0].totals.closingMinor,current.outstandingMinor);
  assert.equal((await reply(scoped.get(base+'loan-ledger'+range+'&departmentId='+outside.departmentId))).datasets.length,0);
  const catalog=(await reply(scoped.get('/api/reports'))).analytics.map(d=>d.id);
  assert.ok(catalog.includes('loan-portfolio')&&catalog.includes('loan-ledger'));
  assert.ok(!catalog.includes('settlement-liabilities')&&!catalog.includes('settlement-transfers'));
  for(const id of ['loan-portfolio','loan-ledger','settlement-liabilities','settlement-transfers']){
    await reply(employeeClient.get(base+id+(id==='loan-portfolio'?'':range)),403);
    await reply(employeeClient.get(base+id+'/lookups'),403);
    assert.ok((await reply(finance.get('/api/reports'))).analytics.some(x=>x.id===id));
  }
  for(const id of ['settlement-liabilities','settlement-transfers']){
    await reply(scoped.get(base+id+range),403);
    await reply(scoped.get(base+id+'/lookups'),403);
    const opts=await reply(finance.get(base+id+'/lookups'));
    assert.equal(opts.departments,undefined);
  }
  const legacy=await reply(admin.get(base+'settlement-liabilities?fromMonth=2026-01&toMonth=2026-01&comparison=previous_period'));
  assert.equal(legacy.datasets[0].currency,null);
  assert.equal(legacy.datasets[0].comparison,null);
  assert.equal(legacy.datasets[0].originMonth,'2026-01');
});

test('BI monetary exports reconcile scoped loan and payroll records by currency',async()=>{
  const base='/api/reports/analytics/',month=companyDate().slice(0,7),range='?fromMonth='+month+'&toMonth='+month+'&comparison=none&datasetKey=currency%3AETB';
  const ExcelJS=(await import('exceljs')).default;
  async function rows(client,path){
    const response=await client.get(path).buffer(true).parse((stream,done)=>{
      const chunks=[];stream.on('data',c=>chunks.push(c));stream.on('end',()=>done(null,Buffer.concat(chunks)));stream.on('error',done);
    });
    assert.equal(response.status,200,response.body.toString());
    const book=new ExcelJS.Workbook();await book.xlsx.load(response.body);
    return book.getWorksheet('Analytics data').getSheetValues().slice(2).map(r=>r.slice(1));
  }
  const portfolio=(await reply(scoped.get(base+'loan-portfolio'))).datasets.find(d=>d.currency==='ETB').current;
  const loans=await rows(scoped,base+'loan-portfolio/export.xlsx?datasetKey=currency%3AETB');
  const overview=(rows,key)=>rows.find(r=>r[1]==='Overview'&&r[2]==='Current'&&r[4]===key)?.[5];
  assert.equal(overview(loans,'Outstanding'),Number(portfolio.outstandingMinor)/100);
  assert.ok(!loans.some(r=>r[2]==='Other department'));
  assert.ok(loans.every(r=>r[0]==='ETB'));
  const payments=await rows(admin,base+'settlement-transfers/export.xlsx'+range);
  assert.equal(overview(payments,'Staff loan fund'),600);
  const liability=await rows(admin,base+'settlement-liabilities/export.xlsx'+range);
  assert.equal(overview(liability,'Loan fund outstanding'),0);
  assert.equal(overview(liability,'Loan fund transferred'),600);
  await reply(scoped.get(base+'settlement-liabilities/export.xlsx'+range),403);
  await reply(employeeClient.get(base+'loan-portfolio/export.xlsx'),403);
  const historical=await rows(admin,base+'payroll-overview/export.xlsx?fromMonth=2026-01&toMonth=2026-01&comparison=previous_month&datasetKey=unknown%3A2026-01');
  assert.ok(historical.every(r=>r[0]==='Unrecorded (2026-01)'));
  assert.ok(!historical.some(r=>r[2]==='Comparison'||String(r[1]).includes('comparison')));
});
