import { randomBytes } from 'node:crypto';
import { v } from '../middleware/validate.js';
import { HttpError } from '../middleware/error.js';
import { validationError, translateDbError } from './dbErrors.js';
import { permissionScope } from './accessScope.js';
import { audit, diffFields } from './audit.js';
import { companyDate } from './attendance.js';

export const leaveTypeCreate = {
  name:v.string({required:true,max:100}), defaultDays:v.int({required:true,min:0,max:366}),
  isPaid:v.boolean({required:true}), hasBalance:v.boolean({required:true}),
};
export const leaveTypeUpdate = {
  name:v.string({max:100}), defaultDays:v.int({min:0,max:366}), active:v.boolean(),
};

// Company-wide configuration cannot be granted merely by a department or employee scope.
export function assertLeaveConfiguration(user){
  if(permissionScope(user,'leave.types.manage')!==null)throw new HttpError(403,'Leave type configuration requires All employees scope','forbidden');
}
export const leaveTypeView = row => ({id:Number(row.id),code:row.code,name:row.name,isPaid:row.is_paid,hasBalance:row.has_balance,
  defaultDays:Number(row.default_days),active:row.active});
const currentYear=()=>Number(companyDate().slice(0,4));

// The latest default effective in the requested calendar year. For rows inserted
// outside the application by older integrations with no version history, keep
// the original fallback. Newly created types have no entitlement before their
// first effective year. SQL expressions passed here are server-owned constants.
export const leaveDefaultJoin = year => `LEFT JOIN LATERAL (
  SELECT default_days FROM leave_type_defaults d WHERE d.leave_type_id=t.id AND d.effective_year<=${year}
  ORDER BY d.effective_year DESC LIMIT 1
) defaults ON true`;
export const leaveYearAvailable = `(defaults.default_days IS NOT NULL OR NOT EXISTS (SELECT 1 FROM leave_type_defaults d WHERE d.leave_type_id=t.id))`;

export async function readLeaveTypes(db){
  const {rows}=await db.query('SELECT * FROM leave_types ORDER BY active DESC,id');
  return {year:currentYear(),items:rows.map(leaveTypeView)};
}

const nameConflict = () => new HttpError(409,'A leave type with this name already exists','conflict',{fields:{name:'Choose a unique leave name'}});
function checkDays(hasBalance,days){
  if(!hasBalance&&days!==0)throw validationError({defaultDays:'An unlimited leave type must have zero default days'});
}
async function checkName(db,name,id=null){
  const {rows}=await db.query('SELECT id FROM leave_types WHERE lower(btrim(name))=lower($1) AND ($2::bigint IS NULL OR id<>$2)',[name,id]);
  if(rows.length)throw nameConflict();
}
const generatedCode=()=> 'custom_'+[...randomBytes(12).toString('hex')].map(c=>'abcdefghijklmnop'[Number.parseInt(c,16)]).join('');
const dbError=err=>{if(err.code==='23505'&&err.constraint==='leave_types_name_ci_key')throw nameConflict();throw translateDbError(err);};

export async function prepareLeaveTypeCreate(db,body){
  checkDays(body.hasBalance,body.defaultDays);
  await checkName(db,body.name);
}
export async function createLeaveType(db,user,body){
  assertLeaveConfiguration(user);
  await prepareLeaveTypeCreate(db,body);
  const year=currentYear();
  try{
    const {rows:[r]}=await db.query(`INSERT INTO leave_types(code,name,is_paid,has_balance,default_days) VALUES($1,$2,$3,$4,$5) RETURNING *`,
      [generatedCode(),body.name,body.isPaid,body.hasBalance,body.defaultDays]);
    await db.query('INSERT INTO leave_type_defaults(leave_type_id,effective_year,default_days) VALUES($1,$2,$3)',[r.id,year,r.default_days]);
    const item=leaveTypeView(r);
    await audit(db,{actorId:user.id,action:'leave_type.create',entityType:'leave_type',entityId:r.id,
      details:{...item,effectiveYear:year}});
    return item;
  }catch(err){dbError(err);}
}

export async function prepareLeaveTypeUpdate(db,id,body,{lock=false}={}){
  if(!Object.keys(body).length)throw validationError({_: 'Provide a leave type change'});
  const {rows:[r]}=await db.query(`SELECT * FROM leave_types WHERE id=$1${lock?' FOR UPDATE':''}`,[id]);
  if(!r)throw new HttpError(404,'Leave type not found','not_found');
  const before=leaveTypeView(r),after={...before,...body},year=currentYear();
  checkDays(after.hasBalance,after.defaultDays);
  await checkName(db,after.name,id);
  if(after.defaultDays<before.defaultDays&&after.hasBalance){
    // A decrease cannot invalidate approved or pending requests for anyone
    // using the default in the affected years. Explicit entitlements stay intact.
    const {rows}=await db.query(`SELECT r.employee_id,extract(year FROM r.start_date)::int AS year
      FROM leave_requests r LEFT JOIN leave_balances b ON b.employee_id=r.employee_id AND b.leave_type_id=r.leave_type_id
        AND b.year=extract(year FROM r.start_date)::int
      WHERE r.leave_type_id=$1 AND extract(year FROM r.start_date)>=$2 AND b.id IS NULL AND r.status IN ('approved','pending')
      GROUP BY r.employee_id,extract(year FROM r.start_date) HAVING sum(r.days)>$3 LIMIT 1`,[id,year,after.defaultDays]);
    if(rows.length)throw new HttpError(409,'Some approved or pending days exceed the proposed default. Keep a sufficient default or set individual entitlements first.','below_used',
      {fields:{defaultDays:'The new default would be below existing approved or pending days'}});
  }
  return {before,after,year};
}

export async function updateLeaveType(db,user,id,body){
  assertLeaveConfiguration(user);
  const {before,after,year}=await prepareLeaveTypeUpdate(db,id,body,{lock:true});
  const changes=diffFields(before,after,['name','defaultDays','active']);
  if(!Object.keys(changes).length)return before;
  try{
    if(changes.name){
      // Legacy rows have no captured label yet. Capture the old name before
      // changing the type; all existing request/day/status records stay intact.
      await db.query('UPDATE leave_requests SET leave_type_name=$2 WHERE leave_type_id=$1 AND leave_type_name IS NULL',[id,before.name]);
    }
    if(changes.defaultDays){
      // Defensive compatibility for types inserted outside the app after migration.
      await db.query(`INSERT INTO leave_type_defaults(leave_type_id,effective_year,default_days)
        SELECT $1,2000,$2 WHERE NOT EXISTS (SELECT 1 FROM leave_type_defaults WHERE leave_type_id=$1)`,[id,before.defaultDays]);
      await db.query(`INSERT INTO leave_type_defaults(leave_type_id,effective_year,default_days) VALUES($1,$2,$3)
        ON CONFLICT(leave_type_id,effective_year) DO UPDATE SET default_days=EXCLUDED.default_days`,[id,year,after.defaultDays]);
    }
    const {rows:[r]}=await db.query('UPDATE leave_types SET name=$2,default_days=$3,active=$4 WHERE id=$1 RETURNING *',
      [id,after.name,after.defaultDays,after.active]);
    await audit(db,{actorId:user.id,action:'leave_type.update',entityType:'leave_type',entityId:id,details:{changes,effectiveYear:year}});
    return leaveTypeView(r);
  }catch(err){dbError(err);}
}
