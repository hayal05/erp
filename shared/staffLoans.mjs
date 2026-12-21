// Same minor-unit ceiling as the ERP money utilities.
const MAX_MINOR=9_999_999_999_999;

// Principal-only quote for Phase 1. Do not use this to deduct from payroll.
// Choose any positive whole-month term that fits the principal and dates.
// Amounts are integer minor units, with the exact remainder in the final month.
export function staffLoanQuote({principalMinor,repaymentMonths,repaymentStartMonth}){
  if(!Number.isSafeInteger(principalMinor)||principalMinor<1||principalMinor>MAX_MINOR)
    throw new RangeError('Enter a positive principal in minor units');
  if(!Number.isSafeInteger(repaymentMonths)||repaymentMonths<1||repaymentMonths>principalMinor)
    throw new RangeError('Enter a positive whole number of months, with at least one minor unit per installment');
  const match=typeof repaymentStartMonth==='string'&&/^(\d{4})-(0[1-9]|1[0-2])-01$/.exec(repaymentStartMonth);
  if(!match||Number(match[1])<1)throw new RangeError('Repayment start must be the first day of a valid month');
  const first=Number(match[1])*12+Number(match[2])-1,last=first+repaymentMonths-1;
  if(last>9999*12+11)throw new RangeError('The repayment end month is outside the supported date range');
  const monthlyMinor=Number(BigInt(principalMinor)/BigInt(repaymentMonths));
  const finalMinor=principalMinor-monthlyMinor*(repaymentMonths-1);
  const monthAt=(index)=>`${String(Math.floor(index/12)).padStart(4,'0')}-${String(index%12+1).padStart(2,'0')}-01`;
  return {principalMinor,repaymentMonths,repaymentStartMonth,repaymentEndMonth:monthAt(last),monthlyMinor,finalMinor};
}

// Lazy iterator avoids allocating a schedule merely to calculate its total.
export function* staffLoanInstallments(terms){
  const quote=staffLoanQuote(terms);
  const [year,month]=quote.repaymentStartMonth.split('-').map(Number);
  const first=year*12+month-1;
  for(let i=0;i<quote.repaymentMonths;i++){
    const index=first+i;
    yield {installmentNo:i+1,dueMonth:`${String(Math.floor(index/12)).padStart(4,'0')}-${String(index%12+1).padStart(2,'0')}-01`,
      amountMinor:i===quote.repaymentMonths-1?quote.finalMinor:quote.monthlyMinor};
  }
}
