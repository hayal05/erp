import {staffLoanQuote} from '../../../shared/staffLoans.mjs';
import {parseMoney,formatMoney} from '../api/money.js';

export const loanStatusOptions=[
  ['draft','Draft'],['pending','Pending approval'],['approved','Approved'],['active','Active'],
  ['paused','Paused'],['repaid','Repaid'],['rejected','Rejected'],['cancelled','Cancelled']
].map(([value,label])=>({value,label}));
export const loanStatusLabel=value=>loanStatusOptions.find(s=>s.value===value)?.label??value;
export function loanForm(loan){
  return {loanTypeId:loan?String(loan.loanTypeId):'',purpose:loan?.purpose??'',amount:loan?formatMoney(loan.principalMinor):'',
    repaymentMonths:loan?String(loan.repaymentMonths):'',startMonth:loan?.repaymentStartMonth?.slice(0,7)??'',remarks:loan?.remarks??''};
}
export function parseLoanForm(form,employeeId,version=null){
  const fields={};let principalMinor;
  const loanTypeId=Number(form.loanTypeId),repaymentMonths=Number(form.repaymentMonths);
  if(!Number.isSafeInteger(employeeId)||employeeId<1)fields.employeeId='Select an employee';
  if(!Number.isSafeInteger(loanTypeId)||loanTypeId<1)fields.loanTypeId='Select a loan type';
  if(!form.purpose.trim())fields.purpose='Enter the purpose';
  else if(form.purpose.trim().length>1000)fields.purpose='Must be at most 1000 characters';
  if(form.remarks.length>1000)fields.remarks='Must be at most 1000 characters';
  try{principalMinor=parseMoney(form.amount);if(principalMinor===0)throw new Error('Enter a positive amount');}catch(e){fields.principalMinor=e.message;}
  if(!/^\d+$/.test(form.repaymentMonths)||!Number.isSafeInteger(repaymentMonths)||repaymentMonths<1)fields.repaymentMonths='Enter a positive whole number of months';
  if(!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(form.startMonth))fields.repaymentStartMonth='Select a valid start month';
  const repaymentStartMonth=form.startMonth+'-01';
  let quote=null;
  if(!fields.principalMinor&&!fields.repaymentMonths&&!fields.repaymentStartMonth){
    try{quote=staffLoanQuote({principalMinor,repaymentMonths,repaymentStartMonth});}
    catch(e){fields.repaymentMonths=e.message;}
  }
  const body={loanTypeId,purpose:form.purpose.trim(),principalMinor,repaymentMonths,repaymentStartMonth,remarks:form.remarks.trim(),...(version===null?{employeeId}:{version})};
  return {fields,quote,body};
}
// A dashboard aggregate can exceed JavaScript's safe integer range even though
// each loan is individually bounded. Preserve all digits, not a rounded total.
export function formatLoanTotal(minor){
  const n=BigInt(minor??0),whole=(n/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',');
  return whole+'.'+String(n%100n).padStart(2,'0');
}
export function previewRows(quote,limit=6){
  if(!quote)return [];
  const [year,month]=quote.repaymentStartMonth.split('-').map(Number),first=year*12+month-1;
  const indices=Array.from({length:Math.min(quote.repaymentMonths,limit)},(_,i)=>i);
  if(quote.repaymentMonths>limit)indices.push(quote.repaymentMonths-1);
  return indices.map(i=>{
    const date=first+i;
    return {installmentNo:i+1,dueMonth:`${String(Math.floor(date/12)).padStart(4,'0')}-${String(date%12+1).padStart(2,'0')}-01`,
      amountMinor:i===quote.repaymentMonths-1?quote.finalMinor:quote.monthlyMinor};
  });
}

export const loanPaymentMethods=[{value:'bank_transfer',label:'Bank transfer'},{value:'cash',label:'Cash'},{value:'other',label:'Other'}];
export const loanActionLabels={submit:'Submit for approval',approve:'Approve loan',reject:'Reject loan',cancel:'Cancel loan',disburse:'Record disbursement'};
export const loanWorkflowLabels={submit:'Submitted',approve:'Approved',reject:'Rejected',cancel:'Cancelled',disburse:'Disbursed'};
export function loanActions(loan){
  return ['submit','approve','reject','cancel','disburse'].filter(action=>loan?.['can'+action[0].toUpperCase()+action.slice(1)]);
}
export function loanActionPayload(loan,action,form){
  const fields={},body={version:loan.version,note:form.note.trim()};
  if((action==='reject'||action==='cancel')&&!body.note)fields.note='Enter a reason';
  if(body.note.length>1000)fields.note='Must be at most 1000 characters';
  if(action==='disburse'){
    Object.assign(body,{paidOn:form.paidOn,paymentMethod:form.paymentMethod,paymentReference:form.paymentReference.trim()});
    if(!body.paidOn||body.paidOn<loan.approvalDate||body.paidOn>loan.companyToday)fields.paidOn='Choose a payment date from approval through today';
    else if(body.paidOn.slice(0,7)+'-01'>loan.repaymentStartMonth)fields.paidOn='Payment is after the approved first repayment month';
    if(!loanPaymentMethods.some(m=>m.value===body.paymentMethod))fields.paymentMethod='Select payment method';
    if(!body.paymentReference||body.paymentReference.length>200)fields.paymentReference='Enter the payment reference (up to 200 characters)';
  }
  return {fields,body};
}
