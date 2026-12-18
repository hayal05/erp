export const MAX_SELECTED_EMPLOYEES=500;
export const TRAINING_TYPE_OPTIONS=[['short_term','Short term'],['medium_term','Medium term'],['long_term','Long term']].map(([value,label])=>({value,label}));
export const trainingTypeLabel=value=>TRAINING_TYPE_OPTIONS.find(o=>o.value===value)?.label??'Not set';
export const CALL_OPTIONS=[['draft','Draft'],['open','Open'],['closed','Closed']].map(([value,label])=>({value,label}));
export const RECORD_OPTIONS=[['nominated','Nominated'],['in_progress','In progress'],['completed','Completed'],['not_completed','Not completed'],['cancelled','Cancelled']].map(([value,label])=>({value,label}));
export const trainingStatus=s=>[...CALL_OPTIONS,...RECORD_OPTIONS].find(o=>o.value===s)?.label??s;
export const statusTone=s=>['open','completed'].includes(s)?'ok':['nominated','in_progress'].includes(s)?'warn':s==='not_completed'?'danger':'neutral';
export const durationText=n=>Number.isInteger(n)&&n>0?`${n} day${n===1?'':'s'}`:'—';
export function calendarDays(start,end){if(!start||!end||end<start)return null;const n=Math.round((Date.parse(end)-Date.parse(start))/86400000)+1;return Number.isFinite(n)?n:null;}
export function callForm(type,today){return type?{title:type.title,provider:type.provider,description:type.description,startOn:type.startOn,endOn:type.endOn,nominationDeadline:type.nominationDeadline,status:type.status,trainingType:type.trainingType??'',selectedEmployees:type.selectedEmployees??[]}:{title:'',provider:'',description:'',startOn:today,endOn:today,nominationDeadline:today,status:'draft',trainingType:'',selectedEmployees:[]};}
export function recordForm(record,call,today){return record?{title:record.title,provider:record.provider,startOn:record.startOn,endOn:record.endOn,status:record.status,remarks:record.remarks}:call?{title:call.title,provider:call.provider,startOn:call.startOn,endOn:call.endOn,status:'nominated',remarks:''}:{title:'',provider:'',startOn:today,endOn:today,status:'completed',remarks:''};}
export function validateTraining(f,today,{call=false}={}){
 const e={};
 for(const [key,label] of [['title','Training title'],['provider','Provider']])if(!f[key].trim()||f[key].trim().length>160)e[key]=`Enter ${label.toLowerCase()} (up to 160 characters)`;
 if(!f.startOn)e.startOn='Choose a start date';
 if(!f.endOn||f.endOn<f.startOn)e.endOn='Choose an end date on or after the start date';
 if(call){
   if(!TRAINING_TYPE_OPTIONS.some(o=>o.value===f.trainingType))e.trainingType='Choose the training type';
   if(f.status==='open'&&!f.selectedEmployees?.length)e.employeeIds='Select at least one employee before publishing';
   if(f.selectedEmployees?.length>MAX_SELECTED_EMPLOYEES)e.employeeIds=`Select up to ${MAX_SELECTED_EMPLOYEES} employees`;
   if(!f.nominationDeadline||f.nominationDeadline>f.startOn)e.nominationDeadline='Choose a deadline on or before training starts';
   else if(f.status==='open'&&f.nominationDeadline<today)e.nominationDeadline='Choose today or later';
 }else{
   if(f.status==='completed'&&f.endOn>today)e.status='Training cannot be completed before the end date';
   if(f.status==='in_progress'&&f.startOn>today)e.status='Training has not started yet';
 }
 return e;
}
export function callPayload(f,original){const {selectedEmployees,...data}=f;return {...data,employeeIds:selectedEmployees.map(e=>e.id).sort((a,b)=>a-b),title:f.title.trim(),provider:f.provider.trim(),description:f.description.trim(),...(original?{version:original.version}:{})};}
export function toggleSelectedEmployees(selected,employee){return selected.some(e=>e.id===employee.id)?selected.filter(e=>e.id!==employee.id):[...selected,employee];}
export function recordPayload(f,employee,call,original){
 const common={status:f.status,remarks:f.remarks.trim()};
 const details={title:f.title.trim(),provider:f.provider.trim(),startOn:f.startOn,endOn:f.endOn};
 return original?{...(!original.callId?details:{}),...common,version:original.version}:call?{employeeId:employee.id,callId:call.id,...common}:{employeeId:employee.id,...details,...common};
}
