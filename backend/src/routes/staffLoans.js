import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requirePermission } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { validate } from '../middleware/validate.js';
import { wrap as handle } from '../middleware/error.js';
import { pageSchema } from '../services/sql.js';
import { loanCreate,loanUpdate,loanListQuery,loanEmployeeQuery,listStaffLoans,listStaffLoanEmployees,readStaffLoan,listStaffLoanInstallments,createStaffLoan,updateStaffLoan } from '../services/staffLoans.js';
import { approvalWrap as wrap } from '../middleware/approval.js';
import { idParams } from '../services/hrSchemas.js';
import {
  assertStaffLoanConfiguration, staffLoanTypeCreate, staffLoanTypeUpdate,
  prepareStaffLoanTypeCreate, prepareStaffLoanTypeUpdate, readStaffLoanTypes,
  createStaffLoanType, updateStaffLoanType,
} from '../services/staffLoanTypes.js';

// Phase 2 registers drafts only. Independent loan approval, disbursement and
// repayment will use separate permissions and endpoints in later phases.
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
const manage=requirePermission('staff_loans.manage');
router.get('/employees',manage,requirePermission('employees.read'),validate(loanEmployeeQuery,'query'),handle(async(req,res)=>res.json(await listStaffLoanEmployees({query},req.user,req.query))));
router.get('/',validate(loanListQuery,'query'),handle(async(req,res)=>res.json(await listStaffLoans({query},req.user,req.query))));
router.get('/:id/installments',validate(idParams,'params'),validate(pageSchema,'query'),handle(async(req,res)=>res.json(await withTransaction(db=>listStaffLoanInstallments(db,req.user,req.params.id,req.query)))));
router.get('/:id',validate(idParams,'params'),handle(async(req,res)=>res.json(await readStaffLoan({query},req.user,req.params.id))));
router.post('/',manage,requirePermission('employees.read'),validate(loanCreate),handle(async(req,res)=>res.status(201).json(await withTransaction(db=>createStaffLoan(db,req.user,req.body)))));
router.patch('/:id',manage,requirePermission('employees.read'),validate(idParams,'params'),validate(loanUpdate),handle(async(req,res)=>res.json(await withTransaction(db=>updateStaffLoan(db,req.user,req.params.id,req.body)))));
export default router;
