import {employeeParamScope,assertEmployeeScope} from '../services/accessScope.js';
import {approvalTransaction,APPROVED_EXECUTION} from '../services/approvalExecution.js';
import express,{Router} from 'express';
import {query,withTransaction} from '../db/pool.js';
import {requirePermission} from '../middleware/auth.js';
import {noStore} from '../middleware/noStore.js';
import {validate} from '../middleware/validate.js';
import {wrap,HttpError} from '../middleware/error.js';
import {approvalWrap} from '../middleware/approval.js';
import {idParams} from '../services/hrSchemas.js';
import {pageOffset,pageResult} from '../services/sql.js';
import {audit} from '../services/audit.js';
import {attachmentStore} from '../services/attachmentStore.js';
import {attachmentListQuery,attachmentParams,parseAttachment,sendAttachment,MAX_ATTACHMENT_BASE64} from '../services/employeeAttachments.js';
import {parseEmployeePhoto,sendEmployeePhoto,MAX_EMPLOYEE_PHOTO_BASE64} from '../services/employeePhotos.js';
export const attachmentDeps={store:attachmentStore};
const router=Router();router.use(noStore,requirePermission('employees.read'));router.param('id',employeeParamScope({query}));
const exists=async(db,id)=>{if(!(await db.query('SELECT id FROM employees WHERE id=$1',[id])).rows.length)throw new HttpError(404,'Employee not found','not_found');};
// Portraits are scoped like employee documents, but are not attachment rows.
router.get('/:id/photo',validate(idParams,'params'),wrap(async(req,res)=>{
 const photo=await withTransaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await assertEmployeeScope(db,req.user,'employees.read',req.params.id);
  return (await db.query('SELECT content FROM employee_profile_photos WHERE employee_id=$1',[req.params.id])).rows[0];
 });
 if(!photo)throw new HttpError(404,'Profile photo not found','not_found');
 sendEmployeePhoto(res,photo.content);
}));
router.put('/:id/photo',requirePermission('employees.photos.manage'),validate(idParams,'params'),express.json({limit:MAX_EMPLOYEE_PHOTO_BASE64+4096}),wrap(async(req,res,next)=>{
 const {version,bytes}=parseEmployeePhoto(req.body);
 await assertEmployeeScope({query},req.user,'employees.photos.manage',req.params.id);
 const {rows:[current]}=await query('SELECT version FROM employee_profile_photos WHERE employee_id=$1',[req.params.id]);
 if((current?.version??0)!==version)throw new HttpError(409,'The profile photo has changed. Reload and try again.','conflict');
 req.body={version,fileBase64:bytes.toString('base64'),byteSize:bytes.length};next();
}),approvalWrap(async(req,res)=>{
 const {version,bytes}=parseEmployeePhoto(req.body);
 const saved=await withTransaction(async db=>{
  // Lock the employee even on the first upload, when no portrait row exists yet.
  await db.query('SELECT id FROM employees WHERE id=$1 FOR UPDATE',[req.params.id]);
  await assertEmployeeScope(db,req.user,'employees.photos.manage',req.params.id);
  const {rows:[current]}=await db.query('SELECT version FROM employee_profile_photos WHERE employee_id=$1',[req.params.id]);
  if((current?.version??0)!==version)throw new HttpError(409,'The profile photo has changed. Reload and try again.','conflict');
  const {rows:[photo]}=await db.query(`INSERT INTO employee_profile_photos(employee_id,content,updated_by)
   VALUES($1,$2,$3) ON CONFLICT(employee_id) DO UPDATE SET content=EXCLUDED.content,updated_by=EXCLUDED.updated_by,
   updated_at=now(),version=employee_profile_photos.version+1 RETURNING version`,[req.params.id,bytes,req.user.id]);
  await audit(db,{actorId:req.user.id,action:'employee.photo.update',entityType:'employee',entityId:req.params.id,details:{byteSize:bytes.length}});
  return {photoVersion:photo.version};
 });res.json(saved);
}));
router.get('/:id/attachments',validate(idParams,'params'),validate(attachmentListQuery,'query'),wrap(async(req,res)=>{
 res.json(await withTransaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');await exists(db,req.params.id);
  const args=[req.params.id,req.query.direction];
  const {rows}=await db.query(`SELECT a.id,a.document_type AS "documentType",a.file_name AS "fileName",a.byte_size AS "byteSize",a.mime_type AS "mimeType",a.direction,a.uploaded_at AS "uploadedAt",COALESCE(u.username,u.full_name) AS "uploadedBy" FROM employee_attachments a JOIN users u ON u.id=a.uploaded_by WHERE a.employee_id=$1 AND a.direction=$2 ORDER BY a.id DESC LIMIT $3 OFFSET $4`,[...args,req.query.pageSize,pageOffset(req.query)]);
  const {rows:[count]}=await db.query('SELECT count(*)::int AS total FROM employee_attachments WHERE employee_id=$1 AND direction=$2',args);
  return pageResult(rows.map(r=>({...r,id:Number(r.id)})),req.query,count.total);
 }));
}));
router.get('/:id/attachments/:attachmentId/download',validate(attachmentParams,'params'),wrap(async(req,res)=>{
 const {rows:[r]}=await query('SELECT file_name AS "fileName",mime_type AS "mimeType",byte_size AS "byteSize",storage_id FROM employee_attachments WHERE employee_id=$1 AND id=$2',[req.params.id,req.params.attachmentId]);
 if(!r)throw new HttpError(404,'Attachment not found','not_found');
 const bytes=await attachmentDeps.store.download(r.storage_id);if(bytes.length!==r.byteSize)throw new HttpError(502,'Stored file is incomplete','storage_failed');sendAttachment(res,r,bytes);
}));
router.post('/:id/attachments',requirePermission('employees.manage'),validate(idParams,'params'),express.json({limit:MAX_ATTACHMENT_BASE64+4096}),wrap(async(req,res,next)=>{
 const file=parseAttachment(req.body,{allowLegacyDocumentType:!!req[APPROVED_EXECUTION]});await exists({query},req.params.id);
 req.body={direction:file.direction,documentType:file.documentType,fileName:file.fileName,fileBase64:file.bytes.toString('base64'),byteSize:file.byteSize,mimeType:file.mimeType};next();
}),approvalWrap(async(req,res)=>{
 const file=parseAttachment(req.body,{allowLegacyDocumentType:!!req[APPROVED_EXECUTION]});let storageId;
 try{
  const saved=await withTransaction(async db=>{
   await exists(db,req.params.id);storageId=await attachmentDeps.store.upload(file);
   approvalTransaction.getStore()?.onRollback?.(()=>attachmentDeps.store.delete(storageId));
   const {rows:[r]}=await db.query('INSERT INTO employee_attachments(employee_id,direction,document_type,file_name,mime_type,byte_size,storage_id,uploaded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',[req.params.id,file.direction,file.documentType,file.fileName,file.mimeType,file.byteSize,storageId,req.user.id]);
   await audit(db,{actorId:req.user.id,action:'employee_attachment.create',entityType:'employee_attachment',entityId:r.id,details:{employeeId:req.params.id,direction:file.direction,documentType:file.documentType,fileName:file.fileName,byteSize:file.byteSize}});
   return {id:Number(r.id),fileName:file.fileName,direction:file.direction,documentType:file.documentType};
  });res.status(201).json(saved);
 }catch(error){if(storageId)await attachmentDeps.store.delete(storageId).catch(()=>{});throw error;}
}));
export default router;
