import {scopeSql,employeeParamScope,permissionScope,coversEmployee,assertDepartmentScope,assertEmployeeScope} from '../services/accessScope.js';
import {hasPermission} from '../services/permissions.js';
import {config} from '../config.js';
import {approvalWrap as wrap} from '../middleware/approval.js';
import {protectPrivilegedAccount,accountConflict} from '../services/accountSafeguards.js';
import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../middleware/error.js';
import { requirePermission } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { validate, v } from '../middleware/validate.js';
import { audit, diffFields } from '../services/audit.js';
import { hashPassword, passwordProblem } from '../services/password.js';
import { likePattern, pageOffset, pageResult, pageSchema, setClause } from '../services/sql.js';
import { translateDbError, validationError } from '../services/dbErrors.js';
import { loadAssignablePosition, positionSalary, toPosition } from '../services/positions.js';
import { jobGradePay } from '../services/jobGrades.js';
import {companyDate} from '../services/attendance.js';
import { saveSalaryProfile, loadSalaryProfile } from '../services/salaryProfiles.js';
import { PERSONAL_DATA_COLUMNS, PERSONAL_DATA_SELECT, isPersonalDataField, personalDataForWrite, toPersonalData } from '../services/employeePersonalData.js';
import { progressBody, progressQuery, prepareEmployeeProgress, recordEmployeeProgress, readEmployeeProgress } from '../services/employeeProgress.js';
import { employeeCreate, employeeListQuery, employeeUpdate, idParams, reasonBody, probationProblem } from '../services/hrSchemas.js';

// Employees are never hard-deleted (attendance, leave and payroll history point at them):
// there is deliberately no DELETE route. Deactivate instead; that also blocks their login.
const router = Router();
router.use(noStore, requirePermission('employees.read'));
router.param('id',employeeParamScope({query}));
router.use((req,res,next)=>{
 if(['GET','HEAD'].includes(req.method))return next();
 const permission=/^\/\d+\/progress\/?$/.test(req.path)?'employees.progress.manage'
  :/^\/\d+\/(activate|deactivate|suspend|terminate|resign)\/?$/.test(req.path)?'employees.status.manage':'employees.manage';
 return requirePermission(permission)(req,res,next);
});
// Select the exact assignment permission for this workflow, never a union of write scopes.
const assignmentScope=v.enum({values:['employees.manage','employees.progress.manage']});
const assignmentPermission=req=>req.query.scope??'employees.manage';
const requireAssignmentPermission=(req,res,next)=>requirePermission(assignmentPermission(req))(req,res,next);

const FROM = `FROM employees e
  JOIN users u ON u.id = e.user_id
  LEFT JOIN departments d ON d.id = e.department_id
  JOIN shifts s ON s.id = e.shift_id
  LEFT JOIN positions p ON p.id = e.position_id
  LEFT JOIN position_job_grades g ON g.id = e.job_grade_id`;
const COLUMNS = `e.id, e.employee_code, e.user_id, u.full_name, u.username, u.email, e.phone, e.department_id,
  d.name AS department_name, e.position_id, p.name AS position_name, e.job_grade_id, g.name AS job_grade_name, e.job_title, to_char(e.start_date, 'YYYY-MM-DD') AS start_date,
  e.gender, to_char(e.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, e.field_of_study,
  e.employment_type, e.probation_days, e.status, e.inactive_kind, e.shift_id, s.name AS shift_name, e.created_at`;

const optId = (x) => (x == null ? null : Number(x));
const toEmployee = (r) => ({
  id: Number(r.id), employeeCode: r.employee_code, userId: Number(r.user_id),
  gender:r.gender, dateOfBirth:r.date_of_birth, fieldOfStudy:r.field_of_study,
  fullName: r.full_name, username: r.username, email: r.email, phone: r.phone,
  departmentId: optId(r.department_id), departmentName: r.department_name,
  positionId: optId(r.position_id), positionName: r.position_name ?? null, jobTitle: r.job_title,
  jobGradeId: optId(r.job_grade_id), jobGradeName: r.job_grade_name ?? null,
  startDate: r.start_date, employmentType: r.employment_type, probationDays: r.probation_days ?? null, status: r.status, inactiveKind: r.inactive_kind ?? null,
  shiftId: Number(r.shift_id), shiftName: r.shift_name, createdAt: r.created_at,
});
async function findEmployee(db, id) {
  const { rows: [r] } = await db.query(`SELECT ${COLUMNS}, ${PERSONAL_DATA_SELECT} ${FROM} WHERE e.id = $1`, [id]);
  return r ? { ...toEmployee(r), ...toPersonalData(r) } : null;
}
const notFound = () => new HttpError(404, 'Employee not found', 'not_found');

