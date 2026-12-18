import { v } from '../middleware/validate.js';
import { HttpError } from '../middleware/error.js';
import { validationError } from './dbErrors.js';
import { companyDate } from './attendance.js';
import { scopeSql, coversEmployee, permissionScope } from './accessScope.js';
import { likePattern, pageOffset, pageResult } from './sql.js';

export const TRAINING_TYPES=['short_term','medium_term','long_term'];
export const MAX_SELECTED_EMPLOYEES=500;
export const CALL_STATUSES=['draft','open','closed'];
export const RECORD_STATUSES=['nominated','in_progress','completed','not_completed','cancelled'];
const version=v.int({required:true,min:1}),id=v.int({required:true,min:1});
const details=required=>({title:v.string({required,max:160}),provider:v.string({required,max:160}),startOn:v.date({required}),endOn:v.date({required})});
export const callSchema={...details(true),trainingType:v.enum({required:true,values:TRAINING_TYPES}),employeeIds:v.intList({required:true,min:1,maxItems:MAX_SELECTED_EMPLOYEES}),description:v.string({max:5000,default:''}),nominationDeadline:v.date({required:true}),status:v.enum({required:true,values:CALL_STATUSES})};
export const callUpdate={...callSchema,version};
export const recordCreate={...details(false),employeeId:id,callId:v.int({min:1,nullable:true}),status:v.enum({required:true,values:RECORD_STATUSES}),remarks:v.string({max:2000,default:''})};
export const recordUpdate={...details(false),status:v.enum({required:true,values:RECORD_STATUSES}),remarks:v.string({max:2000,default:''}),version};
const dates=(r)=>({startOn:r.start_on instanceof Date?r.start_on.toISOString().slice(0,10):String(r.start_on).slice(0,10),endOn:r.end_on instanceof Date?r.end_on.toISOString().slice(0,10):String(r.end_on).slice(0,10)});
const dateString=d=>d instanceof Date?d.toISOString().slice(0,10):String(d).slice(0,10);
const duration=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000)+1;
const course=r=>{const d=dates(r);return {title:r.title,provider:r.provider,trainingType:r.training_type??null,...d,durationDays:duration(d.startOn,d.endOn)};};
export const callView=r=>({...course(r),id:Number(r.id),description:r.description,nominationDeadline:dateString(r.nomination_deadline),status:r.status,version:r.version,
 canNominate:r.status==='open'&&dateString(r.nomination_deadline)>=companyDate(),
 ...(Array.isArray(r.selected_employees)?{selectedEmployees:r.selected_employees.map(e=>({...e,id:Number(e.id)}))}:{})});
export const recordView=r=>({...course(r),id:Number(r.id),employeeId:Number(r.employee_id),callId:r.call_id===null?null:Number(r.call_id),fullName:r.full_name,employeeCode:r.employee_code,
 status:r.status,remarks:r.remarks,version:r.version,recordedAt:r.created_at});
