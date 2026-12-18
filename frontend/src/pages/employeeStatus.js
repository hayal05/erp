export const EMPLOYEE_STATUS_ACTIONS = Object.freeze([
  { value:'suspend', label:'Suspend', kind:'suspended', past:'suspended' },
  { value:'terminate', label:'Terminate', kind:'terminated', past:'terminated' },
  { value:'resign', label:'Resign', kind:'resigned', past:'marked as resigned' },
]);
export const employeeStatusLabel = employee => {
  if (employee.status === 'active') return 'Active';
  return {suspended:'Suspended',terminated:'Terminated',resigned:'Resigned'}[employee.inactiveKind] ?? 'Inactive';
};
export const employeeStatusTone = employee => employee.status === 'active' ? 'ok'
  : employee.inactiveKind === 'suspended' ? 'warn' : employee.inactiveKind === 'terminated' ? 'danger' : 'neutral';
export const EMPLOYEE_STATUS_FILTERS = [
  { value:'active', label:'Active' }, { value:'inactive', label:'Inactive (all)' },
  { value:'suspended', label:'Suspended' }, { value:'terminated', label:'Terminated' }, { value:'resigned', label:'Resigned' },
];
export const employeeStatusQuery = value => EMPLOYEE_STATUS_ACTIONS.some(option => option.kind === value)
  ? { status:'inactive', inactiveKind:value } : {status:value};
