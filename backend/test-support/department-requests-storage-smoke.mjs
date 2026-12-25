// Opt-in real Cloudinary raw attachment smoke. Use a dedicated staging
// Cloudinary account; creates and deletes one randomly named synthetic file.
// No employee data, database access, API tokens or signed URLs are printed.
import assert from 'node:assert/strict';
if(process.env.REQUESTS_STORAGE_SMOKE!=='1')throw new Error('Set REQUESTS_STORAGE_SMOKE=1 only for an authorized staging storage account');
const {config}=await import('../src/config.js');
const {createAttachmentStore}=await import('../src/services/attachmentStore.js');
const {parseAttachment}=await import('../src/services/employeeAttachments.js');
const cfg=config.cloudinary;
assert.ok(cfg.cloudName&&cfg.apiKey&&cfg.apiSecret,'Staging storage credentials are required');
assert.match(cfg.cloudName,/^[A-Za-z0-9_-]+$/,'Invalid cloud name');
const bytes=Buffer.from('%PDF-1.4\nSynthetic Requests staging smoke; no employee data.\n%%EOF');
const file=parseAttachment({fileName:'requests-smoke.pdf',documentType:'Storage smoke',direction:'incoming',fileBase64:bytes.toString('base64')});
const store=createAttachmentStore({namespace:'request-files'});
const id=await store.upload(file);
try{
 // Raw authenticated assets must not be readable via either unsigned URL.
 for(const delivery of ['upload','authenticated']){
  const url='https://res.cloudinary.com/'+cfg.cloudName+'/raw/'+delivery+'/'+id;
  const response=await fetch(url,{signal:AbortSignal.timeout(15000),redirect:'manual'});
  await response.body?.cancel();
  assert.ok([401,403,404].includes(response.status),'Unsigned '+delivery+' delivery was not denied: '+response.status);
 }
 assert.ok((await store.download(id)).equals(bytes),'Authenticated download must return exact uploaded bytes');
 console.log('PASS: unsigned delivery denied and authenticated download returned exact synthetic bytes.');
}finally{
 await store.delete(id);
 console.log('Synthetic staging attachment deleted.');
}
