import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requirePermission } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { validate } from '../middleware/validate.js';
import { approvalWrap as wrap } from '../middleware/approval.js';
import { idParams } from '../services/hrSchemas.js';
import {
  assertStaffLoanConfiguration, staffLoanTypeCreate, staffLoanTypeUpdate,
  prepareStaffLoanTypeCreate, prepareStaffLoanTypeUpdate, readStaffLoanTypes,
  createStaffLoanType, updateStaffLoanType,
} from '../services/staffLoanTypes.js';

// Phase 1 exposes type configuration only. No employee loan mutations or
// financial transactions are reachable via HTTP until their workflow is built.
const router=Router();
router.use(noStore,requirePermission('staff_loans.read'));
function configure(req,res,next){
  try{assertStaffLoanConfiguration(req.user);next();}catch(err){next(err);}
}
router.get('/types',wrap(async(req,res)=>res.json(await readStaffLoanTypes({query},req.user))));
router.post('/types',configure,validate(staffLoanTypeCreate),async(req,res,next)=>{
  try{await prepareStaffLoanTypeCreate({query},req.body);next();}catch(err){next(err);}
},wrap(async(req,res)=>res.status(201).json(await withTransaction(db=>createStaffLoanType(db,req.user,req.body)))));
router.patch('/types/:id',configure,validate(idParams,'params'),validate(staffLoanTypeUpdate),async(req,res,next)=>{
  try{await prepareStaffLoanTypeUpdate({query},req.params.id,req.body);next();}catch(err){next(err);}
},wrap(async(req,res)=>res.json(await withTransaction(db=>updateStaffLoanType(db,req.user,req.params.id,req.body)))));
export default router;
