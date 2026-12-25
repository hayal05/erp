export const requestPriorities=[
  {value:'low',label:'Low'},{value:'normal',label:'Normal'},{value:'high',label:'High'},{value:'urgent',label:'Urgent'}
];
export const requestStatuses=[
  {value:'pending',label:'Pending'},{value:'accepted',label:'Accepted'},{value:'in_progress',label:'In progress'},
  {value:'completed',label:'Completed'},{value:'rejected',label:'Rejected'},{value:'cancelled',label:'Cancelled'}
];
export const priorityLabel=value=>requestPriorities.find(o=>o.value===value)?.label??'—';
export const requestStatusLabel=value=>requestStatuses.find(o=>o.value===value)?.label??'—';
export const requestStatusTone=value=>({pending:'warn',accepted:'info',in_progress:'info',completed:'ok',rejected:'danger',cancelled:'neutral'}[value]??'neutral');
export const requestPriorityTone=value=>({urgent:'danger',high:'warn',normal:'neutral',low:'neutral'}[value]??'neutral');
export const newRequestForm=()=>({subject:'',description:'',priority:'normal',requiredBy:''});
const validId=value=>Number.isSafeInteger(value)&&value>0;
const validDate=value=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+'T00:00:00Z');
  return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value;
};
export function parseRequestForm(form,department,type,today){
  const fields={},subject=form.subject.trim(),description=form.description.trim();
  if(!validId(department?.id))fields.departmentId='Choose a receiving department';
  if(type&&(!validId(type.id)||!validId(type.version)||type.departmentId!==department?.id||!type.active))
    fields.requestTypeId='Choose a current request type for this department';
  if(!subject||subject.length>200)fields.subject='Enter a subject (1–200 characters)';
  if(!description||description.length>5000)fields.description='Enter request details (1–5,000 characters)';
  if(!requestPriorities.some(o=>o.value===form.priority))fields.priority='Choose a priority';
  if(form.requiredBy&&(!validDate(form.requiredBy)||(today&&form.requiredBy<today)))fields.requiredBy='Enter a valid date on or after today';
  return {fields,body:Object.keys(fields).length?null:{departmentId:department.id,requestTypeId:type?.id??null,requestTypeVersion:type?.version??null,
    subject,description,priority:form.priority,requiredBy:form.requiredBy||null}};
}
export const requestTypeForm=type=>({name:type?.name??'',description:type?.description??'',active:type?.active??true});
export function parseRequestTypeForm(form,department,type){
  const fields={},name=form.name.trim(),description=form.description.trim();
  if(!validId(department?.id))fields.departmentId='Choose a receiving department';
  if(!name||name.length>120)fields.name='Enter a name (1–120 characters)';
  else if(name.toLowerCase()==='general request')fields.name='General request is already available in every department';
  if(description.length>1000)fields.description='Enter at most 1,000 characters';
  if(type&&(!validId(type.version)||type.departmentId!==department?.id))fields.name='Reload this request type before editing';
  return {fields,body:Object.keys(fields).length?null:{name,description,...(type?{version:type.version,active:form.active}:{departmentId:department.id})}};
}
