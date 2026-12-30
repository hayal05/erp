import { PageHeading, PageToolbar } from '../components/PageLayout.jsx';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import Button from '../components/Button.jsx';
import Field from '../components/Field.jsx';
import Modal from '../components/Modal.jsx';
import Table, { Badge, Pager } from '../components/Table.jsx';
import { useToast } from '../components/Toast.jsx';
import { usePermission } from '../api/auth.jsx';
import { post } from '../api/client.js';
import { useResource, ResourceState } from './payrollResource.jsx';
import { JobGradePicker } from './PositionGrades.jsx';
import PositionSalaryPreview from './PositionSalaryPreview.jsx';
import { salaryPlan } from './employeeForm.js';
import { PROGRESS_OPTIONS, progressLabel, progressTone, progressForm, validateProgress, progressPayload, assignmentText } from './employeeProgressForm.js';

const PAGE_SIZE=20;
const options=items=>items.map(r=>({value:r.id,label:r.name}));

export default function EmployeesProgress(){
  const canManage=usePermission('employees.progress.manage');
  const [page,setPage]=useState(1),[search,setSearch]=useState(''),[kind,setKind]=useState('');
  const [selecting,setSelecting]=useState(false),[employee,setEmployee]=useState(null),[detail,setDetail]=useState(null);
  const history=useResource('/employees/progress',{page,pageSize:PAGE_SIZE,search:search.trim(),kind:kind||undefined});
  const columns=[
    {key:'recordedOn',header:'Date',className:'nowrap'},
    {key:'employeeCode',header:'Employee ID'},{key:'fullName',header:'Employee',render:r=><span className="employee-name">{r.fullName}</span>},
    {key:'kind',header:'Progress',render:r=><Badge tone={progressTone(r.kind)}>{progressLabel(r.kind)}</Badge>},
    {key:'previousDepartment',header:'Previous department',render:r=>r.fromAssignment?.departmentName??'—'},
    {key:'previousPosition',header:'Previous position',render:r=>r.fromAssignment?.positionName??r.fromAssignment?.jobTitle??'—'},
    {key:'previousGrade',header:'Previous job grade',render:r=>r.fromAssignment?.jobGradeName??'—'},
    {key:'newDepartment',header:'New department',render:r=>r.toAssignment?.departmentName??'—'},
    {key:'newPosition',header:'New position',render:r=>r.toAssignment?.positionName??r.toAssignment?.jobTitle??'—'},
    {key:'newGrade',header:'New job grade',render:r=>r.toAssignment?.jobGradeName??'—'},
    {key:'salaryApplied',header:'Salary',render:r=>r.salaryApplied?'New package':'Kept'},
    {key:'actions', align: 'action',header:'Actions',render:r=><Button size="sm" onClick={()=>setDetail(r)} aria-label={`Details for ${r.fullName}`}>Details</Button>},
  ];
  function saved(){setEmployee(null);setPage(1);history.reload();}
  return <section className="stack employees-progress-page">
    <PageHeading title="Employees Progress"/>
    <PageToolbar label="Employee progress filters and actions">
      <Field label="Search progress history" type="search" placeholder="Employee name or ID" value={search} maxLength={100} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      <Field as="select" label="Progress type" hideLabel placeholder="All progress types" options={PROGRESS_OPTIONS} value={kind} onChange={e=>{setKind(e.target.value);setPage(1);}}/>
      {canManage&&<Button variant="primary" size="sm" onClick={()=>setSelecting(true)}><Plus size={16} aria-hidden="true"/> Record progress</Button>}
    </PageToolbar>
    <Table caption="Employee progress history" rows={history.data?.items??[]} columns={columns} loading={history.loading} error={history.error} onRetry={history.reload} empty="No progress records found."/>
    <Pager page={page} pageSize={PAGE_SIZE} total={history.data?.total??0} onPage={setPage} loading={history.loading} error={history.error}/>
    {canManage&&selecting&&<ChooseProgressEmployee onClose={()=>setSelecting(false)} onChoose={e=>{setSelecting(false);setEmployee(e);}}/>}
    {canManage&&employee&&<ProgressDialog key={employee.id} employee={employee} onClose={()=>setEmployee(null)} onSaved={saved}/>}
    {detail&&<ProgressDetail record={detail} onClose={()=>setDetail(null)}/>}
  </section>;
}

