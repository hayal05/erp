import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requirePermission, requireEmployee, requireAuth } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { wrap, HttpError } from '../middleware/error.js';
import { approvalWrap } from '../middleware/approval.js';
import { validate,v } from '../middleware/validate.js';
import { idParams } from '../services/hrSchemas.js';
import { pageSchema } from '../services/sql.js';
import { assertEmployeeScope, permissionScope } from '../services/accessScope.js';
import { audit,diffFields } from '../services/audit.js';
import { callSchema,callUpdate,recordCreate,recordUpdate,CALL_STATUSES,RECORD_STATUSES,TRAINING_TYPES,validateCall,validateRecord,getCall,getRecord,callView,recordView,listCalls,listRecords,listEmployeeOptions,readCallRecipients } from '../services/training.js';

const router=Router();router.use(noStore,requireAuth);
const search=v.string({max:100}),recordQuery={...pageSchema,search,status:v.enum({values:RECORD_STATUSES}),callId:v.int({min:1}),employeeId:v.int({min:1})};
const callsQuery={...pageSchema,search,status:v.enum({values:CALL_STATUSES}),trainingType:v.enum({values:TRAINING_TYPES})};
const read=requirePermission('training.admin_read'),manageCalls=requirePermission('training.calls.manage'),manageRecords=requirePermission('training.records.manage');
function unrestricted(req,res,next){if(permissionScope(req.user,'training.calls.manage')!==null)return next(new HttpError(403,'Training call configuration requires All employees scope','forbidden'));next();}
const readTx=fn=>withTransaction(async db=>{await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return fn(db);});
router.get('/calls',read,validate(callsQuery,'query'),wrap(async(req,res)=>res.json(await readTx(db=>listCalls(db,req.user,req.query)))));
router.get('/records',read,validate(recordQuery,'query'),wrap(async(req,res)=>res.json(await readTx(db=>listRecords(db,req.user,req.query)))));
router.get('/my-calls',requireEmployee,validate(callsQuery,'query'),wrap(async(req,res)=>res.json(await readTx(db=>listCalls(db,req.user,req.query,true)))));
router.get('/my-records',requireEmployee,validate({...pageSchema,search,status:v.enum({values:RECORD_STATUSES})},'query'),wrap(async(req,res)=>res.json(await readTx(db=>listRecords(db,req.user,req.query,true)))));
function validatePosting(req,res,next){try{validateCall(req.body);next();}catch(err){next(err);}}
function assertVersion(before,version){if(before.version!==version)throw new HttpError(409,'This record changed. Reopen it before saving.','conflict');}
const courseKeys=['title','provider','startOn','endOn'];
const selectedIds=rows=>rows.map(r=>Number(r.id)).sort((a,b)=>a-b);
async function callSelections(db,b,old=null,lock=false){
 const previous=old?await readCallRecipients(db,old.id):[],priorIds=selectedIds(previous);
 const oldSet=new Set(priorIds),requested=new Set(b.employeeIds);
 const added=b.employeeIds.filter(id=>!oldSet.has(id)),removed=priorIds.filter(id=>!requested.has(id));
 if(b.status==='closed'&&(added.length||removed.length))throw new HttpError(400,'Change selected employees while the call is draft or open, then close it','validation',{fields:{employeeIds:'Close the call without changing the selection'}});
 const {rows}=await db.query('SELECT id,status FROM employees WHERE id=ANY($1::bigint[]) ORDER BY id'+(lock?' FOR SHARE':''),[b.employeeIds]);
 if(rows.length!==b.employeeIds.length)throw new HttpError(400,'A selected employee was not found','validation',{fields:{employeeIds:'Choose existing employees'}});
 // Inactive legacy participants may remain in history, but nobody inactive can
 // be newly invited or nominated when a draft is first opened.
 const mustBeActive=new Set(added);
 if(b.status==='open'){
  const existing=old?(await db.query('SELECT employee_id FROM training_records WHERE call_id=$1 AND employee_id=ANY($2::bigint[])',[old.id,b.employeeIds])).rows:[];
  const recorded=new Set(existing.map(r=>Number(r.employee_id)));
  for(const id of b.employeeIds)if(!recorded.has(id))mustBeActive.add(id);
 }
 if(rows.some(r=>mustBeActive.has(Number(r.id))&&r.status!=='active'))throw new HttpError(409,'Choose active employees for new nominations','conflict',{fields:{employeeIds:'Remove inactive employees from the new selection'}});
 return {previous,priorIds,added,removed};
}
async function syncSelections(db,user,call,b,selection){
 const {added,removed}=selection;
 if(removed.length){
  // Remove visibility immediately but never delete an employee's training history.
  await db.query('DELETE FROM training_call_recipients WHERE call_id=$1 AND employee_id=ANY($2::bigint[])',[call.id,removed]);
  const {rows}=await db.query(`UPDATE training_records SET status='cancelled',version=version+1 WHERE call_id=$1
    AND employee_id=ANY($2::bigint[]) AND status='nominated' RETURNING id,employee_id`,[call.id,removed]);
  for(const r of rows)await audit(db,{actorId:user.id,action:'training_record.update',entityType:'training_record',entityId:r.id,
   reason:'Removed from training call selection',details:{employeeId:Number(r.employee_id),changes:{status:{from:'nominated',to:'cancelled'}}}});
 }
 if(added.length)await db.query('INSERT INTO training_call_recipients(call_id,employee_id) SELECT $1,id FROM unnest($2::bigint[]) AS ids(id)',[call.id,added]);
 if(b.status==='open'){
  // Publishing creates every selected nomination at once. Other open-call edits
  // only restore a cancelled record when its employee is explicitly added again.
  const {rows:created}=await db.query(`INSERT INTO training_records(call_id,employee_id,title,provider,start_on,end_on,status,recorded_by_user_id)
   SELECT $1,id,$2,$3,$4,$5,'nominated',$6 FROM unnest($7::bigint[]) AS ids(id)
   ON CONFLICT(call_id,employee_id) DO NOTHING RETURNING id,employee_id`,
   [call.id,b.title,b.provider,b.startOn,b.endOn,user.id,b.employeeIds]);
  for(const r of created)await audit(db,{actorId:user.id,action:'training_record.create',entityType:'training_record',entityId:r.id,
   details:{employeeId:Number(r.employee_id),callId:call.id,title:b.title,provider:b.provider,startOn:b.startOn,endOn:b.endOn,status:'nominated'}});
  if(added.length){
   const {rows:restored}=await db.query(`UPDATE training_records SET status='nominated',version=version+1 WHERE call_id=$1
     AND employee_id=ANY($2::bigint[]) AND status='cancelled' RETURNING id,employee_id`,[call.id,added]);
   for(const r of restored)await audit(db,{actorId:user.id,action:'training_record.update',entityType:'training_record',entityId:r.id,
    reason:'Employee selected again',details:{employeeId:Number(r.employee_id),changes:{status:{from:'cancelled',to:'nominated'}}}});
  }
 }
}
router.get('/employee-options',manageCalls,unrestricted,validate({...pageSchema,search},'query'),wrap(async(req,res)=>res.json(await readTx(db=>listEmployeeOptions(db,req.query)))));
router.post('/calls',manageCalls,unrestricted,validate(callSchema),validatePosting,async(req,res,next)=>{try{await callSelections({query},req.body);next();}catch(err){next(err);}},approvalWrap(async(req,res)=>{
 const b=req.body,result=await withTransaction(async db=>{
  const selection=await callSelections(db,b,null,true);
  const {rows:[row]}=await db.query(`INSERT INTO training_calls(title,provider,description,start_on,end_on,nomination_deadline,status,published_at,created_by_user_id,training_type)
   VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7='open' THEN now() ELSE NULL END,$8,$9)
   RETURNING *,start_on::text AS start_on,end_on::text AS end_on,nomination_deadline::text AS nomination_deadline`,[b.title,b.provider,b.description,b.startOn,b.endOn,b.nominationDeadline,b.status,req.user.id,b.trainingType]);
  const call=callView(row);await syncSelections(db,req.user,call,b,selection);
  await audit(db,{actorId:req.user.id,action:'training_call.create',entityType:'training_call',entityId:row.id,details:{...b,selectedEmployeeCount:b.employeeIds.length}});
  return {...call,selectedEmployees:await readCallRecipients(db,call.id)};
 });res.status(201).json(result);
}));
async function checkCallUpdate(db,id,b,lock=false){
 const row=await getCall(db,id,{lock}),old=callView(row);assertVersion(old,b.version);
 if(row.published_at&&b.status==='draft')throw new HttpError(409,'Published calls cannot return to draft','conflict');
 if(courseKeys.some(k=>old[k]!==b[k])&&(await db.query('SELECT 1 FROM training_records WHERE call_id=$1 LIMIT 1',[id])).rows.length)throw new HttpError(409,'Course title, provider and dates cannot change after participants are nominated. Create a new call instead.','conflict');
 const selection=await callSelections(db,b,old,lock);return {old,selection};
}
router.put('/calls/:id',manageCalls,unrestricted,validate(idParams,'params'),validate(callUpdate),validatePosting,async(req,res,next)=>{try{await checkCallUpdate({query},req.params.id,req.body);next();}catch(err){next(err);}},approvalWrap(async(req,res)=>{
 const b=req.body,result=await withTransaction(async db=>{
  const {old,selection}=await checkCallUpdate(db,req.params.id,b,true);
  const {rows:[row]}=await db.query(`UPDATE training_calls SET title=$2,provider=$3,description=$4,start_on=$5,end_on=$6,nomination_deadline=$7,status=$8,
    published_at=CASE WHEN $8='open' THEN COALESCE(published_at,now()) ELSE published_at END,version=version+1,training_type=$9
    WHERE id=$1 RETURNING *,start_on::text AS start_on,end_on::text AS end_on,nomination_deadline::text AS nomination_deadline`,[req.params.id,b.title,b.provider,b.description,b.startOn,b.endOn,b.nominationDeadline,b.status,b.trainingType]);
  const call=callView(row);await syncSelections(db,req.user,call,b,selection);
  await audit(db,{actorId:req.user.id,action:'training_call.update',entityType:'training_call',entityId:row.id,details:{
   changes:diffFields({...old,employeeIds:selection.priorIds},b,Object.keys(callSchema)),selectedEmployeeCount:b.employeeIds.length}});
  return {...call,selectedEmployees:await readCallRecipients(db,call.id)};
 });res.json(result);
}));
async function prepareRecord(db,user,b,lock=false){
 const {rows:[employee]}=await db.query('SELECT id,status FROM employees WHERE id=$1'+(lock?' FOR SHARE':''),[b.employeeId]);
 if(!employee)throw new HttpError(404,'Employee not found','not_found');
 await assertEmployeeScope(db,user,'training.records.manage',b.employeeId);
 let details=b;
 if(b.callId){
  const row=await getCall(db,b.callId,{lock}),call=callView(row);
  if(!call.canNominate)throw new HttpError(409,'This training call is not accepting nominations','conflict');
  if(!(await db.query('SELECT 1 FROM training_call_recipients WHERE call_id=$1 AND employee_id=$2',[b.callId,b.employeeId])).rows.length)throw new HttpError(409,'This employee was not selected for the training call','conflict');
  if(employee.status!=='active')throw new HttpError(409,'Nominate an active employee','conflict');
  if(b.status!=='nominated')throw new HttpError(400,'New call participants must start as nominated','validation');
  if((await db.query('SELECT 1 FROM training_records WHERE call_id=$1 AND employee_id=$2',[b.callId,b.employeeId])).rows.length)throw new HttpError(409,'This employee has already been nominated for this call','conflict');
  details={...b,...Object.fromEntries(courseKeys.map(k=>[k,call[k]]))};
 }
 validateRecord(details);return details;
}
router.post('/records',manageRecords,validate(recordCreate),async(req,res,next)=>{try{await prepareRecord({query},req.user,req.body);next();}catch(err){next(err);}},approvalWrap(async(req,res)=>{
 const result=await withTransaction(async db=>{
  const b=await prepareRecord(db,req.user,req.body,true);
  let row;try{({rows:[row]}=await db.query(`INSERT INTO training_records(call_id,employee_id,title,provider,start_on,end_on,status,remarks,recorded_by_user_id)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,[b.callId??null,b.employeeId,b.title,b.provider,b.startOn,b.endOn,b.status,b.remarks,req.user.id]));}
  catch(err){if(err.code==='23505')throw new HttpError(409,'This employee has already been nominated for this call','conflict');throw err;}
  await audit(db,{actorId:req.user.id,action:'training_record.create',entityType:'training_record',entityId:row.id,details:b});return recordView(await getRecord(db,row.id));
 });res.status(201).json(result);
}));
async function prepareRecordUpdate(db,user,id,b,lock=false){
 const r=await getRecord(db,id,{lock});await assertEmployeeScope(db,user,'training.records.manage',r.employee_id);const old=recordView(r);assertVersion(old,b.version);
 if(old.callId!==null&&courseKeys.some(k=>b[k]!==undefined&&b[k]!==old[k]))throw new HttpError(409,'Call participant course details cannot be changed','conflict');
 if(old.callId!==null&&b.status==='nominated'&&!(await db.query('SELECT 1 FROM training_call_recipients WHERE call_id=$1 AND employee_id=$2',[old.callId,old.employeeId])).rows.length)throw new HttpError(409,'Select this employee in the training call before nominating them again','conflict');
 const data={...old,...b};validateRecord(data);return {old,data};
}
router.patch('/records/:id',manageRecords,validate(idParams,'params'),validate(recordUpdate),async(req,res,next)=>{try{await prepareRecordUpdate({query},req.user,req.params.id,req.body);next();}catch(err){next(err);}},approvalWrap(async(req,res)=>{
 const result=await withTransaction(async db=>{
  const {old,data:b}=await prepareRecordUpdate(db,req.user,req.params.id,req.body,true);
  await db.query(`UPDATE training_records SET title=$2,provider=$3,start_on=$4,end_on=$5,status=$6,remarks=$7,version=version+1 WHERE id=$1`,[old.id,b.title,b.provider,b.startOn,b.endOn,b.status,b.remarks]);
  await audit(db,{actorId:req.user.id,action:'training_record.update',entityType:'training_record',entityId:old.id,details:{changes:diffFields(old,b,[...courseKeys,'status','remarks'])}});return recordView(await getRecord(db,old.id));
 });res.json(result);
}));
export default router;
