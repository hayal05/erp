// Reproducible synthetic BI benchmark. Always uses a private in-memory PGlite
// database, never DATABASE_URL or any live employee/payroll data.
// node scripts/benchmark-analytics.mjs --employees=1000 --samples=5
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';

function parameter(name,fallback,min,max){
  const arg=process.argv.find(a=>a.startsWith('--'+name+'='));
  const n=arg?Number(arg.split('=')[1]):fallback;
  if(!Number.isSafeInteger(n)||n<min||n>max)throw Error(name+' must be '+min+'–'+max);
  return n;
}
const employees=parameter('employees',1000,20,2000),samples=parameter('samples',5,1,15);
const deptCount=20,months=24,seedStart=performance.now();
process.env.NODE_ENV='test';
process.env.DATABASE_URL='postgres://not-used/analytics_benchmark';
const db=new PGlite({extensions:{btree_gist}});
const q=(sql,args)=>db.query(sql,args);
const {pool}=await import('../src/db/pool.js');
pool.query=q;pool.connect=async()=>({query:q,release(){}});
const {analyticsRegistry,authorizedAnalysis}=await import('../src/services/analyticsRegistry.js');
const {renderAnalyticsExport}=await import('../src/services/analyticsExport.js');
const {companyDate}=await import('../src/services/attendance.js');
const admin={role:'employee',id:1,accessRoles:['admin']};
const scoped={role:'employee',id:2,accessRoles:[],customGrants:[{scopeType:'departments',departmentIds:[1],employeeIds:[],
  permissions:[...new Set(analyticsRegistry.flatMap(def=>def.permissions).filter(p=>p!=='settlements.read'))]}]};