const orderedDates=b=>{const errors={};for(const k of ['title','provider','startOn','endOn'])if(!b[k])errors[k]='Required';if(b.startOn&&b.endOn&&b.endOn<b.startOn)errors.endOn='Choose an end date on or after the start date';if(Object.keys(errors).length)throw validationError(errors);};
export function validateCall(b){
 orderedDates(b);
 if(b.status==='open'&&!b.employeeIds.length)throw validationError({employeeIds:'Select at least one employee before publishing the call'});
 if(b.nominationDeadline>b.startOn)throw validationError({nominationDeadline:'Nomination deadline must be on or before training starts'});
 if(b.status==='open'&&b.nominationDeadline<companyDate())throw validationError({nominationDeadline:'Open calls need a deadline today or later'});
}
export function validateRecord(b){
 orderedDates(b);
 if(b.status==='completed'&&b.endOn>companyDate())throw validationError({status:'Training cannot be completed before the end date'});
 if(b.status==='in_progress'&&b.startOn>companyDate())throw validationError({status:'Training has not started yet'});
}
export async function getCall(db,id,{lock=false}={}){
 const {rows:[r]}=await db.query('SELECT *,start_on::text AS start_on,end_on::text AS end_on,nomination_deadline::text AS nomination_deadline FROM training_calls WHERE id=$1'+(lock?' FOR UPDATE':''),[id]);
 if(!r)throw new HttpError(404,'Training call not found','not_found');return r;
}
export async function getRecord(db,id,{lock=false}={}){
 const {rows:[r]}=await db.query(`SELECT r.*,r.start_on::text AS start_on,r.end_on::text AS end_on,c.training_type,u.full_name,e.employee_code,e.department_id
 FROM training_records r JOIN employees e ON e.id=r.employee_id JOIN users u ON u.id=e.user_id LEFT JOIN training_calls c ON c.id=r.call_id WHERE r.id=$1${lock?' FOR UPDATE OF r FOR SHARE OF e':''}`,[id]);
 if(!r)throw new HttpError(404,'Training record not found','not_found');return r;
}
// Directory selection returns only the identity fields needed to choose participants.
const employeeFields='e.id,u.full_name AS "fullName",e.employee_code AS "employeeCode",d.name AS department,e.status';
const employeeFrom='FROM employees e JOIN users u ON u.id=e.user_id LEFT JOIN departments d ON d.id=e.department_id';
const employeeList=rows=>rows.map(r=>({...r,id:Number(r.id)}));
export async function listEmployeeOptions(db,q){
 const args=[],where=["e.status='active'"];
 if(q.search){args.push(likePattern(q.search));where.push(`(u.full_name ILIKE $${args.length} OR e.employee_code ILIKE $${args.length} OR d.name ILIKE $${args.length})`);}
 const filter=where.join(' AND ');
 const {rows:[count]}=await db.query(`SELECT count(*)::int total ${employeeFrom} WHERE ${filter}`,args);
 const {rows}=await db.query(`SELECT ${employeeFields} ${employeeFrom} WHERE ${filter} ORDER BY u.full_name,e.id LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,q.pageSize,pageOffset(q)]);
 return pageResult(employeeList(rows),q,count.total);
}
export async function readCallRecipients(db,id){
 const {rows}=await db.query(`SELECT ${employeeFields} ${employeeFrom} JOIN training_call_recipients tr ON tr.employee_id=e.id WHERE tr.call_id=$1 ORDER BY u.full_name,e.id`,[id]);return employeeList(rows);
}
export async function listCalls(db,user,q,employee=false){
 const args=[],where=[],scope=employee?null:permissionScope(user,'training.admin_read');
 let selected='';
 if(employee){
  args.push(companyDate(),user.id);
  where.push("c.status='open' AND c.nomination_deadline >= $1::date");
  where.push(`EXISTS(SELECT 1 FROM training_call_recipients tr JOIN employees e ON e.id=tr.employee_id
   JOIN training_records r ON r.call_id=tr.call_id AND r.employee_id=e.id
   WHERE tr.call_id=c.id AND e.user_id=$2 AND e.status='active' AND r.status<>'cancelled')`);
 }else{
  const recipientScope=scopeSql(user,'training.admin_read','e',args);
  if(scope!==null)where.push(`EXISTS(SELECT 1 FROM training_call_recipients tr JOIN employees e ON e.id=tr.employee_id WHERE tr.call_id=c.id AND ${recipientScope})`);
  selected=`,COALESCE((SELECT json_agg(json_build_object('id',e.id,'fullName',u.full_name,'employeeCode',e.employee_code,'department',d.name,'status',e.status) ORDER BY u.full_name,e.id)
   ${employeeFrom} JOIN training_call_recipients tr ON tr.employee_id=e.id WHERE tr.call_id=c.id AND ${recipientScope}),'[]'::json) AS selected_employees`;
 }
 if(q.status){args.push(q.status);where.push(`c.status=$${args.length}`);}
 if(q.trainingType){args.push(q.trainingType);where.push(`c.training_type=$${args.length}`);}
 if(q.search){args.push(likePattern(q.search));where.push(`(c.title ILIKE $${args.length} OR c.provider ILIKE $${args.length})`);}
 const filter=where.length?where.join(' AND '):'TRUE';
 const {rows:[count]}=await db.query('SELECT count(*)::int total FROM training_calls c WHERE '+filter,args);
 const {rows}=await db.query(`SELECT c.*,c.start_on::text AS start_on,c.end_on::text AS end_on,c.nomination_deadline::text AS nomination_deadline${selected} FROM training_calls c WHERE ${filter} ORDER BY c.start_on DESC,c.id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,q.pageSize,pageOffset(q)]);
 return {...pageResult(rows.map(callView),q,count.total),today:companyDate()};
}
export async function listRecords(db,user,q,employee=false){
 const args=[],where=[];
 if(employee){args.push(user.id);where.push('e.user_id=$1');}
 else where.push(scopeSql(user,'training.admin_read','e',args));
 for(const [field,col] of [['status','r.status'],['callId','r.call_id'],['employeeId','r.employee_id']])if(q[field]!==undefined){args.push(q[field]);where.push(`${col}=$${args.length}`);}
 if(q.search){args.push(likePattern(q.search));where.push(`(r.title ILIKE $${args.length} OR r.provider ILIKE $${args.length} OR u.full_name ILIKE $${args.length} OR e.employee_code ILIKE $${args.length})`);}
 const from='FROM training_records r JOIN employees e ON e.id=r.employee_id JOIN users u ON u.id=e.user_id LEFT JOIN training_calls c ON c.id=r.call_id WHERE '+where.join(' AND ');
 const {rows:[count]}=await db.query('SELECT count(*)::int total '+from,args);
 const {rows}=await db.query(`SELECT r.*,r.start_on::text AS start_on,r.end_on::text AS end_on,c.training_type,u.full_name,e.employee_code,e.department_id ${from} ORDER BY r.start_on DESC,r.id DESC LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,q.pageSize,pageOffset(q)]);
 return {...pageResult(rows.map(r=>({...recordView(r),...(!employee?{canManage:coversEmployee(user,'training.records.manage',r.employee_id,r.department_id)}:{})})),q,count.total),today:companyDate()};
}
