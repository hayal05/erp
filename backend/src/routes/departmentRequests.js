import express,{Router} from 'express';
import {query,withTransaction} from '../db/pool.js';
import {requireRole,requirePermission} from '../middleware/auth.js';
import {noStore} from '../middleware/noStore.js';
import {validate} from '../middleware/validate.js';
import {wrap,HttpError} from '../middleware/error.js';
import {idParams} from '../services/hrSchemas.js';
import {requestDepartmentQuery,requestTypeQuery,requestTypeCreate,requestTypeUpdate,
  listRequestDepartments,listRequestTypes,createRequestType,updateRequestType,
  ownRequestQuery,submitRequestBody,cancelOwnRequestBody,listOwnRequests,readOwnRequest,submitOwnRequest,cancelOwnRequest,
  incomingActionBody,rejectIncomingBody,listIncomingRequests,readIncomingRequest,processIncomingRequest,
  requestUnreadCounts,requestCommentBody,requestReadBody,requestAttachmentParams,markRequestRead,preflightRequestAttachment,
  addRequestComment,parseRequestAttachment,addRequestAttachment,downloadRequestAttachment} from '../services/departmentRequests.js';

import {createAttachmentStore} from '../services/attachmentStore.js';
import {MAX_ATTACHMENT_BASE64} from '../services/employeeAttachments.js';
export const requestAttachmentDeps={store:createAttachmentStore({namespace:'request-files'})};
const router=Router();
const snapshot=fn=>withTransaction(async db=>{await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return fn(db);});
// Everyone authenticated may browse the minimal request destination directory.
// None of these endpoints grants ordinary employees access to HR organization data.
router.use(noStore,requireRole(['employee','hr']));
router.get('/unread-count',wrap(async(req,res)=>res.json(await snapshot(db=>requestUnreadCounts(db,req.user)))));
router.get('/departments',validate(requestDepartmentQuery,'query'),wrap(async(req,res)=>
  res.json(await listRequestDepartments({query},req.user,req.query))));
router.get('/types',validate(requestTypeQuery,'query'),wrap(async(req,res)=>
  res.json(await listRequestTypes({query},req.user,req.query))));
const manage=requirePermission('requests.types.manage');
const write=fn=>wrap(async(req,res)=>{
  try{await fn(req,res);}catch(e){
    if(e.code==='23505'&&e.constraint==='department_request_types_name_key')
      throw new HttpError(409,'A request type with this name already exists in this department','conflict',{fields:{name:'Choose a unique request type name'}});
    throw e;
  }
});
router.post('/types',manage,validate(requestTypeCreate),write(async(req,res)=>
  res.status(201).json(await withTransaction(db=>createRequestType(db,req.user,req.body)))));
router.patch('/types/:id',manage,validate(idParams,'params'),validate(requestTypeUpdate),write(async(req,res)=>
  res.json(await withTransaction(db=>updateRequestType(db,req.user,req.params.id,req.body)))));
router.get('/',validate(ownRequestQuery,'query'),wrap(async(req,res)=>
  res.json(await snapshot(db=>listOwnRequests(db,req.user,req.query)))));
router.post('/',validate(submitRequestBody),wrap(async(req,res)=>
  res.status(201).json(await withTransaction(db=>submitOwnRequest(db,req.user,req.body)))));
// Incoming view is explicitly separated from the authenticated owner's view.
const readInbox=requirePermission('requests.inbox.read'),manageInbox=requirePermission('requests.inbox.manage');
router.get('/inbox',readInbox,validate(ownRequestQuery,'query'),wrap(async(req,res)=>
  res.json(await snapshot(db=>listIncomingRequests(db,req.user,req.query)))));
router.get('/inbox/:id',readInbox,validate(idParams,'params'),wrap(async(req,res)=>
  res.json(await snapshot(db=>readIncomingRequest(db,req.user,req.params.id)))));
for(const action of ['accept','reject','start','complete']){
  router.post('/inbox/:id/'+action,readInbox,manageInbox,validate(idParams,'params'),validate(action==='reject'?rejectIncomingBody:incomingActionBody),wrap(async(req,res)=>{
    try{res.json(await withTransaction(db=>processIncomingRequest(db,req.user,req.params.id,action,req.body)));}
    catch(e){
      if(['23514','40001','40P01'].includes(e.code))throw new HttpError(409,'Request conditions changed. Reload and review.','conflict');
      throw e;
    }
  }));
}
// Use fixed route families, not a caller-controlled view parameter. Upload
// authorization runs before reading the large JSON body, then under row lock.
for(const [view,prefix,read,write] of [['mine','/:id',[],[]],['inbox','/inbox/:id',[readInbox],[readInbox,manageInbox]]]){
  router.post(prefix+'/read',...read,validate(idParams,'params'),validate(requestReadBody),wrap(async(req,res)=>{
    await withTransaction(db=>markRequestRead(db,req.user,req.params.id,view,req.body.activityId));res.sendStatus(204);
  }));
  router.post(prefix+'/comments',...write,validate(idParams,'params'),validate(requestCommentBody),wrap(async(req,res)=>
    res.status(201).json(await withTransaction(db=>addRequestComment(db,req.user,req.params.id,view,req.body)))));
  router.get(prefix+'/attachments/:attachmentId/download',...read,validate(requestAttachmentParams,'params'),wrap(async(req,res)=>
    downloadRequestAttachment({query},req.user,req.params.id,view,req.params.attachmentId,requestAttachmentDeps.store,res)));
  router.post(prefix+'/attachments',...write,validate(idParams,'params'),wrap(async(req,res,next)=>{
    await preflightRequestAttachment({query},req.user,req.params.id,view);next();
  }),express.json({limit:MAX_ATTACHMENT_BASE64+4096}),wrap(async(req,res)=>{
    const file=parseRequestAttachment(req.body),store=requestAttachmentDeps.store;let storageId;
    try{
      // Upload outside the transaction so a slow file provider does not hold
      // a database connection or block status handling. Recheck under lock.
      storageId=await store.upload(file);
      const saved=await withTransaction(db=>addRequestAttachment(db,req.user,req.params.id,view,file,storageId));
      storageId=null;res.status(201).json(saved);
    }catch(e){
      if(storageId)await store.delete(storageId).catch(()=>{});
      throw e;
    }
  }));
}
router.get('/:id',validate(idParams,'params'),wrap(async(req,res)=>
  res.json(await snapshot(db=>readOwnRequest(db,req.user,req.params.id)))));
router.post('/:id/cancel',validate(idParams,'params'),validate(cancelOwnRequestBody),wrap(async(req,res)=>
  res.json(await withTransaction(db=>cancelOwnRequest(db,req.user,req.params.id,req.body)))));
export default router;