const dateFilters={fromMonth:'2025-01',toMonth:'2025-12',comparison:'previous_period'};
const payrollFilters={fromMonth:'2025-01',toMonth:'2025-12',comparison:'previous_year'};
const hash=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function canonical(value){
  if(Array.isArray(value))return value.map(canonical).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if(value!==null&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));
  return value;
}
async function seed(){
  const dir=new URL('../../database/migrations/',import.meta.url);
  const migrations=(await fs.readdir(dir)).filter(f=>/^\d+.*\.sql$/.test(f)).sort();
  for(const f of migrations)await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
  console.error('Schema ready; seeding synthetic workforce');
  await q(`INSERT INTO users(username,full_name,password_hash,role)
    SELECT 'bench.manager.'||n,'Synthetic manager '||n,'not-a-login-hash','employee' FROM generate_series(1,3) n`);
  await q(`INSERT INTO users(username,full_name,password_hash,role)
     SELECT 'bench.person.'||n,'Synthetic employee '||n,'not-a-login-hash','employee' FROM generate_series(1,$1::int) n`,[employees]);
  await q("INSERT INTO departments(name) SELECT 'Synthetic department '||n FROM generate_series(1,$1::int) n",[deptCount]);
  await q(`INSERT INTO employees(employee_code,user_id,department_id,shift_id,start_date,gender,date_of_birth,field_of_study)
    SELECT 'B-'||u.id,u.id,(SELECT id FROM departments ORDER BY id LIMIT 1 OFFSET ((u.id-4)%$1)::int),
      (SELECT min(id) FROM shifts),DATE '2019-01-01'+((u.id%1400)::int),CASE WHEN u.id%2=0 THEN 'female' ELSE 'male' END,
      DATE '1975-01-01'+((u.id%12000)::int),'Synthetic' FROM users u WHERE u.username LIKE 'bench.person.%'`,[deptCount]);
  await db.exec(`INSERT INTO attendance_records(employee_id,work_date,status,late_minutes,check_in_at)
    SELECT e.id,d::date,CASE WHEN (e.id+extract(doy FROM d)::int)%31=0 THEN 'absent' WHEN (e.id+extract(doy FROM d)::int)%9=0 THEN 'late' ELSE 'present' END,
      CASE WHEN (e.id+extract(doy FROM d)::int)%31<>0 AND (e.id+extract(doy FROM d)::int)%9=0 THEN 15 ELSE 0 END,
      CASE WHEN (e.id+extract(doy FROM d)::int)%31<>0 THEN d+interval '6 hours' END
    FROM employees e CROSS JOIN generate_series('2024-01-01'::date,'2025-12-31'::date,'1 day'::interval) d
    WHERE extract(isodow FROM d)<=5`);
  console.error('Attendance history ready');
  await db.exec(`INSERT INTO leave_requests(employee_id,leave_type_id,start_date,end_date,days,reason,status,decided_at,leave_type_name)
    SELECT e.id,t.id,m::date+5,m::date+6,2,'Synthetic request',CASE WHEN e.id%3=0 THEN 'pending' ELSE 'approved' END,
      CASE WHEN e.id%3<>0 THEN m::date END,t.name
    FROM employees e CROSS JOIN generate_series('2024-01-01'::date,'2025-12-01'::date,'3 months'::interval) m
    CROSS JOIN (SELECT id,name FROM leave_types WHERE has_balance ORDER BY id LIMIT 1) t`);
  await db.exec(`INSERT INTO employee_progress(employee_id,kind,from_assignment,to_assignment,reason,salary_applied,recorded_by_user_id,recorded_at)
    SELECT id,CASE WHEN id%6=0 THEN 'promotion' ELSE 'lateral_transfer' END,'{}','{}','Synthetic movement',false,1,
      '2025-01-01'::date+(id%350)::int FROM employees WHERE id%3=0;
    INSERT INTO positions(department_id,name) SELECT id,'Synthetic officer' FROM departments;
    INSERT INTO internal_vacancies(title,department_id,position_id,closing_on,status,published_at,created_by_user_id)
    SELECT 'Synthetic vacancy '||p.id,p.department_id,p.id,'2025-12-31','closed','2025-01-01',1 FROM positions p;
    INSERT INTO vacancy_applications(vacancy_id,employee_id,profile_snapshot,applied_at)
    SELECT v.id,e.id,'{}',('2025-01-01'::date+(e.id%330)::int)::timestamp
      FROM employees e JOIN internal_vacancies v ON v.department_id=e.department_id WHERE e.id%3=0;
    INSERT INTO appraisal_cycles(name,kind,starts_on,ends_on,due_on,opened_at)
    SELECT 'Synthetic annual '||y,'annual',make_date(y,1,1),make_date(y,12,30),make_date(y,12,31),make_date(y,1,1) FROM generate_series(2024,2025) y;
    INSERT INTO appraisal_assignments(cycle_id,employee_id,reviewer_id)
    SELECT c.id,e.id,1 FROM appraisal_cycles c CROSS JOIN employees e;
    INSERT INTO training_calls(title,provider,start_on,end_on,nomination_deadline,status,published_at,training_type)
    SELECT 'Synthetic course '||n,'Synthetic provider',m::date+5,m::date+7,m::date,'closed',m::date,'short_term'
    FROM generate_series('2024-01-01'::date,'2025-12-01'::date,'1 month'::interval) WITH ORDINALITY AS months(m,n);
    INSERT INTO training_call_recipients(call_id,employee_id)
    SELECT c.id,e.id FROM training_calls c CROSS JOIN employees e WHERE e.id%4=c.id%4;
    INSERT INTO training_records(call_id,employee_id,title,provider,start_on,end_on,status)
    SELECT tr.call_id,tr.employee_id,c.title,c.provider,c.start_on,c.end_on,CASE WHEN tr.employee_id%3=0 THEN 'in_progress' ELSE 'completed' END
    FROM training_call_recipients tr JOIN training_calls c ON c.id=tr.call_id;`);
  console.error('Operational history ready; creating funded synthetic loans');
  await db.exec(`INSERT INTO staff_loan_types(name,created_by_user_id,updated_by_user_id) VALUES('Synthetic loan',1,1);
    INSERT INTO staff_loans(employee_id,loan_type_id,loan_type_name,purpose,principal_minor,repayment_months,repayment_start_month,created_by_user_id)
    SELECT id,1,'Synthetic loan','Benchmark',240000,24,'2025-01-01',1 FROM employees WHERE id%11=0;
    INSERT INTO staff_loan_installments(loan_id,schedule_version,installment_no,due_month,amount_minor)
    SELECT l.id,1,n,('2025-01-01'::date+make_interval(months=>n-1))::date,10000 FROM staff_loans l CROSS JOIN generate_series(1,24) n;
    UPDATE staff_loans SET status='pending',submitted_by_user_id=1,submitted_at='2024-12-01';
    UPDATE staff_loans SET status='approved',approved_by_user_id=2,approved_at='2024-12-02';
    INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,recorded_by_user_id,payment_method,payment_reference)
    SELECT id,'disbursement',principal_minor,'2024-12-03','bench-disburse-'||id,3,'cash','bench-disburse-'||id FROM staff_loans;
    UPDATE staff_loans SET status='active';
    INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,recorded_by_user_id,payment_method,payment_reference)
    SELECT id,'direct_repayment',10000,'2025-04-01','bench-direct-'||id,3,'cash','bench-direct-'||id FROM staff_loans;`);
  console.error('Loan history ready; generating payroll snapshots');
  await db.exec("INSERT INTO payroll_periods(period_month) SELECT m::date FROM generate_series('2024-01-01'::date,'2025-12-01'::date,'1 month'::interval) m");
  // Use real stored payroll constraints; only July 2025 has automatic loan
  // deductions. Other deductions make the repayment-item scan representative.
  await db.exec(`INSERT INTO payroll_entries(period_id,employee_id,employee_code,employee_name,basic_minor,allowance_minor,benefit_minor,gross_minor,
    taxable_income_minor,income_tax_rate,income_tax_fixed_deduction_minor,income_tax_minor,other_tax_minor,pensionable_minor,
    employee_pension_rate,employee_pension_minor,employer_pension_rate,employer_pension_minor,other_deductions_minor,net_minor,employer_cost_minor,allowances,benefits)
    SELECT p.id,e.id,e.employee_code,u.full_name,500000,20000,10000,530000,520000,20,0,100000,0,500000,7,35000,11,55000,
    CASE WHEN l.id IS NOT NULL AND p.period_month='2025-07-01' THEN 11000 ELSE 1000 END,
    395000-CASE WHEN l.id IS NOT NULL AND p.period_month='2025-07-01' THEN 11000 ELSE 1000 END,585000,
    '[{"type":"Transport","amountMinor":20000,"taxable":true}]'::jsonb,'[{"type":"Cash benefit","amountMinor":10000,"taxable":false}]'::jsonb
    FROM payroll_periods p CROSS JOIN employees e JOIN users u ON u.id=e.user_id LEFT JOIN staff_loans l ON l.employee_id=e.id;
    INSERT INTO payroll_entry_items(entry_id,kind,label,amount_minor) SELECT id,'other','Synthetic deduction',1000 FROM payroll_entries;
    INSERT INTO payroll_entry_items(entry_id,kind,label,amount_minor,source_id)
    SELECT e.id,'staff_loan_repayment','Synthetic loan',10000,l.id FROM payroll_entries e JOIN payroll_periods p ON p.id=e.period_id
    JOIN staff_loans l ON l.employee_id=e.employee_id WHERE p.period_month='2025-07-01';`);
  const {rows:periods}=await q("SELECT id,to_char(period_month,'YYYY-MM-DD') AS month FROM payroll_periods ORDER BY period_month");
  for(const p of periods){
    await db.exec(`BEGIN;
      UPDATE payroll_periods SET status='approved',config_snapshot='{"settings":{"currencyCode":"ETB"}}',approved_at=period_month+interval '20 days',approved_by_user_id=2 WHERE id=${Number(p.id)};
      UPDATE payroll_periods SET status='paid',paid_on=period_month+interval '25 days',paid_by_user_id=3 WHERE id=${Number(p.id)};
      INSERT INTO staff_loan_transactions(loan_id,kind,amount_minor,transaction_date,request_key,recorded_by_user_id,payroll_entry_id)
      SELECT i.source_id,'payroll_repayment',i.amount_minor,p.paid_on,'bench-pay-'||i.id,3,e.id
      FROM payroll_entry_items i JOIN payroll_entries e ON e.id=i.entry_id JOIN payroll_periods p ON p.id=e.period_id
      WHERE p.id=${Number(p.id)} AND i.kind='staff_loan_repayment';
      COMMIT;`);
  }
  // A payment date can fall in a different month from its payroll cohort.
  await db.exec(`INSERT INTO payroll_settlements(period_id,kind,amount_minor,payment_date,reference,notes,request_id,recorded_by_user_id)
    SELECT id,'income_tax',50000,paid_on+10,'bench-tax-'||id,'Synthetic payment',
      ('00000000-0000-4000-8000-'||lpad(id::text,12,'0'))::uuid,3 FROM payroll_periods;`);
  await db.exec('ANALYZE');
  const tables=['employees','attendance_records','payroll_periods','payroll_entries','payroll_entry_items','staff_loans',
    'staff_loan_transactions','staff_loan_installments','leave_requests','appraisal_assignments','training_records','vacancy_applications','payroll_settlements'];
  const counts={};for(const table of tables)counts[table]=Number((await q('SELECT count(*) AS n FROM '+table)).rows[0].n);
  assert.equal(counts.employees,employees);
  assert.equal(counts.payroll_entries,employees*months);
  return {migrations:migrations.at(-1),counts};
}

