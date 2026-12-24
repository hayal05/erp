import { v } from '../middleware/validate.js';
import { HttpError } from '../middleware/error.js';
import { validationError } from './dbErrors.js';
import { permissionScope } from './accessScope.js';
import { hasPermission } from './permissions.js';
import { audit, diffFields } from './audit.js';
import { MAX_MINOR } from './money.js';
import { pageSchema, pageOffset, pageResult, likePattern } from './sql.js';

const read='per_diem.read', manage='per_diem.rates.manage';
export const travelTypes=['domestic','international'];
const fields=['travelType','destination','dailyRateMinor','description','active'];
export const perDiemRateQuery={...pageSchema,search:v.string({max:160}),travelType:v.enum({values:travelTypes}),activeOnly:v.boolean()};
export const perDiemRateCreate={
  travelType:v.enum({required:true,values:travelTypes}),
  destination:v.string({required:true,max:160}),
  dailyRateMinor:v.int({required:true,min:1,max:MAX_MINOR}),
  currencyCode:v.enum({values:['ETB'],default:'ETB'}),
  description:v.string({max:1000,default:''}),
};
export const perDiemRateUpdate={
  travelType:v.enum({values:travelTypes}),
  destination:v.string({min:1,max:160}),
  dailyRateMinor:v.int({min:1,max:MAX_MINOR}),
  currencyCode:v.enum({values:['ETB']}),
  description:v.string({max:1000,nullable:true}),
  active:v.boolean(),
  version:v.int({required:true,min:1,max:2147483647}),
};
export const canConfigurePerDiemRates=user=>hasPermission(user,manage)&&permissionScope(user,manage)===null;
export function assertPerDiemRateConfiguration(user){
  if(!canConfigurePerDiemRates(user))throw new HttpError(403,'Per diem rate configuration requires All employees scope','forbidden');
}
const view=r=>({id:Number(r.id),travelType:r.travel_type,destination:r.destination,dailyRateMinor:Number(r.daily_rate_minor),
  currencyCode:r.currency_code,description:r.description,active:r.active,version:Number(r.version)});
const conflict=()=>new HttpError(409,'A rate already exists for this destination and travel type','conflict',{fields:{destination:'Choose a unique destination for this travel type'}});
async function checkDestination(db,travelType,destination,id=null){
  const {rows}=await db.query('SELECT id FROM per_diem_rates WHERE travel_type=$1 AND lower(btrim(destination))=lower($2) AND ($3::bigint IS NULL OR id<>$3)',[travelType,destination,id]);
  if(rows.length)throw conflict();
}
const mapError=err=>{if(err.code==='23505'&&err.constraint==='per_diem_rates_destination_key')throw conflict();throw err;};
export async function readPerDiemRates(db,user,q){
  if(!hasPermission(user,read))throw new HttpError(403,'Per diem access is not allowed','forbidden');
  const canManage=canConfigurePerDiemRates(user);
  const args=[canManage&&!q.activeOnly,q.travelType??null,likePattern(q.search??'')];
  const {rows:[r]}=await db.query(`WITH eligible AS (
    SELECT * FROM per_diem_rates WHERE (active OR $1::boolean)
      AND ($2::text IS NULL OR travel_type=$2) AND destination ILIKE $3 ESCAPE '\\'
  ), selected AS (SELECT * FROM eligible ORDER BY active DESC,travel_type,lower(destination),id LIMIT $4 OFFSET $5)
  SELECT (SELECT count(*)::int FROM eligible) total,
    COALESCE((SELECT json_agg(selected ORDER BY active DESC,travel_type,lower(destination),id) FROM selected),'[]'::json) items`,
    [...args,q.pageSize,pageOffset(q)]);
  return {...pageResult(r.items.map(view),q,r.total),canManage};
}
export async function preparePerDiemRateCreate(db,body){await checkDestination(db,body.travelType,body.destination);}
export async function createPerDiemRate(db,user,body){
  assertPerDiemRateConfiguration(user);
  await preparePerDiemRateCreate(db,body);
  try{
    const {rows:[row]}=await db.query(`INSERT INTO per_diem_rates(travel_type,destination,daily_rate_minor,description,created_by_user_id,updated_by_user_id)
      VALUES($1,$2,$3,$4,$5,$5) RETURNING *`,[body.travelType,body.destination,body.dailyRateMinor,body.description,user.id]);
    const item=view(row);
    await audit(db,{actorId:user.id,action:'per_diem_rate.create',entityType:'per_diem_rate',entityId:row.id,details:item});
    return item;
  }catch(err){mapError(err);}
}
export async function preparePerDiemRateUpdate(db,id,body,{lock=false}={}){
  if(!fields.some(k=>Object.hasOwn(body,k)))throw validationError({_: 'Provide a rate change'});
  const {rows:[row]}=await db.query('SELECT * FROM per_diem_rates WHERE id=$1'+(lock?' FOR UPDATE':''),[id]);
  if(!row)throw new HttpError(404,'Per diem rate not found','not_found');
  const before=view(row);
  if(before.version!==body.version)throw new HttpError(409,'Per diem rate changed. Reload and try again.','conflict');
  const after={...before,...body,description:body.description===null?'':body.description??before.description};
  await checkDestination(db,after.travelType,after.destination,id);
  return {before,after};
}
export async function updatePerDiemRate(db,user,id,body){
  assertPerDiemRateConfiguration(user);
  const {before,after}=await preparePerDiemRateUpdate(db,id,body,{lock:true});
  const changes=diffFields(before,after,fields);
  if(!Object.keys(changes).length)return before;
  try{
    const {rows:[row]}=await db.query(`UPDATE per_diem_rates SET travel_type=$2,destination=$3,daily_rate_minor=$4,description=$5,
      active=$6,version=version+1,updated_by_user_id=$7,updated_at=now() WHERE id=$1 RETURNING *`,
      [id,after.travelType,after.destination,after.dailyRateMinor,after.description,after.active,user.id]);
    await audit(db,{actorId:user.id,action:'per_diem_rate.update',entityType:'per_diem_rate',entityId:id,details:{changes,version:Number(row.version)}});
    return view(row);
  }catch(err){mapError(err);}
}
