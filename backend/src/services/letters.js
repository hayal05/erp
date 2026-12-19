import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../middleware/error.js';
import { coversEmployee, permissionScope, scopeSql } from './accessScope.js';
import { hasPermission } from './permissions.js';
import { validationError } from './dbErrors.js';
import { likePattern, pageOffset, pageResult } from './sql.js';
import { companyDate } from './attendance.js';
import { LETTER_LABELS, PROGRESS_LETTERS, STATUS_LETTERS, requiresLetterSource, fillLetterTemplate, templateProblem } from '../../../shared/letters.mjs';

export const letterKinds=Object.keys(LETTER_LABELS);
export const templateColumns='id,kind,name,subject,body,active,version';
const settingsColumns='company_name AS "companyName",letterhead,signatory_name AS "signatoryName",signatory_title AS "signatoryTitle",reference_prefix AS "referencePrefix",version';
const employeeSelect=`SELECT e.id,e.department_id,e.status,e.inactive_kind,e.employee_code AS "employeeCode",u.full_name AS "employeeName",
  COALESCE(d.name,'Not assigned') AS department,COALESCE(p.name,e.job_title,'Not assigned') AS position,
  to_char(e.start_date,'YYYY-MM-DD') AS "employmentStart"
  FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id`;
const missing=()=>new HttpError(404,'Letter or employee not found in your access scope','not_found');
const stale=()=>new HttpError(409,'The letter, template or source changed. Reopen the form and generate a new preview if necessary.','conflict');
const forbidden=()=>new HttpError(403,'You do not have permission for this letter action','forbidden');

export function assertTemplateManager(user){
 if(!hasPermission(user,'letters.templates.manage')||permissionScope(user,'letters.templates.manage')!==null)throw forbidden();
}
export function validateTemplateFields(body){
 for(const key of ['subject','body']){
  const problem=templateProblem(body.kind,body[key]);
  if(problem)throw validationError({[key]:problem});
 }
}
export async function readLetterSettings(db,{lock=false}={}){
 const {rows:[row]}=await db.query(`SELECT ${settingsColumns} FROM letter_settings WHERE id=1${lock?' FOR SHARE':''}`);
 return {...row,companyName:row.companyName||config.company.name};
}
export const toTemplate=row=>({...row,id:Number(row.id)});
export async function letterEmployees(db,user,query){
 const args=[likePattern(query.search??'')];
 const manage=scopeSql(user,'letters.manage','e',args),read=scopeSql(user,'employees.read','e',args);
 const {rows:[result]}=await db.query(`WITH eligible AS (
   ${employeeSelect} WHERE ${manage} AND ${read} AND (u.full_name ILIKE $1 ESCAPE '\\' OR e.employee_code ILIKE $1 ESCAPE '\\')
 ), selected AS (SELECT * FROM eligible ORDER BY lower("employeeName"),id LIMIT $${args.length+1} OFFSET $${args.length+2})
 SELECT (SELECT count(*)::int FROM eligible) AS total,
 COALESCE((SELECT json_agg(selected ORDER BY lower("employeeName"),id) FROM selected),'[]'::json) AS items`,[...args,query.pageSize,pageOffset(query)]);
 return pageResult(result.items.map(r=>({...r,id:Number(r.id)})),query,result.total);
}
async function loadEmployee(db,user,id,{checkManage=true,lock=false}={}){
 const {rows:[e]}=await db.query(`${employeeSelect} WHERE e.id=$1${lock?' FOR SHARE OF e,u':''}`,[id]);
 if(!e||(checkManage&&(!coversEmployee(user,'letters.manage',e.id,e.department_id)||!coversEmployee(user,'employees.read',e.id,e.department_id))))throw missing();
 return e;
}
const sourcePermission=kind=>PROGRESS_LETTERS.includes(kind)?'employees.progress.read':Object.hasOwn(STATUS_LETTERS,kind)?'employees.status.manage':kind==='training_nomination'?'training.admin_read':null;
function assertSourceScope(user,e,kind){
 const permission=sourcePermission(kind);
 if(permission&&!coversEmployee(user,permission,e.id,e.department_id))throw forbidden();
}
const assignmentLabel=a=>[a?.positionName,a?.departmentName,a?.jobGradeName].filter(Boolean).join(' · ')||'Not recorded';
const assignmentData=(prefix,a)=>({[prefix+'_department']:a?.departmentName,[prefix+'_position']:a?.positionName,[prefix+'_grade']:a?.jobGradeName});
const statusFields=e=>e.status==='active'?'Active':({suspended:'Suspended',terminated:'Terminated',resigned:'Resigned'}[e.inactive_kind]??'Inactive');

