// One source of truth for whole-day ETB quotes in the draft editor and API.
export const PER_DIEM_MAX_MINOR=9_999_999_999_999;
export const perDiemTravelTypes=['domestic','international'];
export const perDiemPaymentMethods=['bank_transfer','cash','other'];
export const perDiemPaymentStatuses=['awaiting','recorded','not_required','not_applicable'];
export const perDiemStatuses=['draft','pending','approved','rejected','cancelled'];
const dayMs=86_400_000;
export function isTripDate(value){
  if(typeof value!=='string'||!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
export function tripDays(departureDate,returnDate){
  if(!isTripDate(departureDate)||!isTripDate(returnDate)||returnDate<departureDate)return null;
  return (Date.parse(returnDate+'T00:00:00Z')-Date.parse(departureDate+'T00:00:00Z'))/dayMs+1;
}
export function perDiemQuote({departureDate,returnDate,eligibleDays,dailyRateMinor}){
  const days=tripDays(departureDate,returnDate);
  if(days===null)throw new Error('Select valid departure and return dates');
  if(!Number.isSafeInteger(eligibleDays)||eligibleDays<1||eligibleDays>days)throw new Error('Eligible days must be a whole number within the trip duration');
  if(!Number.isSafeInteger(dailyRateMinor)||dailyRateMinor<1||dailyRateMinor>PER_DIEM_MAX_MINOR)throw new Error('Enter a valid positive daily rate');
  const total=BigInt(eligibleDays)*BigInt(dailyRateMinor);
  if(total>BigInt(PER_DIEM_MAX_MINOR))throw new Error('Total per diem amount is too large');
  return {tripDays:days,eligibleDays,dailyRateMinor,totalMinor:Number(total),currencyCode:'ETB'};
}

// An advance is cash already issued, not another entitlement. Positive balance
// means additional payment; negative means a refund to the company.
export const perDiemSettlementStatuses=['unreconciled','pending','settled'];
export function perDiemReconciliationQuote({actualDepartureDate,actualReturnDate,actualEligibleDays,dailyRateMinor,advanceMinor}){
  const hasDates=!!actualDepartureDate||!!actualReturnDate;
  const days=hasDates?tripDays(actualDepartureDate,actualReturnDate):0;
  if(days===null)throw new Error('Select both valid actual travel dates in order');
  if(!Number.isSafeInteger(actualEligibleDays)||actualEligibleDays<0||actualEligibleDays>days)throw new Error('Actual eligible days must be a whole number within the actual travel period');
  if(!Number.isSafeInteger(dailyRateMinor)||dailyRateMinor<1||dailyRateMinor>PER_DIEM_MAX_MINOR)throw new Error('Invalid saved daily rate');
  if(!Number.isSafeInteger(advanceMinor)||advanceMinor<0||advanceMinor>PER_DIEM_MAX_MINOR)throw new Error('Invalid saved advance');
  const total=BigInt(actualEligibleDays)*BigInt(dailyRateMinor);
  if(total>BigInt(PER_DIEM_MAX_MINOR))throw new Error('Actual per diem amount is too large');
  const balance=total-BigInt(advanceMinor);
  return {actualTotalMinor:Number(total),balanceMinor:Number(balance),additionalMinor:Number(balance>0n?balance:0n),
    refundMinor:Number(balance<0n?-balance:0n),direction:balance>0n?'additional_payment':balance<0n?'refund':'no_transfer'};
}