export async function readEmployeeDirectory(user, q) {
  const params = [];
  const where = [scopeSql(user,'employees.read','e',params)];
  if(q.scope){if(!hasPermission(user,q.scope))throw new HttpError(403,'This activity is not allowed','forbidden');where.push(scopeSql(user,q.scope,'e',params));}
  if (q.search) {
    params.push(likePattern(q.search));
    const n = `$${params.length}`;
    where.push(`(u.full_name ILIKE ${n} ESCAPE '\\' OR u.username ILIKE ${n} ESCAPE '\\' OR u.email ILIKE ${n} ESCAPE '\\' OR e.employee_code ILIKE ${n} ESCAPE '\\')`);
  }
  for (const [value, column] of [[q.status, 'e.status'], [q.inactiveKind, 'e.inactive_kind'], [q.departmentId, 'e.department_id'], [q.shiftId, 'e.shift_id']]) {
    if (value === undefined) continue;
    params.push(value);
    where.push(`${column} = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ rows }, { rows: [{ n: total }] }] = await Promise.all([
    query(`SELECT ${COLUMNS} ${FROM} ${whereSql}
           ORDER BY lower(u.full_name), e.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, q.pageSize, pageOffset(q)]),
    query(`SELECT count(*)::int AS n FROM employees e JOIN users u ON u.id = e.user_id ${whereSql}`, params),
  ]);
  return pageResult(rows.map(r=>({...toEmployee(r),canManage:coversEmployee(user,'employees.manage',r.id,r.department_id),canManageStatus:coversEmployee(user,'employees.status.manage',r.id,r.department_id),canReadSalary:coversEmployee(user,'payroll.read',r.id,r.department_id)})), q, total);
}

router.get('/', validate(employeeListQuery, 'query'), wrap(async (req, res) => {
  res.json(await readEmployeeDirectory(req.user, req.query));
}));

router.get('/progress', requirePermission('employees.progress.read'), validate(progressQuery,'query'), wrap(async(req,res)=>{
  res.json(await readEmployeeProgress({query},req.user,req.query));
}));

router.get('/lookups',validate({scope:assignmentScope},'query'),wrap(async(req,res)=>{
 if(req.query.scope&&!hasPermission(req.user,assignmentPermission(req)))throw new HttpError(403,'This activity is not allowed','forbidden');
 const args=[],condition=scopeSql(req.user,'employees.read','e',args);
 const {rows:departments}=permissionScope(req.user,'employees.read')===null?await query('SELECT id,name FROM departments ORDER BY name'):await query(`SELECT DISTINCT d.id,d.name FROM departments d JOIN employees e ON e.department_id=d.id WHERE ${condition} ORDER BY d.name`,args);
 const {rows:shifts}=await query('SELECT id,name FROM shifts ORDER BY name');
 const manageScope=permissionScope(req.user,assignmentPermission(req));
 const {rows:writeDepartments}=manageScope===null?await query('SELECT id,name FROM departments ORDER BY name'):await query('SELECT id,name FROM departments WHERE id=ANY($1::bigint[]) OR id IN (SELECT department_id FROM employees WHERE id=ANY($2::bigint[])) ORDER BY name',[manageScope.departmentIds,manageScope.employeeIds]);
 res.json({departments:departments.map(r=>({...r,id:Number(r.id)})),writeDepartments:writeDepartments.map(r=>({...r,id:Number(r.id)})),canCreate:manageScope===null||manageScope.departmentIds.length>0,createDepartmentIds:manageScope?.departmentIds??null,shifts:shifts.map(r=>({...r,id:Number(r.id)}))});
}));
// Assignment lookups do not grant access to organization-wide administration.
router.get('/positions',validate({departmentId:v.int({required:true,min:1}),search:v.string({max:100}),scope:assignmentScope},'query'),requireAssignmentPermission,wrap(async(req,res)=>{
 const departmentId=Number(req.query.departmentId);
 if(!Number.isSafeInteger(departmentId)||departmentId<1)throw new HttpError(400,'Choose a department','validation');
 const scope=permissionScope(req.user,assignmentPermission(req));
 if(scope!==null&&!scope.departmentIds.includes(departmentId)){
  const {rows}=await query('SELECT 1 FROM employees WHERE id=ANY($1::bigint[]) AND department_id=$2 LIMIT 1',[scope.employeeIds,departmentId]);
  if(!rows.length)assertDepartmentScope(req.user,assignmentPermission(req),departmentId);
 }
 const args=[departmentId];
 let where='department_id=$1';
 if(req.query.search){args.push(likePattern(req.query.search));where+=" AND name ILIKE $2 ESCAPE '\\'";}
 const {rows}=await query(`SELECT * FROM positions WHERE ${where} ORDER BY lower(name),id LIMIT 100`,args);
 const {rows:[count]}=await query(`SELECT count(*)::int AS total FROM positions WHERE ${where}`,args);
 res.json({items:rows.map(toPosition),total:count.total});
}));
router.get('/:id/salary-preview',validate({scope:assignmentScope},'query'),requireAssignmentPermission,wrap(async(req,res)=>{
 await assertEmployeeScope({query},req.user,assignmentPermission(req),req.params.id);
 res.json(await loadSalaryProfile({query},req.params.id));
}));
router.get('/:id', validate(idParams, 'params'), wrap(async (req, res) => {
  const employee = await findEmployee({ query }, req.params.id);
  if (!employee) throw notFound();
  const canManage = coversEmployee(req.user, 'employees.manage', employee.id, employee.departmentId);
  res.json(canManage ? employee : Object.fromEntries(Object.entries(employee).filter(([key]) => !isPersonalDataField(key))));
}));

