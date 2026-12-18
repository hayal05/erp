import { formatMoney, parseMoney } from '../api/money.js';
import { allowanceTotals, allowanceValues, parseAllowances, MAX_TEMPLATE_ALLOWANCES, MAX_PROFILE_ALLOWANCES } from '../../../shared/allowances.mjs';
export const allowanceFormRows = rows => rows.map(({type, amountMinor, taxable}) => ({type, amount:formatMoney(amountMinor), taxable}));
export function allowancePayload(rows, max=MAX_TEMPLATE_ALLOWANCES, kind='allowance') {
  const items=[];
  for(const [i,row] of rows.entries()){
    try{ items.push({type:row.type,amountMinor:parseMoney(row.amount),taxable:row.taxable}); }
    catch(e){ return {error:`${kind[0].toUpperCase()+kind.slice(1)} ${i+1}: ${e.message}`}; }
  }
  return parseAllowances(items,max,kind);
}
// Show a legacy amount as an editable, named row without changing the stored shape
// until the user actually edits the allowance list.
export function editableAllowanceRows(form) {
  if (form.allowances !== undefined) return form.allowances;
  let nonzero=false;
  try{ nonzero=parseMoney(form.allowance)>0; }catch{ nonzero=!!form.allowance; }
  return nonzero ? [{type:'Allowance',amount:form.allowance,taxable:Boolean(form.allowanceTaxable)}] : [];
}
export const allowanceFormTotal = (rows,kind="allowance") => {
  const parsed=allowancePayload(rows,MAX_PROFILE_ALLOWANCES,kind);
  return parsed.error ? null : allowanceTotals(parsed.value).allowanceMinor;
};
export const itemizedPayload = (form,max) => {
  const parsed=allowancePayload(form.allowances,max);
  return parsed.error ? parsed : {value:allowanceValues(parsed.value)};
};
