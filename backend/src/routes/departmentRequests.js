import {Router} from 'express';
import {query,withTransaction} from '../db/pool.js';
import {requireRole,requirePermission} from '../middleware/auth.js';
import {noStore} from '../middleware/noStore.js';
import {validate} from '../middleware/validate.js';
import {wrap,HttpError} from '../middleware/error.js';
import {idParams} from '../services/hrSchemas.js';
import {requestDepartmentQuery,requestTypeQuery,requestTypeCreate,requestTypeUpdate,
  listRequestDepartments,listRequestTypes,createRequestType,updateRequestType,
  ownRequestQuery,submitRequestBody,cancelOwnRequestBody,listOwnRequests,readOwnRequest,submitOwnRequest,cancelOwnRequest,
  incomingActionBody,rejectIncomingBody,listIncomingRequests,readIncomingRequest,processIncomingRequest} from '../services/departmentRequests.js';

const router=Router();
// Everyone authenticated may browse the minimal request destination directory.
// None of these endpoints grants ordinary employees access to HR organization data.
router.use(noStore,requireRole(['employee','hr']));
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
  res.json(await listOwnRequests({query},req.user,req.query))));
router.post('/',validate(submitRequestBody),wrap(async(req,res)=>
  res.status(201).json(await withTransaction(db=>submitOwnRequest(db,req.user,req.body)))));
// Incoming view is explicitly separated from the authenticated owner's view.
const readInbox=requirePermission('requests.inbox.read'),manageInbox=requirePermission('requests.inbox.manage');
router.get('/inbox',readInbox,validate(ownRequestQuery,'query'),wrap(async(req,res)=>
  res.json(await listIncomingRequests({query},req.user,req.query))));
router.get('/inbox/:id',readInbox,validate(idParams,'params'),wrap(async(req,res)=>
  res.json(await readIncomingRequest({query},req.user,req.params.id))));
for(const action of ['accept','reject','start','complete']){
  router.post('/inbox/:id/'+action,readInbox,manageInbox,validate(idParams,'params'),validate(action==='reject'?rejectIncomingBody:incomingActionBody),wrap(async(req,res)=>{
    try{res.json(await withTransaction(db=>processIncomingRequest(db,req.user,req.params.id,action,req.body)));}
    catch(e){
      if(['23514','40001','40P01'].includes(e.code))throw new HttpError(409,'Request conditions changed. Reload and review.','conflict');
      throw e;
    }
  }));
}
router.get('/:id',validate(idParams,'params'),wrap(async(req,res)=>
  res.json(await readOwnRequest({query},req.user,req.params.id))));
router.post('/:id/cancel',validate(idParams,'params'),validate(cancelOwnRequestBody),wrap(async(req,res)=>
  res.json(await withTransaction(db=>cancelOwnRequest(db,req.user,req.params.id,req.body)))));
export default router;