// Administrative profile is read-only; position history is paged in the same snapshot.
export function readEmployeeProfile(user, employeeId, pagination) {
 return withTransaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await assertEmployeeScope(db, user, 'employees.read', employeeId);
  const {rows:[r]}=await db.query(`SELECT ${COLUMNS},${PERSONAL_DATA_SELECT},e.experience_summary,COALESCE((SELECT ph.version FROM employee_profile_photos ph WHERE ph.employee_id=e.id),0) AS photo_version,
   to_char(now() AT TIME ZONE $2,'YYYY-MM-DD') AS today ${FROM} WHERE e.id=$1`,[employeeId,config.company.timezone]);
  if(!r)throw notFound();
  const {rows}=await db.query(`SELECT id,department_name AS department,position_name AS position,
   to_char(recorded_at AT TIME ZONE $4,'YYYY-MM-DD') AS "recordedOn",is_baseline AS baseline
   FROM employee_position_history WHERE employee_id=$1 ORDER BY recorded_at DESC,id DESC LIMIT $2 OFFSET $3`,[employeeId,pagination.pageSize,pageOffset(pagination),config.company.timezone]);
  const {rows:[count]}=await db.query('SELECT count(*)::int AS total FROM employee_position_history WHERE employee_id=$1',[employeeId]);
  const canManage=coversEmployee(user,'employees.manage',r.id,r.department_id);
  return {...toEmployee(r),...(canManage?toPersonalData(r):{}),canManage,canManagePhoto:coversEmployee(user,'employees.photos.manage',r.id,r.department_id),photoVersion:r.photo_version,experienceSummary:r.experience_summary,today:r.today,
   positionHistory:pageResult(rows.map(row=>({...row,id:Number(row.id)})),pagination,count.total)};
 });
}
router.get('/:id/profile',validate(idParams,'params'),validate(pageSchema,'query'),wrap(async(req,res)=>{
 res.json(await readEmployeeProfile(req.user, req.params.id, req.query));
}));

const requireSuppliedPersonalDetails=(req,res,next)=>{
  const fields={};
  for(const key of ['gender','dateOfBirth','fieldOfStudy']){
    if(Object.hasOwn(req.body??{},key) && (req.body[key]==null || (typeof req.body[key]==='string'&&!req.body[key].trim())))fields[key]='Required';
  }
  if(Object.keys(fields).length)return next(validationError(fields));
  next();
};
const validateBirthDate=(req,res,next)=>{
  const date=req.body.dateOfBirth;
  if(date && (date<'0001-01-01'||date>companyDate()))return next(validationError({dateOfBirth:'Choose a valid birth date on or before today'}));
  next();
};

const validateProbationCreate = (req, res, next) => {
  const problem = probationProblem(req.body);
  if (problem) return next(validationError({ probationDays: problem }));
  next();
};

