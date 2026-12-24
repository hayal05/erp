import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requirePermission } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { validate } from '../middleware/validate.js';
import { approvalWrap as wrap } from '../middleware/approval.js';
import { wrap as handle,HttpError } from '../middleware/error.js';
import { idParams } from '../services/hrSchemas.js';
import { assertPerDiemRateConfiguration,perDiemRateQuery,perDiemRateCreate,perDiemRateUpdate,
  readPerDiemRates,preparePerDiemRateCreate,preparePerDiemRateUpdate,createPerDiemRate,updatePerDiemRate } from '../services/perDiemRates.js';
import {perDiemCreate,perDiemUpdate,perDiemCancel,perDiemReview,perDiemReject,perDiemAdvance,perDiemReconcile,perDiemSettle,reconcilePerDiemRequest,settlePerDiemRequest,transitionPerDiemRequest,perDiemListQuery,perDiemEmployeeQuery,listPerDiemRequests,listPerDiemEmployees,readPerDiemRequest,createPerDiemRequest,updatePerDiemRequest,cancelPerDiemRequest} from '../services/perDiemRequests.js';

const router=Router();
router.use(noStore,requirePermission('per_diem.read'));
function configure(req,res,next){try{assertPerDiemRateConfiguration(req.user);next();}catch(err){next(err);}}
router.get('/rates',validate(perDiemRateQuery,'query'),wrap(async(req,res)=>res.json(await readPerDiemRates({query},req.user,req.query))));
router.post('/rates',configure,validate(perDiemRateCreate),async(req,res,next)=>{
  try{await preparePerDiemRateCreate({query},req.body);next();}catch(err){next(err);}
},wrap(async(req,res)=>res.status(201).json(await withTransaction(db=>createPerDiemRate(db,req.user,req.body)))));
router.patch('/rates/:id',configure,validate(idParams,'params'),validate(perDiemRateUpdate),async(req,res,next)=>{
  try{await preparePerDiemRateUpdate({query},req.params.id,req.body);next();}catch(err){next(err);}
},wrap(async(req,res)=>res.json(await withTransaction(db=>updatePerDiemRate(db,req.user,req.params.id,req.body)))));
const manage=requirePermission('per_diem.manage'),employeeRead=requirePermission('employees.read');
router.get('/employees',manage,employeeRead,validate(perDiemEmployeeQuery,'query'),handle(async(req,res)=>res.json(await listPerDiemEmployees({query},req.user,req.query))));
router.get('/',validate(perDiemListQuery,'query'),handle(async(req,res)=>res.json(await listPerDiemRequests({query},req.user,req.query))));
router.get('/:id',validate(idParams,'params'),handle(async(req,res)=>res.json(await readPerDiemRequest({query},req.user,req.params.id))));
// All lifecycle writes lock the request and commit with their audit records.
const draftWrite=fn=>handle(async(req,res)=>{
  try{await fn(req,res);}catch(err){
    if(['23514','23505','40001','40P01'].includes(err.code))throw new HttpError(409,'Per diem conditions changed. Reload and review.','conflict');
    throw err;
  }
});
router.post('/',manage,employeeRead,validate(perDiemCreate),draftWrite(async(req,res)=>res.status(201).json(await withTransaction(db=>createPerDiemRequest(db,req.user,req.body)))));
router.patch('/:id',manage,employeeRead,validate(idParams,'params'),validate(perDiemUpdate),draftWrite(async(req,res)=>res.json(await withTransaction(db=>updatePerDiemRequest(db,req.user,req.params.id,req.body)))));
router.post('/:id/cancel',manage,employeeRead,validate(idParams,'params'),validate(perDiemCancel),draftWrite(async(req,res)=>res.json(await withTransaction(db=>cancelPerDiemRequest(db,req.user,req.params.id,req.body)))));
for(const [action,permission,schema] of [
  ['submit','per_diem.manage',perDiemReview],
  ['approve','per_diem.approve',perDiemReview],
  ['reject','per_diem.approve',perDiemReject],
  ['pay','per_diem.pay',perDiemAdvance],
]){
  router.post('/:id/'+action,requirePermission(permission),...(action==='submit'?[employeeRead]:[]),validate(idParams,'params'),validate(schema),
    draftWrite(async(req,res)=>res.json(await withTransaction(db=>transitionPerDiemRequest(db,req.user,req.params.id,action,req.body)))));
}
for(const [action,schema,handler] of [['reconcile',perDiemReconcile,reconcilePerDiemRequest],['settle',perDiemSettle,settlePerDiemRequest]]){
  router.post('/:id/'+action,requirePermission('per_diem.settle'),validate(idParams,'params'),validate(schema),
    draftWrite(async(req,res)=>res.json(await withTransaction(db=>handler(db,req.user,req.params.id,req.body)))));
}
export default router;
