import { allowed } from '../api/workspaces.js';
export const canConfigureLeaveTypes = user => allowed(user,'leave.types.manage')&&(
  (user.accessRoles??[]).some(r=>r==='hr'||r==='admin') ||
  (user.customGrants??[]).some(g=>g.scopeType==='all'&&g.permissions?.includes('leave.types.manage'))
);
export const typeForm = type => type
  ? {name:type.name,defaultDays:String(type.defaultDays),isPaid:type.isPaid,hasBalance:type.hasBalance,active:type.active}
  : {name:'',defaultDays:'0',isPaid:true,hasBalance:true,active:true};
export function validateTypeForm(form){
  const errors={};
  if(!form.name.trim()||form.name.trim().length>100)errors.name='Enter a leave name (up to 100 characters)';
  if(form.hasBalance&&(!/^\d+$/.test(form.defaultDays.trim())||Number(form.defaultDays)>366))errors.defaultDays='Enter whole days from 0 to 366';
  return errors;
}
export function typePayload(form,original){
  const data={name:form.name.trim(),defaultDays:form.hasBalance?Number(form.defaultDays):0};
  return original ? {...data,active:form.active} : {...data,isPaid:form.isPaid,hasBalance:form.hasBalance};
}