// Validate before queuing an HR approval. Repeat against the locked employee
// snapshot when applying the write, since type or duration may change concurrently.
const validateProbationPatch = async (req, res, next) => {
  try {
    if (!Object.hasOwn(req.body, 'employmentType') && !Object.hasOwn(req.body, 'probationDays')) return next();
    await assertEmployeeScope({query},req.user,'employees.manage',req.params.id);
    const {rows:[row]} = await query('SELECT employment_type, probation_days FROM employees WHERE id=$1',[req.params.id]);
    if (!row) throw notFound();
    const problem = probationProblem(req.body, {employmentType:row.employment_type});
    if (problem) throw validationError({probationDays:problem});
    if (row.probation_days != null && (req.body.employmentType ?? row.employment_type) !== 'intern') req.body.probationDays = null;
    next();
  } catch (err) { next(err); }
};

// Creates the login (users row, role 'employee') and the employee record together.
router.post('/', requireSuppliedPersonalDetails, validate(employeeCreate), validateBirthDate, validateProbationCreate, wrap(async (req, res) => {
  const b = {...req.body,username:req.body.username.toLowerCase()};
  const problem = passwordProblem(b.password);
  if (problem) throw validationError({ password: problem });
  const hash = await hashPassword(b.password); // slow on purpose; done before the transaction opens

  const created = await withTransaction(async (db) => {
    // A position always applies on create: its name becomes the job title and its salary package becomes the employee's
    // salary profile, in this same transaction (any failure rolls back the login, the employee and the salary together).
    // Salary figures in the request are never read (not in the schema).
    const position = b.positionId != null ? await loadAssignablePosition(db, b.positionId, b.departmentId ?? null) : null;
    const pay = await jobGradePay(db, position, b.jobGradeId);
    let shiftId = b.shiftId;
    if (shiftId == null) {
      const { rows: [first] } = await db.query('SELECT id FROM shifts ORDER BY id LIMIT 1');
      if (!first) throw validationError({ shiftId: 'Create a shift first' });
      shiftId = first.id;
    }
    const { rows: [user] } = await db.query(
      `INSERT INTO users (email, full_name, password_hash, role, must_change_password, username) VALUES ($1, $2, $3, 'employee', true, $4) RETURNING id`,
      [b.email??null, b.fullName, hash,b.username]);
    const { rows: [emp] } = await db.query(
      `INSERT INTO employees (employee_code, user_id, phone, department_id, position_id, job_title, start_date, employment_type, shift_id, gender, date_of_birth, field_of_study, job_grade_id, probation_days)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [b.employeeCode, user.id, b.phone ?? null, b.departmentId ?? null, position?.id ?? null, position ? position.name : b.jobTitle ?? null,
        b.startDate, b.employmentType, shiftId, b.gender??null, b.dateOfBirth??null, b.fieldOfStudy??null, b.jobGradeId??null, b.probationDays??null]);
    const personal = setClause(PERSONAL_DATA_COLUMNS, personalDataForWrite(b));
    if (personal.sets.length) await db.query(`UPDATE employees SET ${personal.sets.join(', ')} WHERE id = $1`, [emp.id, ...personal.params]);
    await audit(db, { actorId: req.user.id, action: 'employee.create', entityType: 'employee', entityId: emp.id,
      details: { ...(b.probationDays != null ? { probationDays: b.probationDays } : {}), personalDataFields: Object.keys(b).filter(isPersonalDataField), gender:b.gender??null,dateOfBirth:b.dateOfBirth??null,fieldOfStudy:b.fieldOfStudy??null,username:b.username,employeeCode: b.employeeCode, userId: Number(user.id), departmentId: b.departmentId ?? null, shiftId: Number(shiftId),
        positionId: position?.id ?? null, jobGradeId: b.jobGradeId ?? null, salaryApplied: Boolean(position) } });
    if (position) await saveSalaryProfile(db, { employeeId: emp.id, actorId: req.user.id, values: positionSalary(pay), source: { type: 'position', positionId: position.id, ...(b.jobGradeId ? { jobGradeId: b.jobGradeId } : {}) } });
    return findEmployee(db, emp.id);
  }).catch((err) => { throw translateDbError(accountConflict(err)); });
  res.status(201).json(created);
}));

const USER_COLUMNS = { fullName: 'full_name', email: 'email',username:'username' };
const EMPLOYEE_COLUMNS = {
  ...PERSONAL_DATA_COLUMNS,
  employeeCode: 'employee_code', phone: 'phone', departmentId: 'department_id', positionId: 'position_id', jobGradeId: 'job_grade_id', jobTitle: 'job_title',
  gender:'gender', dateOfBirth:'date_of_birth', fieldOfStudy:'field_of_study',
  startDate: 'start_date', employmentType: 'employment_type', probationDays: 'probation_days', shiftId: 'shift_id',
};

// Partial update. Status is not editable here (use employment status actions); passwords are not either.
// Position rules (task 6.5), all inside one transaction with the employee row locked:
//  - positionId = a position of the (new) department: the position name becomes job_title; the salary is replaced by the
//    position's package ONLY when applyPositionSalary is true (false or omitted keeps the current salary).
//  - positionId = null clears the position and keeps the salary; job_title keeps its last value unless the request sets one.
//  - changing the department without choosing a position of the new department clears the position (the database would
//    refuse the mismatch), in the same UPDATE statement as the department change.
//  - while a position is held, job_title belongs to the position: a jobTitle in the request is ignored.
//  - A grade change can apply pay using the current position. Other salary replacements require a positionId.
router.patch('/:id', validate(idParams, 'params'), requireSuppliedPersonalDetails, validate(employeeUpdate), validateBirthDate, validateProbationPatch, wrap(async (req, res) => {
  const { id } = req.params;
  const { applyPositionSalary, ...fields } = req.body;
  if(fields.username)fields.username=fields.username.toLowerCase();
  if (!Object.keys(req.body).length) throw new HttpError(400, 'No changes supplied', 'validation', { fields: { _: 'Provide at least one field to change' } });
  const assigning = fields.positionId != null;
  if (applyPositionSalary && !assigning && !Object.hasOwn(fields, 'jobGradeId')) {
    throw new HttpError(422, 'Choose a position to apply its salary', 'validation', { fields: { applyPositionSalary: 'Choose a position to apply its salary' } });
  }

  const updated = await withTransaction(async (db) => {
    const { rows: [row] } = await db.query('SELECT user_id, department_id, position_id, job_grade_id FROM employees WHERE id = $1 FOR UPDATE', [id]);
    if (!row) throw notFound();
    if (Object.hasOwn(fields,'username')) await protectPrivilegedAccount(db,req.user,row.user_id);
    const holdsPosition = row.position_id != null;
    const departmentId = Object.hasOwn(fields, 'departmentId') ? fields.departmentId : optId(row.department_id);

    let position = null;
    if (assigning) {
      position = await loadAssignablePosition(db, fields.positionId, departmentId);
      fields.jobTitle = position.name;
    } else if (holdsPosition && !Object.hasOwn(fields, 'positionId') && departmentId !== optId(row.department_id)) {
      fields.positionId = null; // new department, no position chosen in it
    } else if (holdsPosition && !Object.hasOwn(fields, 'positionId')) {
      delete fields.jobTitle; // still on the same position: its name stays the title
    }

    const positionChanged = Object.hasOwn(fields, 'positionId') && fields.positionId !== optId(row.position_id);
    if (positionChanged && !Object.hasOwn(fields, 'jobGradeId')) fields.jobGradeId = null;
    const gradeId = Object.hasOwn(fields, 'jobGradeId') ? fields.jobGradeId : optId(row.job_grade_id);
    if (!position && holdsPosition && !positionChanged && Object.hasOwn(fields, 'jobGradeId')) {
      position = await loadAssignablePosition(db, row.position_id, departmentId);
    }
    if (applyPositionSalary && !position) throw validationError({ applyPositionSalary: 'Choose a position to apply its salary' });
    const pay = position || Object.hasOwn(fields, 'jobGradeId') ? await jobGradePay(db, position, gradeId) : null;
    const before = await findEmployee(db, id);
    const probationError = probationProblem(fields, before);
    if (probationError) throw validationError({ probationDays: probationError });
    if (before.probationDays != null && (fields.employmentType ?? before.employmentType) !== 'intern') fields.probationDays = null;
    const missing={};
    for(const key of ['gender','dateOfBirth','fieldOfStudy'])if(!(Object.hasOwn(fields,key)?fields[key]:before[key]))missing[key]='Required';
    if(Object.keys(missing).length)throw validationError(missing);
    for (const [table, columns, key] of [['users', USER_COLUMNS, row.user_id], ['employees', EMPLOYEE_COLUMNS, id]]) {
      const { sets, params } = setClause(columns, personalDataForWrite(fields));
      if (sets.length) await db.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = $1`, [key, ...params]);
    }
    if (applyPositionSalary) {
      await saveSalaryProfile(db, { employeeId: id, actorId: req.user.id, values: positionSalary(pay), source: { type: 'position', positionId: position.id, ...(gradeId ? { jobGradeId: gradeId } : {}) } });
    }
    const after = await findEmployee(db, id);
    const changes = diffFields(before, after, Object.keys(fields));
    // Preserve which fields changed without copying family/contact or ID values into audit logs.
    for (const key of Object.keys(changes).filter(isPersonalDataField)) changes[key] = { from: '[protected]', to: '[protected]' };
    if (Object.keys(changes).length) {
      await audit(db, { actorId: req.user.id, action: 'employee.update', entityType: 'employee', entityId: id,
        details: { changes, ...(position ? { positionId: position.id, salaryApplied: Boolean(applyPositionSalary) } : {}) } });
    }
    return after;
  }).catch((err) => { throw translateDbError(err); });
  res.json(updated);
}));

