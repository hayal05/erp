// Calendar months only; no host-timezone conversion.
export const MAX_ANALYTICS_MONTHS = 24;
export const MONTH_PATTERN = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
export function monthIndex(month) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month ?? '');
  if (!match || Number(match[1]) < 1) throw new RangeError('Choose a valid month');
  return Number(match[1]) * 12 + Number(match[2]) - 1;
}
export function shiftMonth(month, offset) {
  const i = monthIndex(month) + offset;
  const year = Math.floor(i / 12);
  if (year < 1 || year > 9999) throw new RangeError('Month outside supported range');
  return `${String(year).padStart(4, '0')}-${String(i % 12 + 1).padStart(2, '0')}`;
}
export const monthSpan = (from, to) => monthIndex(to) - monthIndex(from) + 1;
export function analyticsMonths(from, to) {
  const count = monthSpan(from, to);
  if (count < 1 || count > MAX_ANALYTICS_MONTHS) throw new RangeError(`Choose a range of 1–${MAX_ANALYTICS_MONTHS} months`);
  return Array.from({ length: count }, (_, i) => shiftMonth(from, i));
}
export const comparisonMonth = (month, comparison) =>
  comparison === 'previous_month' ? shiftMonth(month, -1) : comparison === 'previous_year' ? shiftMonth(month, -12) : null;
