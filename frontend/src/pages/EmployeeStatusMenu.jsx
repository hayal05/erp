import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ellipsis } from 'lucide-react';
import { EMPLOYEE_STATUS_ACTIONS } from './employeeStatus.js';

export function EmployeeStatusMenuItems({employee,onSelect}) {
  return EMPLOYEE_STATUS_ACTIONS.map(action => <button key={action.value} type="button" role="menuitem"
    disabled={employee.status==='inactive' && employee.inactiveKind===action.kind}
    onClick={() => onSelect(action)}>{action.label}</button>);
}

// Portal outside the scrollable table so the menu stays visible even on its final row.
export default function EmployeeStatusMenu({employee,onSelect}) {
  const id=useId(), trigger=useRef(null), menu=useRef(null);
  const [position,setPosition]=useState(null);
  const close=(restore=false)=>{setPosition(null);if(restore)trigger.current?.focus();};
  const open=()=>{
    const rect=trigger.current.getBoundingClientRect();
    const width=160, estimatedHeight=144;
    const above=window.innerHeight-rect.bottom<estimatedHeight+8 && rect.top>estimatedHeight+8;
    setPosition({left:Math.max(6,Math.min(rect.right-width,window.innerWidth-width-6)),
      ...(above?{bottom:window.innerHeight-rect.top+5}:{top:Math.min(rect.bottom+5,Math.max(6,window.innerHeight-estimatedHeight-6))})});
  };
  useEffect(()=>{
    if(!position)return;
    menu.current?.querySelector('button:not(:disabled)')?.focus();
    const outside=e=>{if(!menu.current?.contains(e.target)&&!trigger.current?.contains(e.target))close();};
    const onScroll=e=>{if(!menu.current?.contains(e.target))close();};
    const resize=()=>close();
    document.addEventListener('pointerdown',outside);
    document.addEventListener('scroll',onScroll,true);
    window.addEventListener('resize',resize);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('scroll',onScroll,true);window.removeEventListener('resize',resize);};
  },[position]);
  function onKeyDown(e){
    const items=[...menu.current.querySelectorAll('button:not(:disabled)')];
    const current=items.indexOf(document.activeElement);
    if(e.key==='Escape'){e.preventDefault();close(true);}
    else if(e.key==='Tab'){close(true);}
    else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      e.preventDefault();
      const index=e.key==='Home'?0:e.key==='End'?items.length-1:(current+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
      items[index]?.focus();
    }
  }
  return <>
    <button ref={trigger} type="button" className="btn sm employee-status-trigger" aria-label={`Employment actions for ${employee.fullName}`}
      aria-haspopup="menu" aria-expanded={Boolean(position)} aria-controls={position?id:undefined}
      onClick={()=>position?close(true):open()} onKeyDown={e=>{if(e.key==='ArrowDown'&&!position){e.preventDefault();open();}}}>
      <Ellipsis size={18} aria-hidden="true"/>
    </button>
    {position&&createPortal(<div ref={menu} id={id} className="employee-status-menu" role="menu" aria-label="Employment actions"
      style={position} onKeyDown={onKeyDown} onBlur={e=>{if(e.relatedTarget&&!menu.current?.contains(e.relatedTarget)&&e.relatedTarget!==trigger.current)close();}}>
      <EmployeeStatusMenuItems employee={employee} onSelect={action=>{close(true);onSelect(action);}}/>
    </div>,document.body)}
  </>;
}
