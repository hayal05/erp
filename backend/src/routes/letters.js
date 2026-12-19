import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { noStore } from '../middleware/noStore.js';
import { validate,v } from '../middleware/validate.js';
import { HttpError,wrap } from '../middleware/error.js';
import { audit } from '../services/audit.js';
import { hasPermission } from '../services/permissions.js';
import { pageSchema } from '../services/sql.js';
import { idParams } from '../services/hrSchemas.js';
import { companyDate } from '../services/attendance.js';
import { validationError } from '../services/dbErrors.js';
import { letterPdf,letterWord } from '../services/letterDocuments.js';
import {
 letterKinds,templateColumns,toTemplate,assertTemplateManager,validateTemplateFields,readLetterSettings,
 letterEmployees,listLetterSources,previewLetter,verifyPreview,assertSourceCurrent,referenceFor,
 letterView,loadLetter,listLetters,checkLetterAction,requireSignatory,
} from '../services/letters.js';

const router=Router();router.use(noStore,requireAuth);
const version=v.int({required:true,min:1});
const id=v.int({required:true,min:1});
const kind=v.enum({required:true,values:letterKinds});
const basePreview={employeeId:id,templateId:id,sourceId:v.int({min:1,nullable:true,default:null})};
const content={subject:v.string({required:true,min:1,max:240}),body:v.string({required:true,min:1,max:12000}),
 signatoryName:v.string({default:'',max:120}),signatoryTitle:v.string({default:'',max:120})};
const templateFields={kind,name:v.string({required:true,min:1,max:100}),subject:v.string({required:true,min:1,max:240}),
 body:v.string({required:true,min:1,max:10000}),active:v.boolean({default:true})};
const canTemplates=(req,res,next)=>{try{assertTemplateManager(req.user);next();}catch(e){next(e);}};
const checkTemplatesRead=(req,res,next)=>hasPermission(req.user,'letters.manage')||hasPermission(req.user,'letters.templates.manage')?next():next(new HttpError(403,'Letter templates are not available to this role','forbidden'));
const conflict=()=>new HttpError(409,'This record changed. Reopen it before saving.','conflict');
const templateConflict=e=>e.code==='23505'?validationError({name:'A template with this name already exists'}):e;

router.get('/templates',checkTemplatesRead,wrap(async(req,res)=>{
 const isEditor=hasPermission(req.user,'letters.templates.manage');if(isEditor)assertTemplateManager(req.user);
 const {rows}=await query(`SELECT ${templateColumns} FROM letter_templates ${isEditor?'':'WHERE active'} ORDER BY kind,lower(name),id`);
 res.json({items:rows.map(toTemplate)});
}));
router.post('/templates',requirePermission('letters.templates.manage'),canTemplates,validate(templateFields),wrap(async(req,res)=>{
 const b=req.body;validateTemplateFields(b);
 const row=await withTransaction(async db=>{
  const {rows:[r]}=await db.query(`INSERT INTO letter_templates(kind,name,subject,body,active,updated_by_user_id)
   VALUES($1,$2,$3,$4,$5,$6) RETURNING ${templateColumns}`,[b.kind,b.name,b.subject,b.body,b.active,req.user.id]);
  await audit(db,{actorId:req.user.id,action:'letter_template.create',entityType:'letter_template',entityId:r.id,details:{name:b.name,kind:b.kind,active:b.active,version:r.version}});
  return r;
 }).catch(e=>{throw templateConflict(e);});
 res.status(201).json(toTemplate(row));
}));
router.put('/templates/:id',requirePermission('letters.templates.manage'),canTemplates,validate(idParams,'params'),validate({...templateFields,version}),wrap(async(req,res)=>{
 const b=req.body;validateTemplateFields(b);
 const row=await withTransaction(async db=>{
  const {rows:[r]}=await db.query(`UPDATE letter_templates SET kind=$2,name=$3,subject=$4,body=$5,active=$6,updated_by_user_id=$7,
   version=version+1,updated_at=now() WHERE id=$1 AND version=$8 RETURNING ${templateColumns}`,
   [req.params.id,b.kind,b.name,b.subject,b.body,b.active,req.user.id,b.version]);
  if(!r)throw conflict();
  await audit(db,{actorId:req.user.id,action:'letter_template.update',entityType:'letter_template',entityId:r.id,details:{name:b.name,kind:b.kind,active:b.active,version:r.version}});
  return r;
 }).catch(e=>{throw templateConflict(e);});
 res.json(toTemplate(row));
}));
router.get('/settings',requirePermission('letters.templates.manage'),canTemplates,wrap(async(req,res)=>res.json(await readLetterSettings({query}))));
router.put('/settings',requirePermission('letters.templates.manage'),canTemplates,validate({
 version,companyName:v.string({required:true,min:1,max:120}),letterhead:v.string({max:500,default:''}),
 signatoryName:v.string({max:120,default:''}),signatoryTitle:v.string({max:120,default:''}),
 referencePrefix:v.string({required:true,pattern:/^[A-Z0-9-]{1,16}$/,patternMessage:'Use 1–16 uppercase letters, numbers or hyphens',max:16})
}),wrap(async(req,res)=>{
 const b=req.body;
 const settings=await withTransaction(async db=>{
  const {rowCount}=await db.query(`UPDATE letter_settings SET company_name=$1,letterhead=$2,signatory_name=$3,signatory_title=$4,
   reference_prefix=$5,version=version+1 WHERE id=1 AND version=$6`,
   [b.companyName,b.letterhead,b.signatoryName,b.signatoryTitle,b.referencePrefix,b.version]);
  if(!rowCount)throw conflict();
  await audit(db,{actorId:req.user.id,action:'letter_settings.update',entityType:'letter_settings',entityId:1,
   details:{companyName:b.companyName,referencePrefix:b.referencePrefix,version:b.version+1}});
  return readLetterSettings(db);
 });
 res.json(settings);
}));