// Only actually-applied progress/status records or published, selected training
// nominations are eligible. Never read pending change-request payloads.
async function sourceRows(db,e,kind,sourceId=null,limit=100,{lock=false}={}){
 if(!requiresLetterSource(kind))return [];
 if(PROGRESS_LETTERS.includes(kind)){
  const {rows}=await db.query(`SELECT id,from_assignment,to_assignment,reason,to_char(recorded_at AT TIME ZONE $4,'YYYY-MM-DD') date
    FROM employee_progress WHERE employee_id=$1 AND kind=$2 AND ($3::bigint IS NULL OR id=$3)
    ORDER BY recorded_at DESC,id DESC LIMIT $5`,[e.id,kind,sourceId,config.company.timezone,limit]);
  return rows.map(r=>({id:Number(r.id),label:`${r.date} · ${assignmentLabel(r.from_assignment)} → ${assignmentLabel(r.to_assignment)}`,
   values:{event_date:r.date,event_reason:r.reason,...assignmentData('previous',r.from_assignment),...assignmentData('new',r.to_assignment)}}));
 }
 if(Object.hasOwn(STATUS_LETTERS,kind)){
  const [action,status]=STATUS_LETTERS[kind];
  if(e.status!=='inactive'||e.inactive_kind!==status)return [];
  // A superseded termination/suspension/resignation cannot be newly issued.
  const {rows:[r]}=await db.query(`SELECT id,action,reason,to_char(occurred_at AT TIME ZONE $2,'YYYY-MM-DD') date FROM audit_logs
    WHERE entity_type='employee' AND entity_id=$1 AND action IN ('employee.activate','employee.deactivate','employee.suspend','employee.terminate','employee.resign')
    ORDER BY occurred_at DESC,id DESC LIMIT 1`,[String(e.id),config.company.timezone]);
  if(!r||r.action!=='employee.'+action||(sourceId!==null&&Number(r.id)!==Number(sourceId)))return [];
  return [{id:Number(r.id),label:`${r.date} · ${LETTER_LABELS[kind]}`,values:{event_date:r.date,event_reason:r.reason??'Not recorded'}}];
 }
 const {rows}=await db.query(`SELECT r.id,r.title,r.provider,to_char(r.start_on,'YYYY-MM-DD') starts,to_char(r.end_on,'YYYY-MM-DD') ends,c.training_type
  FROM training_records r JOIN training_calls c ON c.id=r.call_id
  JOIN training_call_recipients tr ON tr.call_id=c.id AND tr.employee_id=r.employee_id
  WHERE r.employee_id=$1 AND r.status IN ('nominated','in_progress') AND c.published_at IS NOT NULL AND c.status='open'
   AND ($2::bigint IS NULL OR r.id=$2) ORDER BY r.start_on DESC,r.id DESC LIMIT $3${lock?' FOR SHARE OF r,c,tr':''}`,[e.id,sourceId,limit]);
 return rows.map(r=>({id:Number(r.id),label:`${r.starts} · ${r.title} · ${r.provider}`,values:{training_title:r.title,training_provider:r.provider,training_start:r.starts,training_end:r.ends,training_type:r.training_type?.replaceAll('_',' ')??'Not recorded'}}));
}
export async function listLetterSources(db,user,id,kind){
 const e=await loadEmployee(db,user,id);
 assertSourceScope(user,e,kind);
 return {items:(await sourceRows(db,e,kind)).map(({id,label})=>({id,label})),requiresSource:requiresLetterSource(kind)};
}
function employeeValues(e){return {employee_name:e.employeeName,employee_code:e.employeeCode,department:e.department,position:e.position,employment_start:e.employmentStart,employment_status:statusFields(e)};}
async function sourceContext(db,e,kind,sourceId,{lock=false}={}){
 if(requiresLetterSource(kind)&&sourceId==null)throw validationError({sourceId:'Choose an existing approved/applicable employee record'});
 if(!requiresLetterSource(kind)&&sourceId!=null)throw validationError({sourceId:'This letter does not use a separate source record'});
 const source=requiresLetterSource(kind)?(await sourceRows(db,e,kind,sourceId,1,{lock}))[0]:null;
 if(requiresLetterSource(kind)&&!source)throw new HttpError(409,'This source record is no longer eligible for a letter','source_unavailable');
 const values={...employeeValues(e),...source?.values};
 const fingerprint=createHash('sha256').update(JSON.stringify({kind,sourceId:source?.id??null,values})).digest('hex');
 return {values,fingerprint,sourceLabel:source?.label??''};
}
export async function previewLetter(db,user,body,{lock=false}={}){
 const {rows:[template]}=await db.query(`SELECT ${templateColumns} FROM letter_templates WHERE id=$1 AND active${lock?' FOR SHARE':''}`,[body.templateId]);
 if(!template)throw new HttpError(404,'Active template not found','not_found');
 const e=await loadEmployee(db,user,body.employeeId,{lock});
 assertSourceScope(user,e,template.kind);
 const settings=await readLetterSettings(db,{lock});
 const context=await sourceContext(db,e,template.kind,body.sourceId??null,{lock});
 const values={...context.values,company_name:settings.companyName};
 const subject=fillLetterTemplate(template.kind,template.subject,values),text=fillLetterTemplate(template.kind,template.body,values);
 if(subject.length>240||text.length>12000)throw validationError({body:'Generated text is too long; shorten the template'});
 return {employeeId:Number(e.id),employeeName:e.employeeName,employeeCode:e.employeeCode,templateId:Number(template.id),
  templateVersion:template.version,settingsVersion:settings.version,kind:template.kind,sourceId:body.sourceId??null,
  sourceLabel:context.sourceLabel,sourceFingerprint:context.fingerprint,companyName:settings.companyName,
  letterhead:settings.letterhead,referencePrefix:settings.referencePrefix,signatoryName:settings.signatoryName,signatoryTitle:settings.signatoryTitle,
  subject,body:text,status:'draft'};
}
export function verifyPreview(current,body){
 if(current.templateVersion!==body.templateVersion||current.settingsVersion!==body.settingsVersion||current.sourceFingerprint!==body.sourceFingerprint)throw stale();
}
export async function assertSourceCurrent(db,user,row){
 const e=await loadEmployee(db,user,row.employee_id,{checkManage:false,lock:true});
 const context=await sourceContext(db,e,row.kind,row.source_id==null?null:Number(row.source_id),{lock:true});
 if(context.fingerprint!==row.source_fingerprint)throw stale();
}
export function letterActions(user,row){
 const admin=hasPermission(user,'access.manage'),owned=Number(row.created_by_user_id)===Number(user.id);
 const manage=coversEmployee(user,'letters.manage',row.employee_id,row.department_id)&&(owned||admin);
 const approve=coversEmployee(user,'letters.approve',row.employee_id,row.department_id)&&
  (admin||(!owned&&Number(row.submitted_by_user_id)!==Number(user.id)));
 return {canEdit:row.status==='draft'&&manage,canSubmit:row.status==='draft'&&manage,canApprove:row.status==='pending'&&approve};
}
export const letterSelect=`SELECT l.*,e.department_id,creator.full_name AS creator,issuer.full_name AS issuer FROM employee_letters l
 JOIN employees e ON e.id=l.employee_id JOIN users creator ON creator.id=l.created_by_user_id LEFT JOIN users issuer ON issuer.id=l.issued_by_user_id`;