async function measure(name,fn){
  const initial=await fn(),digest=hash(initial),times=[];
  for(let i=0;i<samples;i++){
    const start=performance.now(),data=await fn();times.push(performance.now()-start);
    assert.equal(hash(data),digest,name+' result changed between identical reads');
  }
  times.sort((a,b)=>a-b);
  const result={name,medianMs:Math.round(times[Math.floor(times.length/2)]*10)/10,maxMs:Math.round(times.at(-1)*10)/10,
    bytes:Buffer.byteLength(JSON.stringify(initial)),digest};
  console.error(name+': '+result.medianMs+' ms median; '+result.bytes+' bytes');
  return {result,data:initial};
}
try{
  const seeded=await seed(),seedMs=Math.round(performance.now()-seedStart),results=[];
  const dataById=new Map();
  function filters(def){return def.payroll?payrollFilters:def.snapshot?{}:def.annual?{year:2025}:dateFilters;}
  for(const definition of analyticsRegistry){
    const def=authorizedAnalysis(admin,definition.id),input=filters(def);
    const {result,data}=await measure(def.id,()=>def.read(admin,input));results.push(result);dataById.set(def.id,data);
  }
  for(const id of ['attendance-intelligence','payroll-overview','loan-portfolio','leave-balance-intelligence']){
    const def=authorizedAnalysis(scoped,id),input=filters(def),{result,data}=await measure(id+' / department scope',()=>def.read(scoped,input));results.push(result);
    for(const d of data.datasets??[data])assert.ok((d.departments??d.items??[]).every(row=>row.departmentId===1),id+' leaked a department');
  }
  const def=authorizedAnalysis(admin,'payroll-overview');
  const exported=await renderAnalyticsExport(def,dataById.get(def.id),payrollFilters,'currency:ETB','xlsx');
  assert.ok(exported.rowCount>0);
  const portfolio=dataById.get('loan-portfolio').datasets[0].current,ledger=dataById.get('loan-ledger').datasets[0].current;
  assert.equal(portfolio.outstandingMinor,ledger.closingMinor);
  const attendance=dataById.get('attendance-intelligence').current;
  assert.ok(attendance.total>employees*250);
  const gross=dataById.get('payroll-overview').datasets[0].current.grossMinor;
  assert.equal(gross,String(BigInt(employees)*530000n));
  console.log(JSON.stringify({engine:'PGlite embedded PostgreSQL (single process, warmed, no HTTP/network)',asOf:companyDate(),employees,months,samples,seedMs,...seeded,
    exportRows:exported.rowCount,exportBytes:Buffer.byteLength(exported.buffer),results},null,2));
}finally{await db.close();}