function ChooseProgressEmployee({onClose,onChoose}){
  const [search,setSearch]=useState(''),[page,setPage]=useState(1);
  const result=useResource('/employees',{scope:'employees.progress.manage',status:'active',search:search.trim(),page,pageSize:PAGE_SIZE});
  const columns=[
    {key:'employeeCode',header:'Employee ID'},
    {key:'fullName',header:'Employee'},
    {key:'departmentName',header:'Department',render:r=>r.departmentName??'—'},
    {key:'positionName',header:'Position',render:r=>r.positionName??r.jobTitle??'—'},
    {key:'jobGradeName',header:'Job grade',render:r=>r.jobGradeName??'—'},
    {key:'actions', align: 'action',header:'Choose',render:r=><Button size="sm" disabled={result.loading} onClick={()=>onChoose(r)} aria-label={`Choose ${r.fullName}`}>Choose</Button>},
  ];
  return <Modal open wide title="Choose employee" onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
    <div className="stack">
      <Field type="search" label="Search active employees" placeholder="Employee name or ID" maxLength={100} value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      <Table caption="Active employees" rows={result.data?.items??[]} columns={columns} loading={result.loading} error={result.error} onRetry={result.reload} empty="No active employees found."/>
      <Pager page={page} pageSize={PAGE_SIZE} total={result.data?.total??0} onPage={setPage} loading={result.loading} error={result.error}/>
    </div>
  </Modal>;
}

