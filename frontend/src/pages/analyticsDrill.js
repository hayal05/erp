import {MONTH_PATTERN} from '../../../shared/analyticsPeriods.mjs';

// A drill may only narrow an already submitted filter set. The caller also
// checks that the chosen group is in the current activity-scoped lookups.
export function analyticsDrillPatch(kind,value,filters,lookups){
  const text=String(value??'');
  if(kind==='month'){
    if(!filters.fromMonth||!filters.toMonth||!MONTH_PATTERN.test(text)||text<filters.fromMonth||text>filters.toMonth||
       (filters.fromMonth===text&&filters.toMonth===text))return null;
    return {fromMonth:text,toMonth:text};
  }
  const key={department:'departmentId',loanType:'loanTypeId',cycle:'cycleId',status:'status',destination:'destination',travelType:'travelType',settlementStatus:'settlementStatus'}[kind];
  if(!key||!Object.hasOwn(filters,key)||filters[key]!==''&&filters[key]!=null)return null;
  if(kind==='status')return ['active','paused','repaid'].includes(text)?{[key]:text}:null;
  if(kind==='travelType')return ['domestic','international'].includes(text)?{[key]:text}:null;
  if(kind==='settlementStatus')return ['unreconciled','pending','settled'].includes(text)?{[key]:text}:null;
  if(kind==='destination')return text&&lookups.destinations?.some(row=>String(row.id)===text)?{[key]:text}:null;
  const collection={department:'departments',loanType:'loanTypes',cycle:'cycles'}[kind];
  if(!/^[1-9]\d*$/.test(text)||!lookups[collection]?.some(row=>String(row.id)===text))return null;
  return {[key]:text};
}
export function restorePreset(defaults,preset){
  // Restore only recognized filter keys. Missing optional settings remain
  // unselected, not inferred from another report's previous filters.
  return {...defaults,...Object.fromEntries(Object.entries(preset??{}).filter(([key])=>Object.hasOwn(defaults,key)).map(([key,value])=>[key,value==null?'':key==='year'?Number(value):String(value)]))};
}
export function lookupOptions(rows,value){
  const options=(rows??[]).map(row=>({value:row.id,label:row.name}));
  if(value!=null&&value!==''&&!options.some(row=>String(row.value)===String(value)))options.push({value,label:'Unavailable saved selection (ID '+value+')',disabled:true});
  return options;
}
