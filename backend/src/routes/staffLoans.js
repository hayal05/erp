import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requirePermission } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { validate } from '../middleware/validate.js';
import { wrap as handle,HttpError } from '../middleware/error.js';
import { v } from '../middleware/validate.js';
import { pageSchema } from '../services/sql.js';
import { loanCreate,loanUpdate,loanTransition,loanReason,loanDisbursement,transitionStaffLoan,loanListQuery,loanEmployeeQuery,listStaffLoans,listStaffLoanEmployees,readStaffLoan,listStaffLoanInstallments,listStaffLoanRepayments,createStaffLoan,updateStaffLoan,loanRepayment,loanReschedule,repayStaffLoan,prepareLoanAdjustment,adjustStaffLoan,listStaffLoanAdjustments } from '../services/staffLoans.js';
import { approvalWrap as wrap } from '../middleware/approval.js';
import { idParams } from '../services/hrSchemas.js';
import {
  assertStaffLoanConfiguration, staffLoanTypeCreate, staffLoanTypeUpdate,
  prepareStaffLoanTypeCreate, prepareStaffLoanTypeUpdate, readStaffLoanTypes,
  createStaffLoanType, updateStaffLoanType,
} from '../services/staffLoanTypes.js';

// Draft registration, independent loan approval and recording confirmed disbursement.
// Paid payroll posts the financial ledger; this router exposes repayment history.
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
router.get('/:id/installments',validate(idParams,'params'),validate({...pageSchema,scheduleVersion:v.int({min:1,max:2147483647})},'query'),handle(async(req,res)=>res.json(await withTransaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  return listStaffLoanInstallments(db,req.user,req.params.id,req.query);
}))));
router.get('/:id/adjustments',validate(idParams,'params'),validate(pageSchema,'query'),handle(async(req,res)=>res.json(await withTransaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  return listStaffLoanAdjustments(db,req.user,req.params.id,req.query);
}))));
router.get('/:id/repayments',validate(idParams,'params'),validate(pageSchema,'query'),handle(async(req,res)=>res.json(await withTransaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  return listStaffLoanRepayments(db,req.user,req.params.id,req.query);
}))));
router.get('/:id',validate(idParams,'params'),handle(async(req,res)=>res.json(await withTransaction(async db=>{await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return readStaffLoan(db,req.user,req.params.id);}))));
router.post('/',manage,requirePermission('employees.read'),validate(loanCreate),handle(async(req,res)=>res.status(201).json(await withTransaction(db=>createStaffLoan(db,req.user,req.body)))));
router.patch('/:id',manage,requirePermission('employees.read'),validate(idParams,'params'),validate(loanUpdate),handle(async(req,res)=>res.json(await withTransaction(db=>updateStaffLoan(db,req.user,req.params.id,req.body)))));
for(const [action,schema] of [['submit',loanTransition],['approve',loanTransition],['reject',loanReason],['cancel',loanReason],['disburse',loanDisbursement]]){
  router.post('/:id/'+action,validate(idParams,'params'),validate(schema),handle(async(req,res)=>{
    try{res.json(await withTransaction(db=>transitionStaffLoan(db,req.user,req.params.id,action,req.body)));}
    catch(err){
      if(['23514','23505','40001','40P01'].includes(err.code))throw new HttpError(409,'Loan conditions changed or no longer permit this action. Reload and review the loan.','conflict');
      throw err;
    }
  }));
}
// Confirmed receipts follow the independent recorder rule, like disbursement.
router.post('/:id/repay',requirePermission('staff_loans.repay'),validate(idParams,'params'),validate(loanRepayment),handle(async(req,res)=>{
  try{res.json(await withTransaction(db=>repayStaffLoan(db,req.user,req.params.id,req.body)));}
  catch(err){
    if(['23514','23505','40001','40P01'].includes(err.code))throw new HttpError(409,'Repayment conflicts with the loan balance, reserved payroll or an existing receipt. Reload and review.','conflict');
    throw err;
  }
}));
// Non-admin changes to repayment terms use the established independent HR
// approval queue. Validate before nomination and again in the application transaction.
for(const [action,schema] of [['pause',loanReason],['resume',loanReason],['reschedule',loanReschedule]]){
  router.post('/:id/'+action,requirePermission('staff_loans.adjust'),validate(idParams,'params'),validate(schema),async(req,res,next)=>{
    try{await prepareLoanAdjustment({query},req.user,req.params.id,action,req.body);next();}catch(err){next(err);}
  },wrap(async(req,res)=>{
    try{res.json(await withTransaction(db=>adjustStaffLoan(db,req.user,req.params.id,action,req.body)));}
    catch(err){
      if(['23514','23505','40001','40P01'].includes(err.code))throw new HttpError(409,'Loan adjustment conditions changed. Reload and review the loan.','conflict');
      throw err;
    }
  }));
}
export default router;