export function ProgressDialog({employee,onClose,onSaved}){
  const [form,setForm]=useState(()=>progressForm(employee)),[grade,setGrade]=useState(null),[positionSearch,setPositionSearch]=useState('');
  const [fields,setFields]=useState({}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const toast=useToast();
  const lookups=useResource('/employees/lookups',{scope:'employees.progress.manage'});
  const positions=useResource(form.departmentId?'/employees/positions':null,{departmentId:form.departmentId,search:positionSearch.trim(),scope:'employees.progress.manage'});
  const profile=useResource(`/employees/${employee.id}/salary-preview`,{scope:'employees.progress.manage'});
  const departments=lookups.data?.writeDepartments??[];
  const list=positions.data?.items??[],position=list.find(p=>String(p.id)===form.positionId&&String(p.departmentId)===form.departmentId);
  const plan=salaryPlan({form,original:employee,positions:position?[position]:[],profile:profile.data,grade});
  const profileState={status:profile.loading?'loading':profile.error?'error':profile.data?'ready':'idle',error:profile.error};
  function change(key,value){setForm(f=>({...f,[key]:value}));setFields(f=>({...f,[key]:undefined}));}
  function changeDepartment(value){
    setForm(f=>({...f,departmentId:value,positionId:'',jobGradeId:'',applyPositionSalary:false}));
    setGrade(null);setPositionSearch('');setFields(f=>({...f,departmentId:undefined,positionId:undefined,jobGradeId:undefined}));
  }
  function changePosition(value){
    setForm(f=>({...f,positionId:value,jobGradeId:'',applyPositionSalary:false}));setGrade(null);
    setFields(f=>({...f,positionId:undefined,jobGradeId:undefined}));
  }
  async function submit(e){
    e.preventDefault();if(busy||positions.loading||lookups.loading||positions.error||lookups.error)return;
    const problems=validateProgress(form,employee,position);setFields(problems);setError('');
    if(Object.keys(problems).length)return;
    setBusy(true);
    try{
      await post(`/employees/${employee.id}/progress`,progressPayload(form,employee));
      toast.success(`${progressLabel(form.kind)} recorded`);onSaved();
    }catch(err){
      if(err.code==='approval_pending'){toast.success(err.message);onSaved();return;}
      setFields(err.fields??{});setError(err.message);setBusy(false);
    }
  }
  return <Modal open wide title={<>Record progress — <span className="employee-name">{employee.fullName}</span></>} onClose={()=>!busy&&onClose()}
    footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" form="employee-progress-form" busy={busy} disabled={lookups.loading||positions.loading||!!lookups.error||!!positions.error||!position}>Record progress</Button></>}>
    <form id="employee-progress-form" className="form-grid" onSubmit={submit} noValidate>
      <div className="full"><small className="muted">Current assignment · {employee.employeeCode}</small><p><strong>{assignmentText(employee)}</strong></p></div>
      {error&&<p className="form-error full" role="alert">{error}</p>}
      <Field className="full" as="select" label="Progress type" required placeholder="Choose promotion, demotion or lateral transfer" options={PROGRESS_OPTIONS} value={form.kind} onChange={e=>change('kind',e.target.value)} error={fields.kind} disabled={busy}/>
      <Field as="select" label="New department" required placeholder="Choose a department" options={options(departments)} value={form.departmentId} disabled={busy||lookups.loading} error={fields.departmentId} onChange={e=>changeDepartment(e.target.value)}/>
      <div className="stack">
        {(positions.data?.total>100||positionSearch)&&<Field type="search" label="Search positions" placeholder="Position name" value={positionSearch} maxLength={100} onChange={e=>setPositionSearch(e.target.value)} disabled={busy}/>}
        <Field as="select" label="New position" required placeholder="Choose a position" options={options(list.filter(p=>String(p.departmentId)===form.departmentId))} value={form.positionId}
          disabled={busy||!form.departmentId||positions.loading||!!positions.error} error={fields.positionId} onChange={e=>changePosition(e.target.value)}/>
      </div>
      {lookups.error&&<div className="full"><ResourceState error={lookups.error} onRetry={lookups.reload}/></div>}
      {positions.error&&<div className="full"><ResourceState error={positions.error} onRetry={positions.reload}/></div>}
      {position&&<JobGradePicker key={position.id} positionId={position.id} required={!!position.requiresJobGrade} value={form.jobGradeId}
        current={grade??{name:employee.jobGradeName}} disabled={busy||positions.loading} error={fields.jobGradeId}
        onChange={(value,selected)=>{setGrade(selected??null);setForm(f=>({...f,jobGradeId:value,applyPositionSalary:false}));setFields(f=>({...f,jobGradeId:undefined}));}}/>}
      {plan.kind==='change'&&<PositionSalaryPreview plan={plan} profile={profileState} busy={busy} gradeName={grade?.name}
        onApplyChange={value=>change('applyPositionSalary',value)} onRetry={profile.reload}/>}
      {plan.kind!=='change'&&<small className="muted full">The current salary will be kept unless you choose to apply a new salary package.</small>}
      <Field className="full" as="textarea" label="Reason" required rows={3} maxLength={500} value={form.reason} onChange={e=>change('reason',e.target.value)} error={fields.reason} disabled={busy}/>
      <small className="muted full">The assignment and salary choice take effect when this record is applied. Requests requiring approval do not change employee records until approved.</small>
    </form>
  </Modal>;
}

export function ProgressDetail({record:r,onClose}){
  return <Modal open title={progressLabel(r.kind)} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
    <dl className="salary-detail-summary stack">
      <div><dt>Employee</dt><dd>{r.employeeCode} · {r.fullName}</dd></div>
      <div><dt>Previous assignment</dt><dd>{assignmentText(r.fromAssignment)}</dd></div>
      <div><dt>New assignment</dt><dd>{assignmentText(r.toAssignment)}</dd></div>
      <div><dt>Salary</dt><dd>{r.salaryApplied?'New position/job-grade package applied':'Current salary kept'}</dd></div>
      <div><dt>Recorded date</dt><dd>{r.recordedOn}</dd></div>
      <div><dt>Recorded by</dt><dd>{r.recordedBy}</dd></div>
      {r.approvedBy&&<div><dt>Approved by</dt><dd>{r.approvedBy}</dd></div>}
      <div><dt>Reason</dt><dd style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{r.reason}</dd></div>
    </dl>
  </Modal>;
}
