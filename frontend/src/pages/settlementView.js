import { parseMoney } from '../api/money.js';
export const LOAN_FUND_KIND = 'staff_loan_repayment';
export const settlementLabel = kind => ({income_tax:'Income tax',pension:'Pension',[LOAN_FUND_KIND]:'Staff loan fund'})[kind]??'Settlement';
export const isPeriodSettled = row => row.incomeTaxBalanceMinor===0 && row.pensionBalanceMinor===0 && (row.staffLoanBalanceMinor??0)===0;
export function payable(row,kind) {
  if(kind===LOAN_FUND_KIND)return {due:row.staffLoanRepaymentMinor,paid:row.staffLoanSettledMinor,balance:row.staffLoanBalanceMinor};
  return kind==='income_tax' ? {due:row.incomeTaxMinor,paid:row.incomeTaxSettledMinor,balance:row.incomeTaxBalanceMinor}
    : {due:row.pensionMinor,paid:row.pensionSettledMinor,balance:row.pensionBalanceMinor};
}
export function paymentPayload(form,balance,today,kind,requestId,earliest) {
  const errors={};let amountMinor;
  try{amountMinor=parseMoney(form.amount);if(amountMinor===0)errors.amount='Enter an amount greater than zero';else if(amountMinor>balance)errors.amount='Amount exceeds the remaining balance';}catch(e){errors.amount=e.message;}
  if(!/^\d{4}-\d{2}-\d{2}$/.test(form.paymentDate)||form.paymentDate>today)errors.paymentDate='Choose today or an earlier payment date';
  else if(kind===LOAN_FUND_KIND&&earliest&&form.paymentDate<earliest)errors.paymentDate='Choose the payroll payment date or later';
  if(!form.reference.trim())errors.reference='Enter the payment reference';
  return Object.keys(errors).length?{errors}:{value:{kind,amountMinor,paymentDate:form.paymentDate,reference:form.reference.trim(),notes:form.notes.trim(),requestId}};
}
