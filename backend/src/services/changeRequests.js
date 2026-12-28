import { staffLoanPayrollFingerprint } from './staffLoanPayroll.js';
import crypto from 'node:crypto';
import { employeeFingerprintRow, isPersonalDataField } from './employeePersonalData.js';
import {config} from '../config.js';
import {HttpError} from '../middleware/error.js';
import {hasPermission} from './permissions.js';
import {userAccess,loadAccessRoles} from './accessGrants.js';
const key=crypto.createHash('sha256').update('change-approval:'+config.sessionSecret).digest();
export function encrypt(body){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,c.update(JSON.stringify(body)),c.final(),c.getAuthTag()]).toString('base64');}
export function decrypt(text){try{const b=Buffer.from(text,'base64'),c=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));c.setAuthTag(b.subarray(-16));return JSON.parse(Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString());}catch{throw new HttpError(409,'This request can no longer be read. Cancel it and submit again.','unreadable_request');}}
export const dedupe=(method,path,body)=>crypto.createHmac('sha256',key).update(method+path+JSON.stringify(body)).digest('hex');
const hidden=/fileBase64|password|token|secret|hash|csrf|cookie|authorization|credential|key/i;
export function preview(body,depth=0){if(depth>6)return '[nested value omitted]';if(Array.isArray(body))return body.map(v=>preview(v,depth+1));if(body&&typeof body==='object')return Object.fromEntries(Object.entries(body).map(([k,v])=>[k,(hidden.test(k)||isPersonalDataField(k))?'[protected]':preview(v,depth+1)]));return typeof body==='string'?body.slice(0,5000):body;}
// Independent nominations must not become stale just because another employee was
// nominated. Keep the fixed table locks at approval, but fingerprint only the
// course, employee assignment and target record relevant to this operation.
async function trainingFingerprint(db,operation,body){
 const parts=[operation.kind,operation.method];
 const digest=async(sql,args)=>{const {rows}=await db.query(sql,args);parts.push(rows.map(r=>r.state));};
 if(operation.kind==='training.calls.manage'){
  // Targeting is part of the approval. Older broad-call proposals must be resubmitted.
  parts.push('targeted-training-v1');
  await digest("SELECT jsonb_build_object('id',id,'status',status,'departmentId',department_id)::text state FROM employees WHERE id=ANY($1::bigint[]) ORDER BY id",[body.employeeIds??[]]);
  if(operation.method!=='POST')await digest(`SELECT jsonb_build_object('call',to_jsonb(c),'hasParticipants',EXISTS(SELECT 1 FROM training_records r WHERE r.call_id=c.id),'employeeIds',ARRAY(SELECT employee_id FROM training_call_recipients WHERE call_id=c.id ORDER BY employee_id))::text state FROM training_calls c WHERE c.id=$1`,[operation.id]);
 }else if(operation.method==='POST'){
  await digest("SELECT jsonb_build_object('id',id,'status',status,'departmentId',department_id)::text state FROM employees WHERE id=$1",[body.employeeId]);
  if(body.callId){
   await digest('SELECT to_jsonb(c)::text state FROM training_calls c WHERE id=$1',[body.callId]);
   await digest('SELECT employee_id::text state FROM training_call_recipients WHERE call_id=$1 AND employee_id=$2',[body.callId,body.employeeId]);
   await digest('SELECT to_jsonb(r)::text state FROM training_records r WHERE call_id=$1 AND employee_id=$2',[body.callId,body.employeeId]);
  }
 }else{
  await digest(`SELECT jsonb_build_object('record',to_jsonb(r),'employeeStatus',e.status,'departmentId',e.department_id)::text state
    FROM training_records r JOIN employees e ON e.id=r.employee_id WHERE r.id=$1`,[operation.id]);
 }
 return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
export async function fingerprint(db,policy,body={}){
 if(policy.photoOperation){
  const {rows}=await db.query('SELECT e.id,e.department_id,e.status,COALESCE(ph.version,0) AS version FROM employees e LEFT JOIN employee_profile_photos ph ON ph.employee_id=e.id WHERE e.id=$1',[policy.photoOperation.id]);
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
 }
 if(policy.trainingOperation)return trainingFingerprint(db,policy.trainingOperation,body);
 if(policy.loanAdjustment){
  const {rows}=await db.query(`SELECT jsonb_build_array(l.id,l.version,l.status,l.schedule_version,l.schedule_repaid_minor,
    e.user_id,e.department_id,e.status,b.outstanding_minor,COALESCE(r.reserved_minor,0))::text AS state
    FROM staff_loans l JOIN employees e ON e.id=l.employee_id JOIN staff_loan_balances b ON b.loan_id=l.id
    LEFT JOIN staff_loan_payroll_reservations r ON r.loan_id=l.id WHERE l.id=$1`,[policy.loanAdjustment.id]);
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
 }
 const parts=[];
 for(const table of policy.tables){
  // Exclude login/session bookkeeping from the user identity fingerprint.
  let row=table==='users'?"jsonb_build_object('id',id,'email',email,'username',username,'fullName',full_name,'role',role,'active',is_active,'password',password_hash,'mustChangePassword',must_change_password)":table==='positions'?"CASE WHEN to_jsonb(t)->>'requires_job_grade'='true' THEN to_jsonb(t) ELSE to_jsonb(t)-'requires_job_grade' END":table==='employees'?employeeFingerprintRow:'to_jsonb(t)';
  // Department codes are generated, immutable metadata. Existing queued HR
  // requests must remain valid after the migration backfills these codes.
  if(table==='departments') row="to_jsonb(t)-'code'";
  // A new nullable column must not invalidate unchanged legacy approval requests.
  if(['positions','position_job_grades','salary_profiles','payroll_entries'].includes(table)) row=`CASE WHEN to_jsonb(t)->>'allowances' IS NULL THEN (${row})-'allowances' ELSE (${row}) END`;
  if(['positions','position_job_grades','salary_profiles','payroll_entries'].includes(table)) row=`CASE WHEN to_jsonb(t)->>'benefits' IS NULL THEN (${row})-'benefits' ELSE (${row}) END`;
  if(table==='payroll_entries') row=`CASE WHEN to_jsonb(t)->>'benefit_minor' IS NULL THEN (${row})-'benefit_minor' ELSE (${row}) END`;
  if(table==='leave_types') row=`CASE WHEN to_jsonb(t)->>'active'='false' THEN (${row}) ELSE (${row})-'active' END`;
  if(table==='leave_requests') row=`CASE WHEN to_jsonb(t)->>'leave_type_name' IS NULL THEN (${row})-'leave_type_name' ELSE (${row}) END`;
  const scope=policy.recordScope?.table===table?policy.recordScope:null;
  const {rows:[r]}=await db.query(`SELECT md5(COALESCE(string_agg(md5((${row})::text),'' ORDER BY md5((${row})::text)),'')) AS digest FROM ${table} t${scope?' WHERE id=$1':''}`,scope?[scope.id]:[]);
  parts.push(r.digest);
 }
 if(policy.loanPayroll){const loanDigest=await staffLoanPayrollFingerprint(db,policy.loanPayroll);if(loanDigest)parts.push('staff-loan-payroll-v1',loanDigest);}
 return crypto.createHash('sha256').update(parts.join(':')).digest('hex');
}
export async function currentUser(db,id){
 const {rows:[u]}=await db.query('SELECT id,role,username,email,full_name,is_active,must_change_password FROM users WHERE id=$1',[id]);
 if(!u||!u.is_active||u.must_change_password)throw new HttpError(409,'Requester must have an active account and completed password setup','requester_unavailable');
 const {rows}=await db.query("SELECT 1 FROM employees WHERE user_id=$1 AND status<>'active'",[id]);if(rows.length)throw new HttpError(409,'Requester is no longer active','requester_unavailable');
 return userAccess(db,{id:Number(u.id),role:u.role,username:u.username,email:u.email,fullName:u.full_name},await loadAccessRoles(db,id));
}
export const canReview=(user,row)=>user.id!==Number(row.requester_id)&&hasPermission(user,row.permission)&&
 (hasPermission(user,'access.manage')||user.accessRoles?.includes(row.department)||hasPermission(user,`changes.${row.department}.approve`));
