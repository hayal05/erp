import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requirePermission } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { validate } from '../middleware/validate.js';
import { approvalWrap as wrap } from '../middleware/approval.js';
import { idParams } from '../services/hrSchemas.js';
import { assertPerDiemRateConfiguration,perDiemRateQuery,perDiemRateCreate,perDiemRateUpdate,
  readPerDiemRates,preparePerDiemRateCreate,preparePerDiemRateUpdate,createPerDiemRate,updatePerDiemRate } from '../services/perDiemRates.js';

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
export default router;