// Progress has its own classified history. Validate the target before queuing, then
// revalidate and update the assignment, optional salary and history atomically.
router.post('/:id/progress', validate(idParams,'params'), validate(progressBody), async(req,res,next)=>{
  try { await withTransaction(db=>prepareEmployeeProgress(db,req.user,req.params.id,req.body)); next(); }
  catch(err){next(err);}
}, wrap(async(req,res)=>{
  const saved=await withTransaction(db=>recordEmployeeProgress(db,req.user,req.params.id,req.body)).catch(err=>{throw translateDbError(err);});
  res.status(201).json(saved);
}));

// The existing inactive status still blocks login and excludes the employee from
// active-employee workflows. Keep the more specific action separately for HR and
// reporting. The old deactivate endpoint remains compatible and never erases a
// recorded classification. Activating restores access and clears the classification.
const setStatus = (status, inactiveKind = null, action = status === 'active' ? 'activate' : 'deactivate') => wrap(async (req, res) => {
  const { id } = req.params;
  const active = status === 'active';
  const employee = await withTransaction(async (db) => {
    await assertEmployeeScope(db,req.user,'employees.status.manage',id);
    const { rows: [cur] } = await db.query('SELECT user_id, status, inactive_kind FROM employees WHERE id = $1 FOR UPDATE', [id]);
    if (!cur) throw notFound();
    await protectPrivilegedAccount(db,req.user,cur.user_id);
    const kind = active ? null : inactiveKind ?? cur.inactive_kind;
    if (cur.status !== status || cur.inactive_kind !== kind) {
      await db.query('UPDATE employees SET status = $2, inactive_kind = $3 WHERE id = $1', [id, status, kind]);
      await db.query('UPDATE users SET is_active = $2 WHERE id = $1', [cur.user_id, active]);
      if (!active) await db.query('DELETE FROM sessions WHERE user_id = $1', [cur.user_id]);
      const changes = diffFields({status:cur.status,inactiveKind:cur.inactive_kind}, {status,inactiveKind:kind}, ['status','inactiveKind']);
      await audit(db, { actorId: req.user.id, action: `employee.${action}`,
        entityType: 'employee', entityId: id, reason: req.body.reason ?? null, details: {changes} });
    }
    return findEmployee(db, id);
  }).catch(err=>{throw accountConflict(err);});
  res.json(coversEmployee(req.user,'employees.manage',employee.id,employee.departmentId)?employee:Object.fromEntries(Object.entries(employee).filter(([key])=>!isPersonalDataField(key))));
});
router.post('/:id/deactivate', validate(idParams, 'params'), validate(reasonBody), setStatus('inactive'));
router.post('/:id/activate', validate(idParams, 'params'), validate(reasonBody), setStatus('active'));
router.post('/:id/suspend', validate(idParams, 'params'), validate(reasonBody), setStatus('inactive','suspended','suspend'));
router.post('/:id/terminate', validate(idParams, 'params'), validate(reasonBody), setStatus('inactive','terminated','terminate'));
router.post('/:id/resign', validate(idParams, 'params'), validate(reasonBody), setStatus('inactive','resigned','resign'));

export default router;