router.get('/employees',requirePermission('letters.manage'),validate({...pageSchema,search:v.string({max:120})},'query'),wrap(async(req,res)=>res.json(await letterEmployees({query},req.user,req.query))));
router.get('/employees/:id/sources',requirePermission('letters.manage'),validate(idParams,'params'),validate({kind},'query'),
 wrap(async(req,res)=>res.json(await listLetterSources({query},req.user,req.params.id,req.query.kind))));
router.post('/preview',requirePermission('letters.manage'),validate(basePreview),wrap(async(req,res)=>res.json(await previewLetter({query},req.user,req.body))));

router.get('/',requirePermission('letters.read'),validate({...pageSchema,search:v.string({max:120}),kind:v.enum({values:letterKinds}),status:v.enum({values:['draft','pending','issued']})},'query'),
 wrap(async(req,res)=>res.json(await listLetters({query},req.user,req.query))));
router.post('/',requirePermission('letters.manage'),validate({...basePreview,...content,templateVersion:version,settingsVersion:version,
 sourceFingerprint:v.string({required:true,pattern:/^[a-f0-9]{64}$/,max:64})}),wrap(async(req,res)=>{
 const b=req.body;
 const result=await withTransaction(async db=>{
  const p=await previewLetter(db,req.user,b,{lock:true});verifyPreview(p,b);
  const {rows:[r]}=await db.query(`INSERT INTO employee_letters(employee_id,template_id,template_version,kind,source_id,source_label,source_fingerprint,
   employee_name,employee_code,company_name,letterhead,reference_prefix,subject,body,signatory_name,signatory_title,created_by_user_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
   [p.employeeId,p.templateId,p.templateVersion,p.kind,p.sourceId,p.sourceLabel,p.sourceFingerprint,p.employeeName,p.employeeCode,p.companyName,p.letterhead,p.referencePrefix,
    b.subject,b.body,b.signatoryName,b.signatoryTitle,req.user.id]);
  await audit(db,{actorId:req.user.id,action:'letter.create',entityType:'employee_letter',entityId:r.id,details:{kind:p.kind,status:'draft',version:1}});
  return letterView(req.user,await loadLetter(db,req.user,r.id));
 });
 res.status(201).json(result);
}));
router.get('/:id',requirePermission('letters.read'),validate(idParams,'params'),wrap(async(req,res)=>res.json(letterView(req.user,await loadLetter({query},req.user,req.params.id)))));
router.put('/:id',requirePermission('letters.manage'),validate(idParams,'params'),validate({...content,version}),wrap(async(req,res)=>{
 const b=req.body,result=await withTransaction(async db=>{
  const row=await loadLetter(db,req.user,req.params.id,{lock:true});checkLetterAction(req.user,row,b.version,'canEdit');
  await db.query(`UPDATE employee_letters SET subject=$2,body=$3,signatory_name=$4,signatory_title=$5,version=version+1 WHERE id=$1`,
   [row.id,b.subject,b.body,b.signatoryName,b.signatoryTitle]);
  await audit(db,{actorId:req.user.id,action:'letter.update',entityType:'employee_letter',entityId:row.id,details:{kind:row.kind,status:'draft',version:row.version+1}});
  return letterView(req.user,await loadLetter(db,req.user,row.id));
 });
 res.json(result);
}));
router.post('/:id/submit',requirePermission('letters.manage'),validate(idParams,'params'),validate({version}),wrap(async(req,res)=>{
 const result=await withTransaction(async db=>{
  const row=await loadLetter(db,req.user,req.params.id,{lock:true});checkLetterAction(req.user,row,req.body.version,'canSubmit');
  requireSignatory(row);await assertSourceCurrent(db,req.user,row);
  if(/\{\{|\}\}/.test(row.subject+'\n'+row.body))throw validationError({body:'Replace unused placeholders before submission'});
  await db.query(`UPDATE employee_letters SET status='pending',submitted_by_user_id=$2,submitted_at=now(),return_note='',version=version+1 WHERE id=$1`,[row.id,req.user.id]);
  await audit(db,{actorId:req.user.id,action:'letter.submit',entityType:'employee_letter',entityId:row.id,details:{kind:row.kind,status:'pending',version:row.version+1}});
  return letterView(req.user,await loadLetter(db,req.user,row.id));
 });
 res.json(result);
}));
router.post('/:id/approve',requirePermission('letters.approve'),validate(idParams,'params'),validate({version}),wrap(async(req,res)=>{
 const result=await withTransaction(async db=>{
  const row=await loadLetter(db,req.user,req.params.id,{lock:true});checkLetterAction(req.user,row,req.body.version,'canApprove');
  requireSignatory(row);await assertSourceCurrent(db,req.user,row);
  const issuedOn=companyDate(),reference=referenceFor(row,issuedOn);
  await db.query(`UPDATE employee_letters SET status='issued',issued_by_user_id=$2,issued_on=$3,issued_at=now(),reference=$4,version=version+1 WHERE id=$1`,
   [row.id,req.user.id,issuedOn,reference]);
  await audit(db,{actorId:req.user.id,action:'letter.approve',entityType:'employee_letter',entityId:row.id,details:{kind:row.kind,status:'issued',reference,version:row.version+1}});
  return letterView(req.user,await loadLetter(db,req.user,row.id));
 });
 res.json(result);
}));
router.post('/:id/return',requirePermission('letters.approve'),validate(idParams,'params'),validate({version,reason:v.string({required:true,min:1,max:500})}),wrap(async(req,res)=>{
 const result=await withTransaction(async db=>{
  const row=await loadLetter(db,req.user,req.params.id,{lock:true});checkLetterAction(req.user,row,req.body.version,'canApprove');
  await db.query(`UPDATE employee_letters SET status='draft',submitted_by_user_id=NULL,submitted_at=NULL,return_note=$2,version=version+1 WHERE id=$1`,[row.id,req.body.reason]);
  await audit(db,{actorId:req.user.id,action:'letter.return',entityType:'employee_letter',entityId:row.id,reason:req.body.reason,details:{kind:row.kind,status:'draft',version:row.version+1}});
  return letterView(req.user,await loadLetter(db,req.user,row.id));
 });
 res.json(result);
}));
router.get('/:id/download/:format',requirePermission('letters.read'),validate({...idParams,format:v.enum({required:true,values:['pdf','docx']})},'params'),
 wrap(async(req,res)=>{
  const row=await loadLetter({query},req.user,req.params.id);
  if(row.status!=='issued')throw new HttpError(409,'Only officially issued letters can be downloaded','conflict');
  const letter=letterView(req.user,row),format=req.params.format;
  const bytes=await (format==='pdf'?letterPdf(letter):letterWord(letter));
  res.type(format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.attachment('letter-'+letter.id+'.'+format);res.send(bytes);
 }));
export default router;
