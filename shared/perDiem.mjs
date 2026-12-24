// One source of truth for whole-day ETB quotes in the draft editor and API.
export const PER_DIEM_MAX_MINOR=9_999_999_999_999;
export const perDiemTravelTypes=['domestic','international'];
export const perDiemPaymentMethods=['bank_transfer','cash','other'];
export const perDiemPaymentStatuses=['awaiting','recorded','not_applicable'];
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
