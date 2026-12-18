export const PROGRESS_OPTIONS = [
  {value:'promotion',label:'Promotion'},
  {value:'demotion',label:'Demotion'},
  {value:'lateral_transfer',label:'Lateral transfer'},
];
export const progressLabel = kind => PROGRESS_OPTIONS.find(option=>option.value===kind)?.label??kind;
export const progressTone = kind => kind==='promotion'?'ok':kind==='demotion'?'warn':'info';
const fieldId = value => value==null?'':String(value);
export const progressForm = employee => ({
  kind:'',departmentId:fieldId(employee.departmentId),positionId:fieldId(employee.positionId),
  jobGradeId:fieldId(employee.jobGradeId),reason:'',applyPositionSalary:false,
});
export const assignmentChanged=(form,employee)=>['departmentId','positionId','jobGradeId'].some(k=>form[k]!==fieldId(employee[k]));
export function validateProgress(form,employee,position) {
  const errors={};
  if(!PROGRESS_OPTIONS.some(o=>o.value===form.kind))errors.kind='Choose the type of progress';
  if(!form.departmentId)errors.departmentId='Choose a department';
  if(!form.positionId||!position||String(position.id)!==form.positionId)errors.positionId='Choose an available position';
  if(position?.requiresJobGrade&&!form.jobGradeId)errors.jobGradeId='Choose a job grade for this position';
  if(!assignmentChanged(form,employee))errors.positionId='Choose a different department, position or job grade';
  if(!form.reason.trim()||form.reason.trim().length>500)errors.reason='Enter a reason (up to 500 characters)';
  return errors;
}
export function progressPayload(form,employee) {
  return {kind:form.kind,fromDepartmentId:employee.departmentId??null,fromPositionId:employee.positionId??null,fromJobGradeId:employee.jobGradeId??null,
    departmentId:Number(form.departmentId),positionId:Number(form.positionId),jobGradeId:form.jobGradeId?Number(form.jobGradeId):null,
    reason:form.reason.trim(),applyPositionSalary:Boolean(form.applyPositionSalary)};
}
export const assignmentText=assignment=>[assignment?.departmentName,assignment?.positionName??assignment?.jobTitle,assignment?.jobGradeName].filter(Boolean).join(' · ')||'Unassigned';
