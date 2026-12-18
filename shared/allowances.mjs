// Allowance amounts are whole minor units. A template can contain up to 30 names;
// the employee package can contain up to 90 after inheriting three templates.
export const MAX_ALLOWANCE_MINOR = 9_999_999_999_999;
export const MAX_TEMPLATE_ALLOWANCES = 30;
export const MAX_PROFILE_ALLOWANCES = 90;
const key = type => type.trim().toLowerCase();

export function allowanceTotals(items) {
  return { allowanceMinor: items.reduce((n, row) => n + row.amountMinor, 0),
    taxableAllowanceMinor: items.reduce((n, row) => n + (row.taxable ? row.amountMinor : 0), 0) };
}
export function parseAllowances(input, max = MAX_TEMPLATE_ALLOWANCES) {
  if (!Array.isArray(input) || input.length > max) return { error: `Enter up to ${max} allowances` };
  const seen = new Set(), value = [];
  for (const [i, row] of input.entries()) {
    const type = typeof row?.type === 'string' ? row.type.trim() : '';
    const prefix = `Allowance ${i + 1}: `;
    if (!type || type.length > 100) return { error: prefix + 'enter a type of 1–100 characters' };
    if (seen.has(key(type))) return { error: prefix + 'allowance types must be unique (ignoring case)' };
    if (!Number.isSafeInteger(row.amountMinor) || row.amountMinor < 0 || row.amountMinor > MAX_ALLOWANCE_MINOR) return { error: prefix + 'enter a valid nonnegative amount' };
    if (typeof row.taxable !== 'boolean') return { error: prefix + 'choose whether the allowance is taxable' };
    seen.add(key(type));
    value.push({ type, amountMinor: row.amountMinor, taxable: row.taxable });
  }
  if (allowanceTotals(value).allowanceMinor > MAX_ALLOWANCE_MINOR) return { error: 'Combined allowance amount is too large' };
  return { value };
}
// Canonical order of properties, independent of PostgreSQL jsonb serialization.
export const normalizeAllowances = rows => rows.map(({type, amountMinor, taxable}) => ({type, amountMinor, taxable}));
export const legacyAllowance = (amount, taxable) => amount > 0 ? [{type:'Allowance',amountMinor:amount,taxable:Boolean(taxable)}] : [];
export const allowanceValues = (items) => {
  const {allowanceMinor,taxableAllowanceMinor} = allowanceTotals(items);
  return { allowances:items, allowanceMinor, allowanceTaxable:taxableAllowanceMinor > 0 };
};
export function mergeAllowances(...lists) {
  const items = new Map();
  for (const list of lists) for (const item of list ?? []) items.set(key(item.type), item);
  return [...items.values()];
}
// Preserve the original single-allowance grade replacement for legacy records.
// Named department defaults are overridden by the same name on the position, then grade.
export function composePositionSalary(position, grade) {
  if (!position) return null;
  const selected = grade ? {...position, basicMinor:grade.basicMinor, allowanceMinor:grade.allowanceMinor} : position;
  if (position.allowances == null && grade?.allowances == null && !position.departmentAllowances?.length) return selected;
  const positionItems = position.allowances ?? (grade ? [] : legacyAllowance(position.allowanceMinor, position.allowanceTaxable));
  const gradeItems = grade ? grade.allowances ?? legacyAllowance(grade.allowanceMinor, position.allowanceTaxable) : [];
  const items = mergeAllowances(position.departmentAllowances, positionItems, gradeItems);
  return {...selected, ...allowanceValues(items)};
}
