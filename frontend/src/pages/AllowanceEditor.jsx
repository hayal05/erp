import { useEffect, useId, useRef, useState } from 'react';
import { Plus, Minus } from 'lucide-react';
import Field from '../components/Field.jsx';
import Button from '../components/Button.jsx';
import { formatMoney } from '../api/money.js';
import { allowanceTotals, MAX_TEMPLATE_ALLOWANCES } from '../../../shared/allowances.mjs';
import { allowanceFormTotal } from './allowanceForm.js';

export function AllowanceList({items,empty='No allowances configured.'}) {
  if (!items?.length) return <p className="muted">{empty}</p>;
  return <div className="table-wrap allowance-table-wrap">
    <table className="table allowance-table allowance-read-table" aria-label="Allowance breakdown">
      <thead><tr><th scope="col">Allowance type</th><th scope="col" className="num">Monthly amount</th><th scope="col" className="allowance-toggle-cell">Taxable</th></tr></thead>
      <tbody>
        {items.map(item=><tr key={item.type}>
          <td>{item.type}</td>
          <td className="num">{formatMoney(item.amountMinor)}</td>
          <td className="allowance-toggle-cell">{item.taxable?'Yes':'No'}</td>
        </tr>)}
      </tbody>
      <tfoot><tr><th scope="row">Total allowance</th><td className="num"><strong>{formatMoney(allowanceTotals(items).allowanceMinor)}</strong></td><td/></tr></tfoot>
    </table>
  </div>;
}

export default function AllowanceEditor({rows,onChange,disabled=false,error,title='Monthly allowances',max=MAX_TEMPLATE_ALLOWANCES}) {
  const group=useId(), table=useRef(null), addButton=useRef(null), focusNext=useRef(null);
  const [selectedIndex,setSelectedIndex]=useState(null);
  const selected=selectedIndex!==null&&selectedIndex<rows.length?selectedIndex:null;
  const total=allowanceFormTotal(rows);
  const update=(index,field,value)=>onChange(rows.map((row,i)=>i===index?{...row,[field]:value}:row));
  function add() {
    if(disabled||rows.length>=max)return;
    setSelectedIndex(rows.length);
    focusNext.current=rows.length;
    onChange([...rows,{type:'',amount:'0',taxable:true}]);
  }
  function remove() {
    if(disabled||selected===null)return;
    setSelectedIndex(null);
    focusNext.current='add';
    onChange(rows.filter((_,i)=>i!==selected));
  }
  // Focus the newly added editable row, or return to the header after removal.
  useEffect(()=>{
    if(focusNext.current===null)return;
    if(focusNext.current==='add')addButton.current?.focus();
    else table.current?.querySelector(`[data-allowance-row="${focusNext.current}"] input[data-allowance-type]`)?.focus();
    focusNext.current=null;
  },[rows.length]);

  return <div className="allowance-editor full" role="group" aria-label={title}>
    <div className="table-wrap allowance-table-wrap">
      <table ref={table} className="table allowance-table allowance-edit-table" aria-label={title}>
        <colgroup><col className="allowance-select-col"/><col/><col className="allowance-amount-col"/><col className="allowance-tax-col"/></colgroup>
        <thead>
          <tr><th colSpan={4} className="allowance-header">
            <div className="allowance-header-inner">
              <strong>{title}</strong>
              <div className="allowance-header-actions" role="group" aria-label="Allowance row actions">
                <button ref={addButton} type="button" className="btn sm allowance-table-action" aria-label="Add allowance" title="Add allowance" disabled={disabled||rows.length>=max} onClick={add}><Plus size={18} aria-hidden="true"/></button>
                <Button size="sm" variant="danger" className="allowance-table-action" aria-label="Remove selected allowance" title="Remove selected allowance" disabled={disabled||selected===null} onClick={remove}><Minus size={18} aria-hidden="true"/></Button>
              </div>
            </div>
          </th></tr>
          <tr>
            <th scope="col" className="allowance-toggle-cell"><span className="sr-only">Select row to remove</span><span aria-hidden="true">Select</span></th>
            <th scope="col">Allowance type</th>
            <th scope="col" className="num">Monthly amount</th>
            <th scope="col" className="allowance-toggle-cell">Taxable</th>
          </tr>
        </thead>
        <tbody>
          {!rows.length&&<tr><td colSpan={4} className="state">No allowances. Use + to add one.</td></tr>}
          {rows.map((row,i)=><tr key={i} data-allowance-row={i} className={selected===i?'allowance-row-selected':undefined}>
            <td className="allowance-toggle-cell">
              <label className="allowance-table-toggle">
                <input type="radio" name={group} aria-label={`Select allowance row ${i+1}`} checked={selected===i} disabled={disabled} onChange={()=>setSelectedIndex(i)}/>
              </label>
            </td>
            <td><Field hideLabel label="Allowance type" data-allowance-type="" value={row.type} placeholder="e.g. Transport" maxLength={100} disabled={disabled}
              onChange={e=>update(i,'type',e.target.value)} required/></td>
            <td><Field hideLabel label="Monthly amount" inputMode="decimal" value={row.amount} disabled={disabled}
              onChange={e=>update(i,'amount',e.target.value)} required/></td>
            <td className="allowance-toggle-cell">
              <label className="allowance-table-toggle"><input type="checkbox" aria-label={`Taxable allowance row ${i+1}`} checked={row.taxable} disabled={disabled}
                onChange={e=>update(i,'taxable',e.target.checked)}/></label>
            </td>
          </tr>)}
        </tbody>
        <tfoot><tr><th colSpan={2} scope="row">Total allowance</th><td className="num"><strong>{total===null?'—':formatMoney(total)}</strong></td><td/></tr></tfoot>
      </table>
    </div>
    {error&&<p className="form-error" role="alert">{error}</p>}
  </div>;
}
