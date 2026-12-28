// Pure helpers for the Positions and salary table of a department (task 6.9). A position is a name plus the same salary
// package as an employee's salary profile, so the money rules come from salaryProfileForm.js (one copy of the rules).
import { formatMoney, tryMoney } from '../api/money.js';
import { profileForm, profilePayload } from './salaryProfileForm.js';
import { allowancePayload, allowanceFormTotal } from './allowanceForm.js';
import { allowanceTotals, MAX_TEMPLATE_ALLOWANCES } from '../../../shared/allowances.mjs';
import { plural } from './departmentView.js';

export const POSITION_NAME_MAX = 100; // same limit as the job title: the server copies the position name into it

export const EMPTY_POSITION = { name: '', basic: '', allowance: '0', allowanceTaxable: true, allowancePensionable: true, pensionApplies: true };
export const positionForm = (p) => ({ name: p.name, ...profileForm(p) });

export function validatePosition(f) {
  const errors = {};
  const name = String(f.name ?? '').trim();
  if (!name) errors.name = 'Give the position a name';
  else if (name.length > POSITION_NAME_MAX) errors.name = `At most ${POSITION_NAME_MAX} characters`;
  if (!String(f.basic ?? '').trim()) errors.basic = 'Enter the basic salary (0 is allowed)';
  const salary = profilePayload({ ...f, basic: String(f.basic ?? '').trim() ? f.basic : '0' });
  if (salary.errors) for (const [k, msg] of Object.entries(salary.errors)) errors[k] ??= msg;
  if(f.allowances!==undefined){const parsed=allowancePayload(f.allowances,MAX_TEMPLATE_ALLOWANCES);if(parsed.error)errors.allowances=parsed.error;}
  if(f.benefits!==undefined){const parsed=allowancePayload(f.benefits,MAX_TEMPLATE_ALLOWANCES,"benefit");if(parsed.error)errors.benefits=parsed.error;}
  return errors;
}

// Full body, like the server's PATCH (it replaces every editable field). Call only after validatePosition returned {}.
export function buildPosition(f) {
  const { value, errors } = profilePayload(f);
  if (errors) throw new Error('buildPosition needs a valid form');
  return { name: String(f.name).trim(), ...value, ...(f.allowances===undefined?{}:{allowanceTaxable:Boolean(f.allowanceTaxable)}) };
}

export function positionChanged(f, p) {
  const b = buildPosition(f);
  return b.name !== p.name || b.basicMinor !== p.basicMinor || b.allowanceMinor !== p.allowanceMinor
    || b.allowanceTaxable !== p.allowanceTaxable || b.allowancePensionable !== p.allowancePensionable || b.pensionApplies !== p.pensionApplies || JSON.stringify(b.allowances??null)!==JSON.stringify(p.allowances??null) || JSON.stringify(b.benefits??null)!==JSON.stringify(p.benefits??null);
}

// Server field names -> form field names, so 'basicMinor' shows under the Basic salary input.
export function positionServerFields(fields = {}) {
  const { basicMinor, allowanceMinor, ...rest } = fields;
  return { ...rest, ...(basicMinor ? { basic: basicMinor } : {}), ...(allowanceMinor ? { allowance: allowanceMinor } : {}) };
}

// "Taxable, pensionable" / "Not taxable, not pensionable" / "None" when there is no allowance.
export function allowanceTaxability(p) {
  if (!p.allowanceMinor) return '';
  const tax = p.allowances ? (allowanceTotals(p.allowances).taxableAllowanceMinor===p.allowanceMinor?'Taxable':allowanceTotals(p.allowances).taxableAllowanceMinor===0?'Not taxable':'Mixed taxability') : p.allowanceTaxable?'Taxable':'Not taxable';
  return tax;
}
export function allowanceNote(p) {
  const tax=allowanceTaxability(p);
  return tax ? `${tax}, ${p.allowancePensionable ? 'pensionable' : 'not pensionable'}` : '';
}

export const positionRow = (p) => ({
  id: p.id, name: p.name, salaryBasis: p.requiresJobGrade ? 'Job grade' : 'Position', basic: p.requiresJobGrade ? '—' : formatMoney(p.basicMinor), allowance: p.requiresJobGrade&&!p.allowances?.length ? '—' : formatMoney(p.allowanceMinor), allowanceNote: allowanceNote(p), allowanceTaxability: allowanceTaxability(p)||'—', allowancePensionable: p.allowanceMinor ? (p.allowancePensionable?'Yes':'No') : '—', ...(p.allowances==null?{}:{allowances:p.allowances}),
  ...(p.benefits==null?{}:{benefit:p.requiresJobGrade&&!p.benefits.length ? '—' : formatMoney(allowanceTotals(p.benefits).allowanceMinor)}),
  pension: p.pensionApplies ? 'Yes' : 'No', employees: p.employeeCount ?? 0,
});

// The sum a new employee starts with, as shown in the dialog ('' while the amounts are not valid numbers yet).
export function monthlyTotal(f) {
  const basic = tryMoney(f.basic), allowance = f.allowances===undefined?tryMoney(f.allowance):allowanceFormTotal(f.allowances);
  const benefit=allowanceFormTotal(f.benefits??[], 'benefit');
  return basic === null || allowance === null || benefit === null ? '' : formatMoney(basic + allowance + benefit);
}

export function deletePositionView(p) {
  const n = p.employeeCount ?? 0;
  if (n > 0) return { blocked: true, message: `${p.name} is held by ${plural(n, 'employee')}, including inactive ones. Move them to another position first.` };
  return { blocked: false, message: `Delete the position ${p.name}? Employees keep the salary they were given. This cannot be undone.` };
}

// What the dialog says about the people already on the position. Editing never changes their pay; renaming changes their job title.
export function editNotice(p) {
  const n = p?.employeeCount ?? 0;
  const base = 'Changing this salary does not change employees who already have this position. It applies to employees assigned to it from now on.';
  return n > 0 ? `${base} Renaming it updates the job title of ${plural(n, 'employee')}.` : base;
}

// A salary package (a position or an employee's salary profile: same five fields) as display text, for the employee form's
// preview and current-versus-new comparison (task 6.10).
export function salarySummary(src) {
  return {
    basic: formatMoney(src.basicMinor), allowance: formatMoney(src.allowanceMinor), allowanceNote: allowanceNote(src),
    pension: src.pensionApplies ? 'Yes' : 'No', total: formatMoney(src.basicMinor + src.allowanceMinor + allowanceTotals(src.benefits??[]).allowanceMinor), ...(src.allowances==null?{}:{allowances:src.allowances}), ...(src.benefits==null?{}:{benefits:src.benefits,benefit:formatMoney(allowanceTotals(src.benefits).allowanceMinor)}),
  };
}
export const SALARY_KEYS = ['basicMinor', 'allowanceMinor', 'allowanceTaxable', 'allowancePensionable', 'pensionApplies'];
export const sameSalary = (a, b) => SALARY_KEYS.every((k) => a[k] === b[k]) && JSON.stringify(a.allowances??null)===JSON.stringify(b.allowances??null) && JSON.stringify(a.benefits??null)===JSON.stringify(b.benefits??null);
