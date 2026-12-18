import { Plus, Trash2 } from 'lucide-react';
import Field from '../components/Field.jsx';
import Button from '../components/Button.jsx';
import { formatMoney } from '../api/money.js';
import { allowanceTotals, MAX_TEMPLATE_ALLOWANCES } from '../../../shared/allowances.mjs';
import { allowanceFormTotal } from './allowanceForm.js';

export function AllowanceList({items,empty='No allowances configured.'}) {
  if (!items?.length) return <p className="muted">{empty}</p>;
  return <div className="stack allowance-list">
    {items.map(item=><div className="row between allowance-list-item" key={item.type}>
      <span><strong>{item.type}</strong> <small className="muted">{item.taxable?'Taxable':'Not taxable'}</small></span>
      <strong>{formatMoney(item.amountMinor)}</strong>
    </div>)}
    <div className="row between"><span>Total allowance</span><strong>{formatMoney(allowanceTotals(items).allowanceMinor)}</strong></div>
  </div>;
}

export default function AllowanceEditor({rows,onChange,disabled=false,error,title='Monthly allowances',max=MAX_TEMPLATE_ALLOWANCES}) {
  const total=allowanceFormTotal(rows);
  const update=(index,field,value)=>onChange(rows.map((row,i)=>i===index?{...row,[field]:value}:row));
  return <fieldset className="salary-profile-flags allowance-editor full">
    <legend>{title}</legend>
    <div className="stack">
      {rows.map((row,i)=><div className="allowance-edit-row" key={i}>
        <Field label="Allowance type" value={row.type} placeholder="e.g. Transport" maxLength={100} disabled={disabled}
          onChange={e=>update(i,'type',e.target.value)} required/>
        <Field label="Monthly amount" inputMode="decimal" value={row.amount} disabled={disabled}
          onChange={e=>update(i,'amount',e.target.value)} required/>
        <label className="allowance-tax-check"><input type="checkbox" checked={row.taxable} disabled={disabled}
          onChange={e=>update(i,'taxable',e.target.checked)}/> Taxable</label>
        <Button size="sm" variant="danger" disabled={disabled} aria-label={`Remove allowance ${i+1}`}
          onClick={()=>onChange(rows.filter((_,j)=>j!==i))}><Trash2 size={15} aria-hidden="true"/> Remove</Button>
      </div>)}
      {error&&<p className="form-error" role="alert">{error}</p>}
      <div className="row between allowance-editor-footer">
        <Button size="sm" disabled={disabled||rows.length>=max} onClick={()=>onChange([...rows,{type:'',amount:'0',taxable:true}])}><Plus size={15} aria-hidden="true"/> Add allowance</Button>
        {total!==null&&<small>Total: <strong>{formatMoney(total)}</strong></small>}
      </div>
    </div>
  </fieldset>;
}
