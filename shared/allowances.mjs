// Allowance amounts are whole minor units. A template can contain up to 30 names;
// the employee package can contain up to 60 after combining position and grade templates.
export const MAX_ALLOWANCE_MINOR = 9_999_999_999_999;
export const MAX_TEMPLATE_ALLOWANCES = 30;
export const MAX_PROFILE_ALLOWANCES = 60;
const key = type => type.trim().toLowerCase();

export function allowanceTotals(items) {
  return { allowanceMinor: items.reduce((n, row) => n + row.amountMinor, 0),
    taxableAllowanceMinor: items.reduce((n, row) => n + (row.taxable ? row.amountMinor : 0), 0) };
}
export function parseAllowances(input, max = MAX_TEMPLATE_ALLOWANCES, kind = 'allowance') {
  if (!Array.isArray(input) || input.length > max) return { error: `Enter up to ${max} ${kind}s` };
  const seen = new Set(), value = [];
  for (const [i, row] of input.entries()) {
    const type = typeof row?.type === 'string' ? row.type.trim() : '';
    const prefix = `${kind[0].toUpperCase()+kind.slice(1)} ${i + 1}: `;
    if (!type || type.length > 100) return { error: prefix + 'enter a type of 1–100 characters' };
    if (seen.has(key(type))) return { error: prefix + `${kind} types must be unique (ignoring case)` };
    if (!Number.isSafeInteger(row.amountMinor) || row.amountMinor < 0 || row.amountMinor > MAX_ALLOWANCE_MINOR) return { error: prefix + 'enter a valid nonnegative amount' };
    if (typeof row.taxable !== 'boolean') return { error: prefix + `choose whether the ${kind} is taxable` };
    seen.add(key(type));
    value.push({ type, amountMinor: row.amountMinor, taxable: row.taxable });
  }
  if (allowanceTotals(value).allowanceMinor > MAX_ALLOWANCE_MINOR) return { error: `Combined ${kind} amount is too large` };
  return { value };
}
// Canonical order of properties, independent of PostgreSQL jsonb serialization.
export const normalizeAllowances = rows => rows.map(({type, amountMinor, taxable}) => ({type, amountMinor, taxable}));
export const legacyAllowance = (amount, taxable) => amount > 0 ? [{type:'Allowance',amountMinor:amount,taxable:Boolean(taxable)}] : [];
export const allowanceValues = (items) => {
  const {allowanceMinor,taxableAllowanceMinor} = allowanceTotals(items);
  return { allowances:items, allowanceMinor, allowanceTaxable:taxableAllowanceMinor > 0 };
};
export const benefitValues = items => ({benefits:items, benefitMinor:allowanceTotals(items).allowanceMinor});
export function mergeAllowances(...lists) {
  const items = new Map();
  for (const list of lists) for (const item of list ?? []) items.set(key(item.type), item);
  return [...items.values()];
}
// Preserve the original single-allowance grade replacement for legacy records.
// Named position defaults are overridden by the same name on a job grade.
export function composePositionSalary(position, grade) {
  if (!position) return null;
  const selected = grade ? {...position, basicMinor:grade.basicMinor, allowanceMinor:grade.allowanceMinor} : position;
  const benefits = position.benefits == null && grade?.benefits == null ? {} : benefitValues(mergeAllowances(position.benefits, grade?.benefits));
  if (position.allowances == null && grade?.allowances == null) return {...selected,...benefits};
  const positionItems = position.allowances ?? (grade ? [] : legacyAllowance(position.allowanceMinor, position.allowanceTaxable));
  const gradeItems = grade ? grade.allowances ?? legacyAllowance(grade.allowanceMinor, position.allowanceTaxable) : [];
  const items = mergeAllowances(positionItems, gradeItems);
  return {...selected, ...allowanceValues(items), ...benefits};
}
