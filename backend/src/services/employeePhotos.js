import {HttpError} from '../middleware/error.js';
export const MAX_EMPLOYEE_PHOTO_BYTES=200*1024;
export const MAX_EMPLOYEE_PHOTO_BASE64=4*Math.ceil(MAX_EMPLOYEE_PHOTO_BYTES/3);
const badPhoto=()=>new HttpError(400,'Choose a valid JPEG profile photo (up to 960 × 960 pixels)','bad_photo');

// Canvas encodes portraits as JPEG. Check the bounded frame header, scan marker
// and end marker before accepting bytes; never serve arbitrary file types.
function validJpeg(bytes){
 if(bytes.length<10||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return false;
 let at=2,frame=false;
 while(at<bytes.length-2){
  if(bytes[at++]!==255)return false;
  while(bytes[at]===255)at++;
  const marker=bytes[at++];
  if(marker===0xda){
   if(at+2>bytes.length)return false;
   const length=bytes.readUInt16BE(at);
   return frame&&length>=6&&at+length<bytes.length-2;
  }
  if(marker===0||marker===0xd8||marker===0xd9||at+2>bytes.length)return false;
  const length=bytes.readUInt16BE(at);
  if(length<2||at+length>bytes.length-2)return false;
  if([0xc0,0xc1,0xc2].includes(marker)){
   if(frame||length<11||bytes[at+2]!==8)return false;
   const height=bytes.readUInt16BE(at+3),width=bytes.readUInt16BE(at+5),components=bytes[at+7];
   if(!height||!width||width>960||height>960||![1,3].includes(components)||length!==8+3*components)return false;
   frame=true;
  }
  at+=length;
 }
 return false;
}
export function parseEmployeePhoto(body){
 const data=body?.fileBase64,version=body?.version;
 if(!Number.isSafeInteger(version)||version<0||version>=2147483647)throw new HttpError(400,'Invalid photo version','validation');
 if(typeof data!=='string'||!data.length||data.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))throw badPhoto();
 if(data.length>MAX_EMPLOYEE_PHOTO_BASE64)throw new HttpError(413,'Profile photos must be 200 KB or smaller after compression','photo_too_large');
 const bytes=Buffer.from(data,'base64');
 if(bytes.length>MAX_EMPLOYEE_PHOTO_BYTES)throw new HttpError(413,'Profile photos must be 200 KB or smaller after compression','photo_too_large');
 if(bytes.toString('base64')!==data||!validJpeg(bytes))throw badPhoto();
 return {version,bytes};
}
export function sendEmployeePhoto(res,bytes){
 res.set('Cache-Control','no-store').set('Content-Type','image/jpeg').set('Content-Disposition','inline; filename="profile-photo.jpg"').set('X-Content-Type-Options','nosniff');
 res.send(Buffer.from(bytes));
}
