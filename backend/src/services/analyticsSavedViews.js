import {query,withTransaction} from '../db/pool.js';
import {parse,v} from '../middleware/validate.js';
import {HttpError} from '../middleware/error.js';
import {availableAnalytics,authorizedAnalysis,presetFilters} from './analyticsRegistry.js';

const MAX_VIEWS=30;
const schema={name:v.string({required:true,min:1,max:80}),analysisId:v.string({required:true,min:1,max:80}),
  currencyKey:v.string({max:160})};
const notFound=()=>new HttpError(404,'Saved view not found','not_found');
const uniqueError=()=>new HttpError(409,'You already have a saved view with this name','conflict');
const columns='id,name,analysis_id AS "analysisId",filters,currency_key AS "currencyKey",updated_at AS "updatedAt"';
const result=r=>({...r,id:Number(r.id)});
function requireAnalytics(user){
  const catalog=availableAnalytics(user);
  if(!catalog.length)throw new HttpError(403,'You do not have access to analytics','forbidden');
  return catalog;
}
export async function listSavedViews(user){
  const allowed=new Set(requireAnalytics(user).map(x=>x.id));
  const {rows}=await query(`SELECT ${columns} FROM analytics_saved_views WHERE user_id=$1 ORDER BY lower(name),id`,[user.id]);
  // Keep inaccessible presets manageable, but never provide their filter data
  // after a grant was removed. They cannot be opened or changed until access returns.
  return {items:rows.map(r=>allowed.has(r.analysisId)?{...result(r),available:true}:
    {id:Number(r.id),name:r.name,analysisId:r.analysisId,available:false}),limit:MAX_VIEWS};
}
export async function storeSavedView(user,body,id=null){
  const {value,errors}=parse(schema,body);
  if(errors)throw new HttpError(400,'Invalid saved view','validation',{fields:errors});
  const def=authorizedAnalysis(user,value.analysisId),filters=presetFilters(def,body.filters);
  const lookups=await def.lookups(user);
  for(const [field,key] of [['departmentId','departments'],['loanTypeId','loanTypes'],['cycleId','cycles'],['destination','destinations']]){
    if(filters[field]!=null&&!lookups[key]?.some(row=>String(row.id)===String(filters[field])))
      throw new HttpError(400,'A selected filter is no longer available within your access scope','validation',{fields:{[field]:'Choose an available option'}});
  }
  const currencyKey=value.currencyKey??null;
  if(currencyKey&&!/^(?:currency:.+|unknown:[1-9]\d{3}-(?:0[1-9]|1[0-2]))$/.test(currencyKey))
    throw new HttpError(400,'Invalid currency selection','validation');
  try{
    return await withTransaction(async db=>{
      // Serialize create/update per account to enforce the limit even with
      // requests from several tabs. All mutations use ownership predicates.
      await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[user.id]);
      let rows;
      if(id==null){
        const {rows:[count]}=await db.query('SELECT count(*)::int AS n FROM analytics_saved_views WHERE user_id=$1',[user.id]);
        if(count.n>=MAX_VIEWS)throw new HttpError(422,'You can save up to 30 views. Delete one before saving another.','view_limit');
        ({rows}=await db.query(`INSERT INTO analytics_saved_views(user_id,name,analysis_id,filters,currency_key)
          VALUES($1,$2,$3,$4::jsonb,$5) RETURNING ${columns}`,[user.id,value.name,def.id,JSON.stringify(filters),currencyKey]));
      }else{
        // A user can replace only their own still-accessible preset. The
        // old analysis ID is checked as well as the new one.
        const {rows:[old]}=await db.query('SELECT analysis_id FROM analytics_saved_views WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,user.id]);
        if(!old)throw notFound();
        authorizedAnalysis(user,old.analysis_id);
        ({rows}=await db.query(`UPDATE analytics_saved_views SET name=$3,analysis_id=$4,filters=$5::jsonb,currency_key=$6
          WHERE id=$1 AND user_id=$2 RETURNING ${columns}`,[id,user.id,value.name,def.id,JSON.stringify(filters),currencyKey]));
      }
      return {...result(rows[0]),available:true};
    });
  }catch(error){if(error.code==='23505')throw uniqueError();throw error;}
}
export async function deleteSavedView(user,id){
  // Deleting personal settings does not require the analysis permission, so
  // previously saved presets can be cleaned up after a role change.
  const {rowCount}=await query('DELETE FROM analytics_saved_views WHERE id=$1 AND user_id=$2',[id,user.id]);
  if(!rowCount)throw notFound();
}
