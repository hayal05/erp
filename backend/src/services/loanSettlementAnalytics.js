import {v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission} from './permissions.js';
import {permissionScope,scopeSql} from './accessScope.js';
import {withTransaction} from '../db/pool.js';
import {companyDate} from './attendance.js';
import {staffLoanReportLookups} from './staffLoanReports.js';
import {staffLoanMonitoringColumns,staffLoanMonitorJoin} from './staffLoans.js';
import {LIABILITY_CTE,SETTLEMENT_KINDS} from './settlements.js';
import {workforcePeriodSchema,workforceRange} from './workforceAnalytics.js';

const loanRead='staff_loans.read',settlementRead='settlements.read';
const fundedStatuses=['active','paused','repaid'];
export const loanSettlementDefinitions=[
  {id:'loan-portfolio',group:'Staff loans',title:'Loan portfolio & repayment monitoring',permission:loanRead,snapshot:true,loan:true},
  {id:'loan-ledger',group:'Staff loans',title:'Disbursements & repayments',permission:loanRead,loan:true},
  {id:'settlement-liabilities',group:'Settlements',title:'Payroll settlement obligations',permission:settlementRead},
  {id:'settlement-transfers',group:'Settlements',title:'Actual settlement transfers',permission:settlementRead},
];
const permitted=(user,def)=>hasPermission(user,def.permission)&&(def.loan||permissionScope(user,def.permission)===null);
export const loanSettlementCatalog=user=>loanSettlementDefinitions.filter(def=>permitted(user,def))
  .map(({id,group,title})=>({id,group,title}));
const {departmentId,...periodSchema}=workforcePeriodSchema;
export const loanSettlementSchema=def=>def.snapshot
  ?{departmentId,loanTypeId:v.int({min:1}),status:v.enum({values:fundedStatuses})}
  :{...periodSchema,...(def.loan?{departmentId,loanTypeId:v.int({min:1})}:{})};
