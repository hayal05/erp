import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { AlignmentType, Document, Packer, Paragraph, TextRun } from 'docx';
const require=createRequire(import.meta.url);
const font=require.resolve('@expo-google-fonts/noto-sans-ethiopic/400Regular/NotoSansEthiopic_400Regular.ttf');
const boldFont=require.resolve('@expo-google-fonts/noto-sans-ethiopic/700Bold/NotoSansEthiopic_700Bold.ttf');
const ink='#172b4d';
const recipient=letter=>`To: ${letter.employeeName} (${letter.employeeCode})`;
const reference=letter=>`Reference: ${letter.reference}    Date: ${letter.issuedOn}`;
function assertIssued(letter){if(letter.status!=='issued'||!letter.reference||!letter.issuedOn)throw new Error('Only issued letters may be exported');}
export function letterPdf(letter){
 assertIssued(letter);
 return new Promise((resolve,reject)=>{
  const doc=new PDFDocument({size:'A4',margin:54,info:{Title:letter.subject,Author:letter.companyName}});
  const chunks=[];doc.on('data',chunk=>chunks.push(chunk));doc.once('end',()=>resolve(Buffer.concat(chunks)));doc.once('error',reject);
  doc.font(boldFont).fontSize(19).fillColor(ink).text(letter.companyName,{align:'center'});
  if(letter.letterhead)doc.font(font).fontSize(10).text(letter.letterhead,{align:'center',lineGap:2});
  doc.moveDown(.6);const y=doc.y;doc.moveTo(54,y).lineTo(doc.page.width-54,y).strokeColor(ink).lineWidth(1).stroke();doc.moveDown(.7);
  doc.font(font).fontSize(10).text(reference(letter),{align:'right'}).moveDown(.8);
  doc.fontSize(11).text(recipient(letter)).moveDown(.6);
  doc.font(boldFont).fontSize(13).text(letter.subject).moveDown(.7);
  doc.font(font).fontSize(11).fillColor('#17212b').text(letter.body,{lineGap:3});
  if(doc.y+95>doc.page.height-54)doc.addPage();
  doc.moveDown(1.2).text('Sincerely,').moveDown(.9);
  doc.font(boldFont).text(letter.signatoryName);doc.font(font).text(letter.signatoryTitle);
  doc.end();
 });
}
const para=(text,{bold=false,size=22,align,after=100,before=0,keepNext=false}={})=>new Paragraph({
 alignment:align,spacing:{after,before},keepNext,children:[new TextRun({text,bold,size,font:'Noto Sans Ethiopic',color:'172B4D'})]
});
export function letterWord(letter){
 assertIssued(letter);
 const contents=[
  para(letter.companyName,{bold:true,size:36,align:AlignmentType.CENTER,keepNext:true}),
  ...letter.letterhead.split('\n').filter(Boolean).map(line=>para(line,{size:20,align:AlignmentType.CENTER,keepNext:true})),
  para(reference(letter),{size:20,align:AlignmentType.RIGHT,before:120,after:240,keepNext:true}),
  para(recipient(letter),{keepNext:true}),para(letter.subject,{bold:true,size:26,after:220,keepNext:true}),
  ...letter.body.split('\n').map(line=>para(line,{after:line?80:100})),
  para('Sincerely,',{before:200,after:280,keepNext:true}),
  para(letter.signatoryName,{bold:true,keepNext:true}),para(letter.signatoryTitle),
 ];
 return Packer.toBuffer(new Document({title:letter.subject,creator:letter.companyName,sections:[{properties:{page:{size:{width:11906,height:16838},margin:{top:1080,bottom:1080,left:1080,right:1080}}},children:contents}]}));
}
