import {scopeSql,assertEmployeeScope,coversEmployee} from '../services/accessScope.js';
import {assertRecordEmployeeScope} from '../services/employeeActivityScope.js';
import {approvalWrap as wrap} from '../middleware/approval.js';
import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';

import { requirePermission } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { validate } from '../middleware/validate.js';
import { idParams, leaveApproveBody, leaveBalanceChange, leaveHrBalanceQuery, leaveHrListQuery, leaveRejectBody } from '../services/hrSchemas.js';
import { pageOffset, pageResult } from '../services/sql.js';
import { companyDate } from '../services/attendance.js';
import { assertLeaveConfiguration, leaveTypeCreate, leaveTypeUpdate, prepareLeaveTypeCreate, prepareLeaveTypeUpdate, readLeaveTypes, createLeaveType, updateLeaveType } from '../services/leaveTypes.js';
import { balanceRows, changeBalance, decideLeaveRequest, REQUEST_COLUMNS, requestView } from '../services/leave.js';

// HR leave (spec 10, task 3.4), mounted at /api/leave-admin. Locked tablets get 423 (default-deny in requireHr).
const router = Router();
router.use(noStore, requirePermission('leave.read'));
router.use((req,res,next)=>['GET','HEAD'].includes(req.method)?next():requirePermission(/^\/types(?:\/\d+)?\/?$/.test(req.path)?'leave.types.manage':'leave.manage')(req,res,next));

// Company-wide leave policy is managed alongside the existing per-employee balances.
// Scope and validation run before enqueueing and again during approved execution.
function configure(req,res,next){
  try{assertLeaveConfiguration(req.user);next();}catch(err){next(err);}
}
router.get('/types',requirePermission('leave.types.manage'),configure,wrap(async(req,res)=>res.json(await readLeaveTypes({query}))));
router.post('/types',configure,validate(leaveTypeCreate),async(req,res,next)=>{
  try{await prepareLeaveTypeCreate({query},req.body);next();}catch(err){next(err);}
},wrap(async(req,res)=>res.status(201).json(await withTransaction(db=>createLeaveType(db,req.user,req.body)))));
router.patch('/types/:id',configure,validate(idParams,'params'),validate(leaveTypeUpdate),async(req,res,next)=>{
  try{await prepareLeaveTypeUpdate({query},req.params.id,req.body);next();}catch(err){next(err);}
},wrap(async(req,res)=>res.json(await withTransaction(db=>updateLeaveType(db,req.user,req.params.id,req.body)))));

// GET /requests?page&pageSize&status&year&employeeId&departmentId -> pending first, then newest
export async function readLeaveRequests(user, q) {
  const params = [], where = [scopeSql(user, 'leave.read', 'e', params)];
  const add = (sql, val) => { params.push(val); where.push(sql.replaceAll('?', `$${params.length}`)); };
  if (q.status) add('r.status = ?', q.status);
  if (q.employeeId) add('r.employee_id = ?', q.employeeId);
  if (q.departmentId) add('e.department_id = ?', q.departmentId);
  if (q.year) add('r.start_date BETWEEN make_date(?, 1, 1) AND make_date(?, 12, 31)', q.year);
  const WHERE = where.join(' AND '), n0 = params.length;
  const FROM = 'FROM leave_requests r JOIN leave_types t ON t.id = r.leave_type_id JOIN employees e ON e.id = r.employee_id JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN users reviewer ON reviewer.id=r.decided_by_user_id';
  const [{ rows }, { rows: [{ n }] }] = await Promise.all([
    query(`SELECT ${REQUEST_COLUMNS}, r.employee_id, e.department_id, e.employee_code, u.full_name, d.name AS department_name, reviewer.full_name AS reviewer_name ${FROM} WHERE ${WHERE}
            ORDER BY (r.status = 'pending') DESC, r.start_date DESC, r.id DESC LIMIT $${n0 + 1} OFFSET $${n0 + 2}`, [...params, q.pageSize, pageOffset(q)]),
    query(`SELECT count(*)::int AS n ${FROM} WHERE ${WHERE}`, params),
  ]);
  return pageResult(rows.map((r) => ({ ...requestView(r),canManage:coversEmployee(user,'leave.manage',r.employee_id,r.department_id), employeeId: Number(r.employee_id), employeeCode: r.employee_code, employeeName: r.full_name, departmentName: r.department_name, decidedBy: r.reviewer_name })), q, n);
}

router.get('/requests', validate(leaveHrListQuery, 'query'), wrap(async (req, res) => {
  res.json(await readLeaveRequests(req.user, req.query));
}));

const decide = (decision, schema) => [validate(idParams, 'params'), validate(schema), wrap(async (req, res) => {
  res.json(await withTransaction(async tx => {await tx.query('SELECT id FROM employees WHERE id=(SELECT employee_id FROM leave_requests WHERE id=$1) FOR SHARE',[req.params.id]);await assertRecordEmployeeScope(tx,req.user,'leave.manage','leave_requests',req.params.id);return decideLeaveRequest(tx, { id: req.params.id, userId: req.user.id, decision, remarks: req.body.remarks ?? null });}));
})];
router.post('/requests/:id/approve', ...decide('approved', leaveApproveBody)); // remarks optional
router.post('/requests/:id/reject', ...decide('rejected', leaveRejectBody));   // remarks required

// GET /balances?employeeId&year -> { year, items: one per leave type }
router.get('/balances', validate(leaveHrBalanceQuery, 'query'), wrap(async (req, res) => {
  const year = req.query.year ?? Number(companyDate().slice(0, 4));
  await assertEmployeeScope({query},req.user,'leave.read',req.query.employeeId);
  const {rows:[employee]}=await query('SELECT department_id FROM employees WHERE id=$1',[req.query.employeeId]);
  res.json({ year,canManage:coversEmployee(req.user,'leave.manage',req.query.employeeId,employee.department_id), items: await balanceRows({ query }, req.query.employeeId, year) });
}));

// POST /balances { employeeId, leaveTypeId, year, entitledDays?, adjustDays?, reason } -> the updated balance. Reason is mandatory and audited.
router.post('/balances', validate(leaveBalanceChange), wrap(async (req, res) => {
  res.json(await withTransaction((tx) => changeBalance(tx, { userId: req.user.id, ...req.body })));
}));

export default router;
