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
import { callSchema,callUpdate,recordCreate,recordUpdate,CALL_STATUSES,RECORD_STATUSES,validateCall,validateRecord,getCall,getRecord,callView,recordView,listCalls,listRecords } from '../services/training.js';

const router=Router();router.use(noStore,requireAuth);
const search=v.string({max:100}),recordQuery={...pageSchema,search,status:v.enum({values:RECORD_STATUSES}),callId:v.int({min:1}),employeeId:v.int({min:1})};
const callsQuery={...pageSchema,search,status:v.enum({values:CALL_STATUSES})};
const read=requirePermission('training.admin_read'),manageCalls=requirePermission('training.calls.manage'),manageRecords=requirePermission('training.records.manage');
function unrestricted(req,res,next){if(permissionScope(req.user,'training.calls.manage')!==null)return next(new HttpError(403,'Training call configuration requires All employees scope','forbidden'));next();}
const readTx=fn=>withTransaction(async db=>{await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return fn(db);});
router.get('/calls',read,validate(callsQuery,'query'),wrap(async(req,res)=>res.json(await readTx(db=>listCalls(db,req.user,req.query)))));
router.get('/records',read,validate(recordQuery,'query'),wrap(async(req,res)=>res.json(await readTx(db=>listRecords(db,req.user,req.query)))));
router.get('/my-calls',requireEmployee,validate(callsQuery,'query'),wrap(async(req,res)=>res.json(await readTx(db=>listCalls(db,req.user,req.query,true)))));
router.get('/my-records',requireEmployee,validate({...pageSchema,search,status:v.enum({values:RECORD_STATUSES})},'query'),wrap(async(req,res)=>res.json(await readTx(db=>listRecords(db,req.user,req.query,true)))));
function validatePosting(req,res,next){try{validateCall(req.body);next();}catch(err){next(err);}}
router.post('/calls',manageCalls,unrestricted,validate(callSchema),validatePosting,approvalWrap(async(req,res)=>{
 const b=req.body,result=await withTransaction(async db=>{
  const {rows:[row]}=await db.query(`INSERT INTO training_calls(title,provider,description,start_on,end_on,nomination_deadline,status,published_at,created_by_user_id)
  VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7='open' THEN now() ELSE NULL END,$8) RETURNING *,start_on::text AS start_on,end_on::text AS end_on,nomination_deadline::text AS nomination_deadline`,[b.title,b.provider,b.description,b.startOn,b.endOn,b.nominationDeadline,b.status,req.user.id]);
  await audit(db,{actorId:req.user.id,action:'training_call.create',entityType:'training_call',entityId:row.id,details:b});return callView(row);
 });res.status(201).json(result);
}));
function assertVersion(before,version){if(before.version!==version)throw new HttpError(409,'This record changed. Reopen it before saving.','conflict');}
const courseKeys=['title','provider','startOn','endOn'];
async function checkCallUpdate(db,id,b,lock=false){
 const row=await getCall(db,id,{lock}),old=callView(row);assertVersion(old,b.version);
 if(row.published_at&&b.status==='draft')throw new HttpError(409,'Published calls cannot return to draft','conflict');
 if(courseKeys.some(k=>old[k]!==b[k])&&(await db.query('SELECT 1 FROM training_records WHERE call_id=$1 LIMIT 1',[id])).rows.length)throw new HttpError(409,'Course title, provider and dates cannot change after participants are nominated. Create a new call instead.','conflict');
 return old;
}
router.put('/calls/:id',manageCalls,unrestricted,validate(idParams,'params'),validate(callUpdate),validatePosting,async(req,res,next)=>{try{await checkCallUpdate({query},req.params.id,req.body);next();}catch(err){next(err);}},approvalWrap(async(req,res)=>{
 const b=req.body,result=await withTransaction(async db=>{
  const old=await checkCallUpdate(db,req.params.id,b,true);
  const {rows:[row]}=await db.query(`UPDATE training_calls SET title=$2,provider=$3,description=$4,start_on=$5,end_on=$6,nomination_deadline=$7,status=$8,
  published_at=CASE WHEN $8='open' THEN COALESCE(published_at,now()) ELSE published_at END,version=version+1 WHERE id=$1 RETURNING *,start_on::text AS start_on,end_on::text AS end_on,nomination_deadline::text AS nomination_deadline`,[req.params.id,b.title,b.provider,b.description,b.startOn,b.endOn,b.nominationDeadline,b.status]);
  await audit(db,{actorId:req.user.id,action:'training_call.update',entityType:'training_call',entityId:row.id,details:{changes:diffFields(old,b,Object.keys(callSchema))}});return callView(row);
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
