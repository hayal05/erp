import { Link, useLocation } from 'react-router-dom';
import { ActionMenu } from '../components/RowActions.jsx';
import { workspacePath } from '../api/workspaces.js';
import { EMPLOYEE_STATUS_ACTIONS } from './employeeStatus.js';

const activateAction={value:'activate',label:'Activate',past:'activated'};

export function EmployeeStatusMenuItems({employee,onSelect}) {
  return <>
    {employee.status!=='active'&&<button type="button" role="menuitem" tabIndex={-1}
      onClick={()=>onSelect(activateAction)}>Activate</button>}
    {EMPLOYEE_STATUS_ACTIONS.map(action => <button key={action.value} type="button" role="menuitem" tabIndex={-1}
      className={action.value==='terminate'?'employee-action-danger':undefined}
      disabled={employee.status==='inactive' && employee.inactiveKind===action.kind}
      onClick={() => onSelect(action)}>{action.label}</button>)}
  </>;
}

export function EmployeeActionsMenuItems({employee,canManage,canReadSalary,canManageStatus,onEdit,onSalary,onSelect,onClose}) {
  const {pathname}=useLocation();
  return <>
    <Link className="employee-action-link" role="menuitem" tabIndex={-1} to={workspacePath(`/hr/employees/${employee.id}/profile`,pathname)}
      aria-label={`Profile for ${employee.fullName}`} onClick={()=>onClose()}>View profile</Link>
    {canManage&&employee.canManage!==false&&<button type="button" role="menuitem" tabIndex={-1}
      onClick={()=>{onClose();onEdit(employee);}}>Edit employee</button>}
    {canReadSalary&&employee.canReadSalary!==false&&<button type="button" role="menuitem" tabIndex={-1}
      onClick={()=>{onClose();onSalary(employee);}}>Salary</button>}
    {canManageStatus&&employee.canManageStatus!==false&&<>
      <div role="separator" className="employee-actions-divider"/>
      <EmployeeStatusMenuItems employee={employee} onSelect={action=>{onClose();onSelect(employee,action);}}/>
    </>}
  </>;
}

export default function EmployeeActionsMenu({employee,...props}) {
  return <ActionMenu label={`Actions for ${employee.fullName}`} className="employee-actions-trigger"
    renderItems={close=><EmployeeActionsMenuItems employee={employee} {...props} onClose={close}/>}/>;
}
