import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { Ellipsis } from 'lucide-react';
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

const enabledItems=menu=>[...menu.querySelectorAll('[role="menuitem"]:not(:disabled)')];

// Mount and measure the menu outside the scrollable table. Its actual height varies by permissions and status.
function ActionsPopup({id,trigger,initialFocus,close,...props}) {
  const menu=useRef(null);
  useLayoutEffect(()=>{
    const element=menu.current,rect=trigger.current.getBoundingClientRect();
    const width=element.offsetWidth,height=element.offsetHeight;
    const below=window.innerHeight-rect.bottom,above=rect.top;
    const top=below<height+11&&above>below?rect.top-height-5:rect.bottom+5;
    element.style.left=`${Math.max(6,Math.min(rect.right-width,window.innerWidth-width-6))}px`;
    element.style.top=`${Math.max(6,Math.min(top,window.innerHeight-height-6))}px`;
    const items=enabledItems(element);
    items[initialFocus==='last'?items.length-1:0]?.focus({preventScroll:true});
  },[initialFocus,trigger]);
  useEffect(()=>{
    const outside=e=>{if(!menu.current?.contains(e.target)&&!trigger.current?.contains(e.target))close();};
    const onScroll=e=>{if(!menu.current?.contains(e.target))close();};
    const resize=()=>close();
    document.addEventListener('pointerdown',outside);
    document.addEventListener('scroll',onScroll,true);
    window.addEventListener('resize',resize);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('scroll',onScroll,true);window.removeEventListener('resize',resize);};
  },[close,trigger]);
  function onKeyDown(e){
    const items=enabledItems(menu.current);
    const current=items.indexOf(document.activeElement);
    if(e.key==='Escape'){e.preventDefault();close(true);}
    else if(e.key==='Tab'){close(true);}
    else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      e.preventDefault();
      const index=e.key==='Home'?0:e.key==='End'?items.length-1:(current+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
      items[index]?.focus();
    }else if(e.key===' '&&document.activeElement?.tagName==='A'){
      e.preventDefault();document.activeElement.click();
    }
  }
  return createPortal(<div ref={menu} id={id} className="employee-actions-menu" role="menu" aria-label="Employee actions"
    onKeyDown={onKeyDown} onBlur={e=>{if(e.relatedTarget&&!menu.current?.contains(e.relatedTarget)&&e.relatedTarget!==trigger.current)close();}}>
    <EmployeeActionsMenuItems {...props} onClose={()=>close(true)}/>
  </div>,document.body);
}

export default function EmployeeActionsMenu({employee,...props}) {
  const id=useId(),trigger=useRef(null);
  const [initialFocus,setInitialFocus]=useState(null);
  const close=useCallback((restore=false)=>{setInitialFocus(null);if(restore)trigger.current?.focus({preventScroll:true});},[]);
  const open=Boolean(initialFocus);
  return <>
    <button ref={trigger} type="button" className="icon-btn employee-actions-trigger" aria-label={`Actions for ${employee.fullName}`}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open?id:undefined}
      onClick={()=>open?close(true):setInitialFocus('first')} onKeyDown={e=>{
        if(!open&&['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();setInitialFocus(e.key==='ArrowUp'?'last':'first');}
      }}>
      <Ellipsis size={18} aria-hidden="true"/>
    </button>
    {open&&<ActionsPopup id={id} trigger={trigger} initialFocus={initialFocus} close={close} employee={employee} {...props}/>}
  </>;
}
