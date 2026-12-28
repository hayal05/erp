import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitWithin, compressToTarget, describeCameraError, PREFERRED_BYTES, prepareProfilePhoto, PROFILE_PHOTO_SOURCE_LIMIT } from '../src/api/image.js';

// Fake encoder: size grows with pixels and quality, like a JPEG.
const fake = (k) => async (w, h, q) => ({ size: Math.round(w * h * q * k), w, h, q });

test('fitWithin scales the longer side down, keeps ratio, never scales up', () => {
  assert.deepEqual(fitWithin(1920, 1080, 960), { width: 960, height: 540 });
  assert.deepEqual(fitWithin(1080, 1920, 960), { width: 540, height: 960 });
  assert.deepEqual(fitWithin(640, 480, 960), { width: 640, height: 480 });
  assert.deepEqual(fitWithin(0, 0, 960), { width: 1, height: 1 });
});

test('compressToTarget picks the highest quality that fits the limit', async () => {
  const r = await compressToTarget(fake(0.35), 1280, 720);
  assert.ok(r.blob.size <= PREFERRED_BYTES, `size ${r.blob.size}`);
  assert.equal(r.width, 960);
  assert.ok(r.quality > 0.4 && r.quality <= 0.92);
});

test('compressToTarget uses top quality when it already fits', async () => {
  const r = await compressToTarget(fake(0.05), 640, 480);
  assert.equal(r.quality, 0.92);
});

test('compressToTarget shrinks the picture when the lowest quality is still too big', async () => {
  const r = await compressToTarget(fake(2), 1920, 1080);
  assert.ok(r.blob.size <= PREFERRED_BYTES, `size ${r.blob.size}`);
  assert.ok(r.width < 960);
});

test('compressToTarget terminates at the smallest size even if nothing fits', async () => {
  const r = await compressToTarget(fake(1e6), 1920, 1080);
  assert.equal(r.width, 320);
  assert.equal(r.quality, 0.4);
});

test('describeCameraError gives friendly text and hides raw errors', () => {
  assert.match(describeCameraError({ name: 'NotAllowedError' }), /blocked/);
  assert.match(describeCameraError({ name: 'NotFoundError' }), /No front camera/);
  assert.match(describeCameraError({ name: 'NotReadableError' }), /busy/);
  assert.match(describeCameraError(new Error('unsupported')), /secure/);
  assert.doesNotMatch(describeCameraError({ name: 'Weird', message: 'secret detail' }), /secret/);
});

test('profile photo chooser rejects unsupported or oversized source files before decoding',async()=>{
 await assert.rejects(prepareProfilePhoto({size:0,name:'portrait.jpg',type:'image/jpeg'}),/10 MB/);
 await assert.rejects(prepareProfilePhoto({size:PROFILE_PHOTO_SOURCE_LIMIT+1,name:'portrait.jpg',type:'image/jpeg'}),/10 MB/);
 await assert.rejects(prepareProfilePhoto({size:200,name:'document.pdf',type:'application/pdf'}),/JPG, PNG or WebP/);
 await assert.rejects(prepareProfilePhoto({size:200,name:'fake.jpg',type:'text/html'}),/JPG, PNG or WebP/);
});

test('profile photo preparation decodes, scales and re-encodes a selected image as JPEG',async t=>{
 const originalImage=globalThis.Image,originalDocument=globalThis.document;
 const source=Object.assign(new Blob(['synthetic png input'],{type:'image/png'}),{name:'portrait.png'});
 let drawn,encoded;
 const origRevoke=URL.revokeObjectURL.bind(URL);
 const revoke=t.mock.method(URL,'revokeObjectURL',url=>origRevoke(url));
 globalThis.Image=class {naturalWidth=2000;naturalHeight=1500;async decode(){}};
 globalThis.document={createElement:tag=>{
  assert.equal(tag,'canvas');
  const canvas={width:0,height:0,getContext:()=>({fillRect(){},drawImage(_image,x,y,w,h){drawn={x,y,w,h};}}),toBlob(callback,type,quality){
   encoded={type,quality,width:canvas.width,height:canvas.height};callback(new Blob([new Uint8Array(8192)],{type}));
  }};
  return canvas;
 }};
 try{
  const photo=await prepareProfilePhoto(source);
  assert.equal(photo.type,'image/jpeg');assert.equal(photo.size,8192);
  assert.deepEqual(drawn,{x:0,y:0,w:960,h:720});assert.equal(encoded.width,960);assert.equal(encoded.height,720);
  assert.equal(encoded.type,'image/jpeg');assert.equal(revoke.mock.callCount(),1);
 }finally{if(originalImage===undefined)delete globalThis.Image;else globalThis.Image=originalImage;if(originalDocument===undefined)delete globalThis.document;else globalThis.document=originalDocument;}
});
