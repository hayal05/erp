import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import Field from './Field.jsx';
import {Pager} from './Table.jsx';
import {EmptyState} from './FeedbackState.jsx';
import {ResourceState,useResource} from '../pages/payrollResource.jsx';
import {employeeSearchPosition} from './employeeSearchPosition.js';

const searchLabel='Search by Employee ID or name';
const inputOf=anchor=>anchor.current?.querySelector('input');
const rowButtons=popup=>[...(popup.current?.querySelectorAll('.employee-match-row:not(:disabled)')??[])];

// The result endpoint is specific to the originating feature: do not widen the
// directory query or discard the server's permission-scoped selection payload.
export function EmployeeSearchResults({path,search,page,pageSize,onPage,onChoose,disabled,query,emptyMessage='No active employees match this search.'}){
 const result=useResource(search.trim()?path:null,{...query,search:search.trim(),page,pageSize});
 if(result.loading)return <p className="employee-search-status muted" role="status">Searching employees…</p>;
 if(result.error)return <div className="employee-search-status"><ResourceState {...result} onRetry={result.reload}/></div>;
 const items=result.data?.items??[],total=result.data?.total??0;
 return <>
  {items.length?<ul className="employee-search-list" aria-label="Matching employees">
   {items.map(employee=>{
    const details=[employee.departmentName||employee.department,employee.positionName||employee.position||employee.jobTitle].filter(Boolean).join(' · ');
    return <li key={employee.id}><button type="button" className="employee-match-row" disabled={disabled} onClick={()=>onChoose(employee)}>
     <span className="employee-match-code">{employee.employeeCode}</span>
     <span className="employee-match-person"><span className="employee-name">{employee.employeeName||employee.fullName}</span>{details&&<small className="muted">{details}</small>}</span>
    </button></li>;
   })}
  </ul>:<div className="employee-search-status"><EmptyState>{emptyMessage}</EmptyState></div>}
  {(total>pageSize||page>1)&&<div className="employee-search-pagination"><Pager page={page} pageSize={pageSize} total={total} onPage={onPage} disabled={disabled} itemLabel="employees"/></div>}
 </>;
}

// Portal into the owning modal, rather than the scrolling modal body. Fixed
// positioning avoids clipping and lets the existing modal focus trap see rows.
function ResultsPopup({id,anchor,popup,close,children}){
 const dialog=anchor.current?.closest('[role="dialog"]');
 useLayoutEffect(()=>{
  const position=()=>{
   const input=inputOf(anchor),element=popup.current;
   if(!input||!element||input.disabled){close();return;}
   const rect=input.getBoundingClientRect(),body=input.closest('.modal-body')?.getBoundingClientRect();
   const vv=window.visualViewport;
   const viewport={left:vv?.offsetLeft??0,top:vv?.offsetTop??0,width:vv?.width??window.innerWidth,height:vv?.height??window.innerHeight};
   if(!rect.width||rect.bottom<=viewport.top||rect.top>=viewport.top+viewport.height||(body&&(rect.bottom<=body.top||rect.top>=body.bottom))){close();return;}
   const pos=employeeSearchPosition(rect,viewport);
   Object.assign(element.style,{left:`${pos.left}px`,top:`${pos.top}px`,width:`${pos.width}px`,maxHeight:`${pos.maxHeight}px`,transform:pos.above?'translateY(-100%)':'none',visibility:'visible'});
  };
  position();
  const scroll=event=>{if(!popup.current?.contains(event.target))position();};
  document.addEventListener('scroll',scroll,true);
  window.addEventListener('resize',position);
  window.visualViewport?.addEventListener('resize',position);
  window.visualViewport?.addEventListener('scroll',position);
  return ()=>{
   document.removeEventListener('scroll',scroll,true);
   window.removeEventListener('resize',position);
   window.visualViewport?.removeEventListener('resize',position);
   window.visualViewport?.removeEventListener('scroll',position);
  };
 },[anchor,popup,close]);
 useEffect(()=>{
  const outside=event=>{if(!anchor.current?.contains(event.target)&&!popup.current?.contains(event.target))close();};
  document.addEventListener('pointerdown',outside);
  document.addEventListener('focusin',outside);
  return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);};
 },[anchor,popup,close]);
 function handleKey(event){
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return;}
  if(!event.target.matches('.employee-match-row')||!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  const rows=rowButtons(popup),index=rows.indexOf(event.target);
  const next=event.key==='Home'?0:event.key==='End'?rows.length-1:event.key==='ArrowDown'?Math.min(index+1,rows.length-1):Math.max(index-1,0);
  event.preventDefault();event.stopPropagation();rows[next]?.focus();
 }
 return createPortal(<div ref={popup} id={id} className="employee-search-overlay" role="dialog" aria-label="Matching employees" style={{visibility:'hidden'}} onKeyDown={handleKey}>{children}</div>,dialog||document.body);
}

export default function EmployeeSearchOverlay({path,onChoose,disabled=false,error,label=searchLabel,pageSize=20,maxLength=120,query,emptyMessage}){
 const id=useId(),anchor=useRef(null),popup=useRef(null);
 const [search,setSearch]=useState(''),[page,setPage]=useState(1),[open,setOpen]=useState(false);
 const term=search.trim(),visible=open&&!!term&&!disabled;
 const close=useCallback((restore=false)=>{
  if(restore)inputOf(anchor)?.focus({preventScroll:true});
  setOpen(false);
 },[]);
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 function inputKey(event){
  if(event.key==='Escape'&&visible){event.preventDefault();event.stopPropagation();close();return;}
  if(event.key==='Enter'){
   event.preventDefault(); // Searching is not form submission.
   if(visible)rowButtons(popup)[0]?.focus();else if(term)setOpen(true);
  }else if(['ArrowDown','ArrowUp'].includes(event.key)&&term){
   event.preventDefault();event.stopPropagation();
   if(!visible)setOpen(true);
   else {const rows=rowButtons(popup);rows[event.key==='ArrowUp'?rows.length-1:0]?.focus();}
  }
 }
 function choose(employee){if(!disabled){close();onChoose(employee);}}
 return <div className="employee-search-anchor" ref={anchor}>
  <Field type="search" label={label} placeholder={label} value={search} maxLength={maxLength} disabled={disabled} error={error}
   role="combobox" aria-haspopup="dialog" aria-expanded={visible} aria-controls={visible?id:undefined} autoComplete="off"
   onFocus={()=>{if(term)setOpen(true);}} onClick={()=>{if(term)setOpen(true);}} onKeyDown={inputKey}
   onChange={event=>{setSearch(event.target.value);setPage(1);setOpen(!!event.target.value.trim());}}/>
  {visible&&<ResultsPopup id={id} anchor={anchor} popup={popup} close={close}>
   <EmployeeSearchResults key={JSON.stringify([term,page])} path={path} search={term} page={page} pageSize={pageSize} query={query} disabled={disabled} onChoose={choose}
    onPage={next=>{setPage(next);inputOf(anchor)?.focus({preventScroll:true});}} emptyMessage={emptyMessage}/>
  </ResultsPopup>}
 </div>;
}
