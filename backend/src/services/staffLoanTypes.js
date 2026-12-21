import { v } from '../middleware/validate.js';
import { HttpError } from '../middleware/error.js';
import { validationError } from './dbErrors.js';
import { permissionScope } from './accessScope.js';
import { hasPermission } from './permissions.js';
import { audit, diffFields } from './audit.js';

const permission='staff_loans.types.manage';
export const staffLoanTypeCreate={
  name:v.string({required:true,max:100}),
  description:v.string({max:1000,default:''}),
};
export const staffLoanTypeUpdate={
  name:v.string({min:1,max:100}),
  description:v.string({max:1000,nullable:true}),
  active:v.boolean(),
  version:v.int({required:true,min:1,max:2147483647}),
};
export function canConfigureStaffLoanTypes(user){
  return hasPermission(user,permission)&&permissionScope(user,permission)===null;
}
export function assertStaffLoanConfiguration(user){
  if(!canConfigureStaffLoanTypes(user))throw new HttpError(403,'Loan type configuration requires All employees scope','forbidden');
}
const view=r=>({id:Number(r.id),name:r.name,description:r.description,active:r.active,version:Number(r.version)});
const nameConflict=()=>new HttpError(409,'A loan type with this name already exists','conflict',{fields:{name:'Choose a unique loan type name'}});
async function checkName(db,name,id=null){
  const {rows}=await db.query('SELECT id FROM staff_loan_types WHERE lower(btrim(name))=lower($1) AND ($2::bigint IS NULL OR id<>$2)',[name,id]);
  if(rows.length)throw nameConflict();
}
function mapError(err){
  if(err.code==='23505'&&err.constraint==='staff_loan_types_name_key')throw nameConflict();
  throw err;
}
export async function readStaffLoanTypes(db,user){
  if(!hasPermission(user,'staff_loans.read'))throw new HttpError(403,'Loan type access is not allowed','forbidden');
  const canManage=canConfigureStaffLoanTypes(user);
  const {rows}=await db.query('SELECT * FROM staff_loan_types WHERE active OR $1::boolean ORDER BY active DESC,lower(name),id',[canManage]);
  return {canManage,items:rows.map(view)};
}
export async function prepareStaffLoanTypeCreate(db,body){
  await checkName(db,body.name);
}
export async function createStaffLoanType(db,user,body){
  assertStaffLoanConfiguration(user);
  await prepareStaffLoanTypeCreate(db,body);
  try{
    const {rows:[row]}=await db.query('INSERT INTO staff_loan_types(name,description,created_by_user_id,updated_by_user_id) VALUES($1,$2,$3,$3) RETURNING *',[body.name,body.description,user.id]);
    const item=view(row);
    await audit(db,{actorId:user.id,action:'staff_loan_type.create',entityType:'staff_loan_type',entityId:row.id,details:item});
    return item;
  }catch(err){mapError(err);}
}
export async function prepareStaffLoanTypeUpdate(db,id,body,{lock=false}={}){
  if(!['name','description','active'].some(k=>Object.hasOwn(body,k)))
    throw validationError({_: 'Provide a loan type change'});
  const {rows:[row]}=await db.query('SELECT * FROM staff_loan_types WHERE id=$1'+(lock?' FOR UPDATE':''),[id]);
  if(!row)throw new HttpError(404,'Loan type not found','not_found');
  const before=view(row);
  if(before.version!==body.version)throw new HttpError(409,'Loan type changed. Reload and try again.','conflict');
  const after={...before,...body};
  after.description=after.description??'';
  await checkName(db,after.name,id);
  return {before,after};
}
export async function updateStaffLoanType(db,user,id,body){
  assertStaffLoanConfiguration(user);
  const {before,after}=await prepareStaffLoanTypeUpdate(db,id,body,{lock:true});
  const changes=diffFields(before,after,['name','description','active']);
  if(!Object.keys(changes).length)return before;
  try{
    const {rows:[row]}=await db.query('UPDATE staff_loan_types SET name=$2,description=$3,active=$4,version=version+1,updated_by_user_id=$5,updated_at=now() WHERE id=$1 RETURNING *',[id,after.name,after.description,after.active,user.id]);
    await audit(db,{actorId:user.id,action:'staff_loan_type.update',entityType:'staff_loan_type',entityId:id,details:{changes,version:Number(row.version)}});
    return view(row);
  }catch(err){mapError(err);}
}
