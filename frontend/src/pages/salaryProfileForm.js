import { formatMoney, parseMoney } from '../api/money.js';
import { allowanceFormRows,itemizedPayload } from './allowanceForm.js';
import { MAX_PROFILE_ALLOWANCES } from '../../../shared/allowances.mjs';
export function profileForm(profile) {
  return { basic: formatMoney(profile.basicMinor), allowance: formatMoney(profile.allowanceMinor), allowanceTaxable: profile.allowanceTaxable, allowancePensionable: profile.allowancePensionable, pensionApplies: profile.pensionApplies, ...(profile.allowances==null?{}:{allowances:allowanceFormRows(profile.allowances)}) };
}
export function profilePayload(form) {
  const errors = {}, value = {};
  for (const key of form.allowances===undefined?['basic','allowance']:['basic']) {
    try { value[`${key}Minor`] = parseMoney(form[key]); } catch (e) { errors[key] = e.message; }
  }
  for (const key of ['allowanceTaxable', 'allowancePensionable', 'pensionApplies']) value[key] = form[key];
  if(form.allowances!==undefined){const result=itemizedPayload(form,MAX_PROFILE_ALLOWANCES);if(result.error)errors.allowances=result.error;else Object.assign(value,result.value);}
  return Object.keys(errors).length ? { errors } : { value };
}