export function letterView(user,r,{summary=false}={}){
 const view={id:Number(r.id),employeeId:Number(r.employee_id),employeeName:r.employee_name,employeeCode:r.employee_code,
  kind:r.kind,templateId:Number(r.template_id),templateVersion:r.template_version,sourceId:r.source_id==null?null:Number(r.source_id),
  sourceLabel:r.source_label,subject:r.subject,status:r.status,version:r.version,reference:r.reference,createdAt:r.created_at,
  createdBy:r.creator,issuedAt:r.issued_at,issuedOn:r.issued_on==null?null:String(r.issued_on instanceof Date?r.issued_on.toISOString():r.issued_on).slice(0,10),
  issuedBy:r.issuer,...letterActions(user,r)};
 return summary?view:{...view,body:r.body,companyName:r.company_name,letterhead:r.letterhead,signatoryName:r.signatory_name,signatoryTitle:r.signatory_title,returnNote:r.return_note};
}
export async function loadLetter(db,user,id,{lock=false}={}){
 const args=[id],scope=scopeSql(user,'letters.read','e',args);
 const {rows:[r]}=await db.query(`${letterSelect} WHERE l.id=$1 AND ${scope}${lock?' FOR UPDATE OF l FOR SHARE OF e':''}`,args);
 if(!r)throw missing();
 return r;
}
export async function listLetters(db,user,query){
 const args=[query.status??null,query.kind??null,likePattern(query.search??'')],scope=scopeSql(user,'letters.read','e',args);
 const {rows:[r]}=await db.query(`WITH eligible AS (
 ${letterSelect} WHERE ${scope} AND ($1::text IS NULL OR l.status=$1) AND ($2::text IS NULL OR l.kind=$2)
 AND (l.employee_name ILIKE $3 ESCAPE '\\' OR l.employee_code ILIKE $3 ESCAPE '\\' OR l.subject ILIKE $3 ESCAPE '\\' OR l.reference ILIKE $3 ESCAPE '\\')
 ), selected AS (SELECT * FROM eligible ORDER BY id DESC LIMIT $${args.length+1} OFFSET $${args.length+2})
 SELECT (SELECT count(*)::int FROM eligible) AS total,
 COALESCE((SELECT json_agg(selected ORDER BY id DESC) FROM selected),'[]'::json) AS items`,[...args,query.pageSize,pageOffset(query)]);
 return pageResult(r.items.map(row=>letterView(user,row,{summary:true})),query,r.total);
}
export function checkLetterAction(user,row,version,action){
 if(row.version!==version)throw stale();
 if(!letterActions(user,row)[action]){
  if((action==='canApprove'&&row.status!=='pending')||(action!=='canApprove'&&row.status!=='draft'))throw new HttpError(409,'This letter is not in the required state','conflict');
  throw forbidden();
 }
}
export function requireSignatory(row){
 if(!row.signatory_name.trim()||!row.signatory_title.trim())throw validationError({signatoryName:'Enter the signatory name and designation before submitting'});
}
export function referenceFor(row,date=companyDate()){return row.reference_prefix+'/'+date.slice(0,4)+'/'+String(row.id).padStart(6,'0');}