function access(user,def){
  if(!loanSettlementDefinitions.includes(def)||!permitted(user,def))throw new HttpError(403,'This activity is not allowed','forbidden');
}
const tx=work=>withTransaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  return work(db);
});
export async function loanSettlementLookups(user,def){
  access(user,def);
  const today=companyDate();
  if(def.loan)return {...await staffLoanReportLookups(user),latestMonth:today.slice(0,7)};
  // Settlement payments are company-wide; never expose a department selector
  // or use a payroll-reader's broader/narrower employee scope.
  return {latestMonth:today.slice(0,7)};
}
const int=value=>Number(value??0);
const money=value=>BigInt(value??0);
const depKey=r=>r.department_id==null?'unassigned':String(r.department_id);
const depIdentity=r=>({id:depKey(r),departmentId:r.department_id==null?null:Number(r.department_id),departmentName:r.department_name??'Unassigned'});
const typeKey=r=>JSON.stringify([String(r.loan_type_id),r.loan_type_name]);
const typeIdentity=r=>({id:typeKey(r),loanTypeId:Number(r.loan_type_id),label:r.loan_type_name});
const currencyKey=r=>r.currency?`currency:${r.currency}`:`unknown:${r.origin_month??r.month}`;
const currencyInfo=(key,row)=>({key,currency:row.currency??null,originMonth:row.currency?null:row.origin_month??row.month});
function group(rows,key){
  const map=new Map();for(const row of rows){const k=key(row);if(!map.has(k))map.set(k,[]);map.get(k).push(row);}return map;
}
const sum=(rows,key)=>rows.reduce((n,r)=>n+money(r[key]),0n);
const stringTotals=(keys,rows)=>Object.fromEntries(keys.map(key=>[key,sum(rows,key).toString()]));
const sortMoney=(rows,key)=>rows.sort((a,b)=>money(a[key])>money(b[key])?-1:money(a[key])<money(b[key])?1:String(a.id).localeCompare(String(b.id)));
const currencyOrder=(a,b)=>a.key.localeCompare(b.key);
function groupedOutput(rows,key,identity,totals,sortKey){
  return sortMoney([...group(rows,key)].map(([,list])=>({...identity(list[0]),...totals(list)})),sortKey);
}
const portfolioMoney=['disbursedMinor','repaidMinor','outstandingMinor','reservedMinor','overdueMinor','dueMinor'];
function portfolioTotals(rows){
  const result=stringTotals(portfolioMoney,rows);
  result.fundedCount=rows.reduce((n,r)=>n+int(r.loan_count),0);
  for(const status of fundedStatuses)result[status+'Count']=rows.filter(r=>r.status===status).reduce((n,r)=>n+int(r.loan_count),0);
  result.overdueCount=rows.reduce((n,r)=>n+int(r.overdue_count),0);
  return result;
}
export function buildPortfolio(rows,filters,today){
  const datasets=[...group(rows,currencyKey)].map(([key,list])=>({
    ...currencyInfo(key,list[0]),current:portfolioTotals(list),
    departments:groupedOutput(list,depKey,depIdentity,portfolioTotals,'outstandingMinor'),
    types:groupedOutput(list,typeKey,typeIdentity,portfolioTotals,'outstandingMinor'),
    statuses:groupedOutput(list,r=>r.status,r=>({id:r.status,label:r.status}),portfolioTotals,'outstandingMinor'),
  })).sort(currencyOrder);
  return {asOf:today,departmentId:filters.departmentId??null,loanTypeId:filters.loanTypeId??null,status:filters.status??null,datasets};
}
async function readPortfolio(db,user,filters){
  const today=companyDate(),args=[today.slice(0,7)+'-01',filters.departmentId??null,filters.loanTypeId??null,filters.status??null];
  const scope=scopeSql(user,loanRead,'e',args);
  const {rows}=await db.query(`WITH visible AS (
    SELECT l.currency_code AS currency,e.department_id,d.name AS department_name,l.loan_type_id,l.loan_type_name,l.status,
      b.disbursed_minor,b.repaid_minor,b.outstanding_minor,${staffLoanMonitoringColumns}
    FROM staff_loans l JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id
    JOIN staff_loan_balances b ON b.loan_id=l.id LEFT JOIN staff_loan_payroll_reservations pr ON pr.loan_id=l.id
    ${staffLoanMonitorJoin('$1')}
    WHERE b.disbursed_minor>0 AND l.status IN ('active','paused','repaid') AND ${scope}
      AND ($2::bigint IS NULL OR e.department_id=$2) AND ($3::bigint IS NULL OR l.loan_type_id=$3)
      AND ($4::text IS NULL OR l.status=$4)
  )
  SELECT currency,department_id,department_name,loan_type_id,loan_type_name,status,count(*)::int AS loan_count,
    count(*) FILTER(WHERE overdue_minor>0)::int AS overdue_count,
    sum(disbursed_minor)::text AS "disbursedMinor",sum(repaid_minor)::text AS "repaidMinor",sum(outstanding_minor)::text AS "outstandingMinor",
    sum(reserved_minor)::text AS "reservedMinor",sum(overdue_minor)::text AS "overdueMinor",sum(due_minor)::text AS "dueMinor"
  FROM visible GROUP BY currency,department_id,department_name,loan_type_id,loan_type_name,status`,args);
  return buildPortfolio(rows,filters,today);
}
const ledgerKeys=['disbursedMinor','directMinor','payrollMinor'];
function ledgerFlow(rows){
  const result=stringTotals(ledgerKeys,rows);
  const repaid=money(result.directMinor)+money(result.payrollMinor);
  return {...result,repaidMinor:repaid.toString(),netMinor:(money(result.disbursedMinor)-repaid).toString()};
}
const inRange=(rows,range)=>range?rows.filter(r=>r.month!=null&&r.month>=range.fromMonth&&r.month<=range.toMonth):[];
const beforeRange=(rows,fromMonth)=>rows.filter(r=>r.month==null||r.month<fromMonth);
function ledgerPeriod(rows,range){
  const opening=money(ledgerFlow(beforeRange(rows,range.fromMonth)).netMinor),flow=ledgerFlow(inRange(rows,range));
  return {...flow,openingMinor:opening.toString(),closingMinor:(opening+money(flow.netMinor)).toString()};
}
const nonzeroLedger=t=>['openingMinor','disbursedMinor','repaidMinor'].some(key=>money(t[key])!==0n);
function loanGroup(rows,filters,compare,key,identity){
  const current=filters;
  return sortMoney([...group(rows,key)].map(([,list])=>({...identity(list[0]),...ledgerPeriod(list,current),
    comparison:compare?ledgerPeriod(list,compare):null}))
    .filter(row=>nonzeroLedger(row)||(row.comparison&&nonzeroLedger(row.comparison))),'closingMinor');
}
export function buildLoanLedger(rows,filters,today){
  const {months,compare}=workforceRange(filters,today);
  const datasets=[];
  for(const [key,list] of group(rows,currencyKey)){
    const current=ledgerPeriod(list,filters),comparison=compare?ledgerPeriod(list,compare):null;
    if(!nonzeroLedger(current)&&!(comparison&&nonzeroLedger(comparison)))continue;
    let running=money(current.openingMinor);
    const trend=months.map(month=>{
      const flow=ledgerFlow(list.filter(r=>r.month===month)),opening=running;
      running+=money(flow.netMinor);
      return {month,totals:{...flow,openingMinor:opening.toString(),closingMinor:running.toString()}};
    });
    datasets.push({...currencyInfo(key,list[0]),current,comparison,trend,
      departments:loanGroup(list,filters,compare,depKey,depIdentity),
      types:loanGroup(list,filters,compare,typeKey,typeIdentity)});
  }
  return {asOf:today,fromMonth:filters.fromMonth,toMonth:filters.toMonth,comparisonRange:compare,
    departmentId:filters.departmentId??null,loanTypeId:filters.loanTypeId??null,datasets:datasets.sort(currencyOrder)};
}
async function readLedger(db,user,filters){
  const today=companyDate(),range=workforceRange(filters,today);
  const args=[range.earliest+'-01',range.end+'-01',today,filters.departmentId??null,filters.loanTypeId??null];
  const scope=scopeSql(user,loanRead,'e',args);
  // Collapse pre-range transactions into opening balances. This reads only
  // the immutable principal ledger; settlements never join this calculation.
  const {rows}=await db.query(`SELECT CASE WHEN t.transaction_date<$1::date THEN NULL ELSE to_char(t.transaction_date,'YYYY-MM') END AS month,
    l.currency_code AS currency,e.department_id,d.name AS department_name,l.loan_type_id,l.loan_type_name,
    COALESCE(sum(t.amount_minor) FILTER(WHERE t.kind='disbursement'),0)::text AS "disbursedMinor",
    COALESCE(sum(t.amount_minor) FILTER(WHERE t.kind='direct_repayment'),0)::text AS "directMinor",
    COALESCE(sum(t.amount_minor) FILTER(WHERE t.kind='payroll_repayment'),0)::text AS "payrollMinor"
    FROM staff_loan_transactions t JOIN staff_loans l ON l.id=t.loan_id JOIN employees e ON e.id=l.employee_id
    LEFT JOIN departments d ON d.id=e.department_id
    WHERE t.transaction_date<$2::date AND t.transaction_date<=$3::date AND ${scope}
      AND ($4::bigint IS NULL OR e.department_id=$4) AND ($5::bigint IS NULL OR l.loan_type_id=$5)
    GROUP BY month,l.currency_code,e.department_id,d.name,l.loan_type_id,l.loan_type_name`,args);
  return buildLoanLedger(rows,filters,today);
}
const settlementKeys=['taxDueMinor','taxSettledMinor','pensionDueMinor','pensionSettledMinor','loanDueMinor','loanSettledMinor'];
function liabilityTotals(rows){
  if(!rows.length)return null;
  const result=stringTotals(settlementKeys,rows);
  const due=money(result.taxDueMinor)+money(result.pensionDueMinor)+money(result.loanDueMinor);
  const settled=money(result.taxSettledMinor)+money(result.pensionSettledMinor)+money(result.loanSettledMinor);
  return {...result,dueMinor:due.toString(),settledMinor:settled.toString(),outstandingMinor:(due-settled).toString(),
    taxOutstandingMinor:(money(result.taxDueMinor)-money(result.taxSettledMinor)).toString(),
    pensionOutstandingMinor:(money(result.pensionDueMinor)-money(result.pensionSettledMinor)).toString(),
    loanOutstandingMinor:(money(result.loanDueMinor)-money(result.loanSettledMinor)).toString(),periodCount:rows.length};
}
export function buildSettlementLiabilities(rows,filters,today){
  const {months,compare}=workforceRange(filters,today,{allowFuture:true});
  const datasets=[];
  for(const [key,list] of group(rows,currencyKey)){
    const selected=inRange(list,filters);if(!selected.length)continue;
    const currency=currencyInfo(key,list[0]),comparisonRange=currency.currency?compare:null;
    datasets.push({...currency,current:liabilityTotals(selected),comparison:liabilityTotals(inRange(list,comparisonRange)),comparisonRange,
      trend:months.map(month=>({month,totals:liabilityTotals(selected.filter(r=>r.month===month))})),
      periods:selected.map(row=>({id:row.month,month:row.month,paidOn:row.paid_on,...liabilityTotals([row])})).sort((a,b)=>b.month.localeCompare(a.month))});
  }
  return {asOf:today,fromMonth:filters.fromMonth,toMonth:filters.toMonth,comparisonRange:compare,datasets:datasets.sort(currencyOrder)};
}
async function readLiabilities(db,filters){
  const today=companyDate(),range=workforceRange(filters,today,{allowFuture:true});
  // Reuse the exact existing settlement liability and payment aggregate.
  const {rows}=await db.query(`${LIABILITY_CTE}
    SELECT to_char(period_month,'YYYY-MM') AS month,to_char(paid_on,'YYYY-MM-DD') AS paid_on,NULLIF(currency,'') AS currency,
    tax_due::text AS "taxDueMinor",tax_settled::text AS "taxSettledMinor",
    (employee_pension+employer_pension)::text AS "pensionDueMinor",pension_settled::text AS "pensionSettledMinor",
    loan_due::text AS "loanDueMinor",loan_settled::text AS "loanSettledMinor"
    FROM balances WHERE period_month>=$1::date AND period_month<$2::date`,[range.earliest+'-01',range.end+'-01']);
  return buildSettlementLiabilities(rows,filters,today);
}
const paymentKeys=['taxMinor','pensionMinor','loanFundMinor'];
function transferTotals(rows){
  const result=stringTotals(paymentKeys,rows);
  return {...result,transferredMinor:(money(result.taxMinor)+money(result.pensionMinor)+money(result.loanFundMinor)).toString(),
    paymentCount:rows.reduce((n,r)=>n+int(r.payment_count),0)};
}
export function buildSettlementTransfers(rows,filters,today){
  const {months,compare}=workforceRange(filters,today);
  const datasets=[];
  for(const [key,list] of group(rows,currencyKey)){
    const selected=inRange(list,filters),currency=currencyInfo(key,list[0]),comparisonRange=currency.currency?compare:null;
    const prior=inRange(list,comparisonRange);
    if(!selected.length&&!prior.length)continue;
    datasets.push({...currency,current:transferTotals(selected),comparison:comparisonRange?transferTotals(prior):null,comparisonRange,
      trend:months.map(month=>({month,totals:transferTotals(selected.filter(r=>r.month===month))})),
      periods:groupedOutput(selected,r=>r.origin_month,r=>({id:r.origin_month,month:r.origin_month}),transferTotals,'transferredMinor')});
  }
  return {asOf:today,fromMonth:filters.fromMonth,toMonth:filters.toMonth,comparisonRange:compare,datasets:datasets.sort(currencyOrder)};
}
async function readTransfers(db,filters){
  const today=companyDate(),range=workforceRange(filters,today);
  const {rows}=await db.query(`SELECT to_char(s.payment_date,'YYYY-MM') AS month,to_char(p.period_month,'YYYY-MM') AS origin_month,
    NULLIF(p.config_snapshot->'settings'->>'currencyCode','') AS currency,count(*)::int AS payment_count,
    COALESCE(sum(s.amount_minor) FILTER(WHERE s.kind='income_tax'),0)::text AS "taxMinor",
    COALESCE(sum(s.amount_minor) FILTER(WHERE s.kind='pension'),0)::text AS "pensionMinor",
    COALESCE(sum(s.amount_minor) FILTER(WHERE s.kind='staff_loan_repayment'),0)::text AS "loanFundMinor"
    FROM payroll_settlements s JOIN payroll_periods p ON p.id=s.period_id
    WHERE p.status='paid' AND s.payment_date>=$1::date AND s.payment_date<$2::date AND s.payment_date<=$3::date
      AND s.kind=ANY($4::text[])
    GROUP BY month,origin_month,currency`,[range.earliest+'-01',range.end+'-01',today,SETTLEMENT_KINDS]);
  return buildSettlementTransfers(rows,filters,today);
}
export async function readLoanSettlement(user,def,filters){
  access(user,def);
  return tx(db=>def.id==='loan-portfolio'?readPortfolio(db,user,filters)
    :def.id==='loan-ledger'?readLedger(db,user,filters)
    :def.id==='settlement-liabilities'?readLiabilities(db,filters):readTransfers(db,filters));
}
