import { monthSpan, MONTH_PATTERN, shiftMonth, MAX_ANALYTICS_MONTHS } from '../../../shared/analyticsPeriods.mjs';

export const comparisonOptions = [
  { value: 'previous_month', label: 'Previous month' },
  { value: 'previous_year', label: 'Same month last year' },
  { value: 'none', label: 'No comparison' },
];
export const periodOptions = [
  { value: '1', label: 'Latest month' }, { value: '3', label: 'Last 3 months' },
  { value: '6', label: 'Last 6 months' }, { value: '12', label: 'Last 12 months' },
  { value: 'custom', label: 'Custom range' },
];
export function rangeForPeriod(period, anchor) {
  return { fromMonth: shiftMonth(anchor, 1 - Number(period)), toMonth: anchor };
}
export function validateAnalyticsRange({ fromMonth, toMonth }) {
  if (!MONTH_PATTERN.test(fromMonth ?? '') || !MONTH_PATTERN.test(toMonth ?? '')) return 'Choose valid start and end months';
  const count = monthSpan(fromMonth, toMonth);
  if (count < 1 || count > MAX_ANALYTICS_MONTHS) return `Choose a range of 1–${MAX_ANALYTICS_MONTHS} months`;
  return '';
}
export function monthLabel(month, long = false) {
  if (!month) return '';
  return new Intl.DateTimeFormat('en', { month: long ? 'long' : 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(month + '-01T00:00:00Z'));
}
const group = value => value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export function minorMoney(value) {
  const balance = BigInt(value), abs = balance < 0n ? -balance : balance;
  return `${balance < 0n ? '-' : ''}${group(abs / 100n)}.${String(abs % 100n).padStart(2,'0')}`;
}
export function compactMoney(value) {
  const balance = BigInt(value), abs = balance < 0n ? -balance : balance;
  const unit = abs >= 100_000_000_000n ? [100_000_000_000n, 'B'] : abs >= 100_000_000n ? [100_000_000n, 'M'] : abs >= 100_000n ? [100_000n, 'K'] : null;
  if (!unit) return minorMoney(value);
  const rounded = (abs * 100n + unit[0] / 2n) / unit[0];
  return `${balance < 0n ? '-' : ''}${group(rounded / 100n)}.${String(rounded % 100n).padStart(2,'0')}${unit[1]}`;
}
// Signed percentage change; zero and missing baselines are not comparable.
export function percentChange(current, previous) {
  if (previous == null || BigInt(previous) === 0n) return null;
  const base = BigInt(previous), delta = BigInt(current) - base;
  const abs = delta < 0n ? -delta : delta, denominator = base < 0n ? -base : base;
  const scaled = (abs * 1000n + denominator / 2n) / denominator;
  return `${delta < 0n ? '−' : delta > 0n ? '+' : ''}${group(scaled / 10n)}.${scaled % 10n}%`;
}
export function sharePercent(value, total) {
  const denominator = BigInt(total);
  if (denominator <= 0n) return '—';
  const scaled = (BigInt(value) * 1000n + denominator / 2n) / denominator;
  return `${scaled / 10n}.${scaled % 10n}%`;
}
export const currencyLabel = currency => currency ?? 'Currency not recorded';
// For chart geometry only; exact text always uses minor-unit BigInt.
export const chartPercent = (part, whole) => BigInt(whole) <= 0n ? 0 : Number(BigInt(part) * 100000n / BigInt(whole)) / 1000;
export function trendBounds(trend) {
  let min = 0n, max = 0n;
  for (const { totals } of trend) {
    if (!totals) continue;
    const net = BigInt(totals.netMinor), deductions = BigInt(totals.deductionsMinor);
    const positive = (net > 0n ? net : 0n) + (deductions > 0n ? deductions : 0n);
    if (positive > max) max = positive;
    if (net < min) min = net;
  }
  return { min, max, span: max - min || 1n };
}
export function selectDataset(datasets, selected) {
  return datasets.find(data => data.key === selected) ?? datasets[0] ?? null;
}
