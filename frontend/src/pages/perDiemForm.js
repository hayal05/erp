import {parseMoney,formatMoney} from '../api/money.js';
import {isTripDate,tripDays,perDiemQuote,perDiemTravelTypes,perDiemStatuses,perDiemPaymentMethods,perDiemPaymentStatuses,perDiemSettlementStatuses,perDiemReconciliationQuote} from '../../../shared/perDiem.mjs';
export const travelOptions=perDiemTravelTypes.map(value=>({value,label:value==='domestic'?'Domestic':'International'}));
export const statusOptions=perDiemStatuses.map(value=>({value,label:value==='pending'?'Pending approval':value[0].toUpperCase()+value.slice(1)}));
export const travelLabel=value=>travelOptions.find(x=>x.value===value)?.label??value;
export const statusLabel=value=>statusOptions.find(x=>x.value===value)?.label??value;
export const statusTone=value=>value==='pending'?'warn':value==='approved'?'info':['rejected','cancelled'].includes(value)?'danger':'neutral';
export const positiveId=id=>Number.isSafeInteger(id)&&id>0;
export const moneyText=value=>formatMoney(value);
export function formatPerDiemTotal(minor){
  const n=BigInt(minor??0);
  return (n/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,',')+'.'+String(n%100n).padStart(2,'0');
}
export function draftForm(request){
  return {purpose:request?.purpose??'',departureDate:request?.departureDate??'',returnDate:request?.returnDate??'',eligibleDays:request?String(request.eligibleDays):'',
    override:!!request&&request.dailyRateMinor!==request.configuredRateMinor,amount:request?formatMoney(request.dailyRateMinor):'',overrideReason:request?.overrideReason??'',remarks:request?.remarks??''};
}
export function updateTripDate(form,key,value){
  const previous=tripDays(form.departureDate,form.returnDate),next={...form,[key]:value},days=tripDays(next.departureDate,next.returnDate);
  if(!form.eligibleDays||Number(form.eligibleDays)===previous)next.eligibleDays=days===null?'':String(days);
  return next;
}
export function parseDraft(form,employee,rate,version=null){
  const fields={};let dailyRateMinor=rate?.dailyRateMinor;
  if(!positiveId(employee?.id))fields.employeeId='Select an employee';
  if(!positiveId(rate?.id)||!positiveId(rate?.version))fields.rateId='Select a configured rate';
  if(!form.purpose.trim()||form.purpose.trim().length>1000)fields.purpose='Enter a purpose of 1–1000 characters';
  if(!isTripDate(form.departureDate))fields.departureDate='Select a valid departure date';
  if(!isTripDate(form.returnDate)||form.returnDate<form.departureDate)fields.returnDate='Select a return date on or after departure';
  const days=tripDays(form.departureDate,form.returnDate),eligibleDays=Number(form.eligibleDays);
  if(!/^\d+$/.test(form.eligibleDays)||!Number.isSafeInteger(eligibleDays)||eligibleDays<1||(days!==null&&eligibleDays>days))fields.eligibleDays='Enter whole eligible days within the trip duration';
  if(form.override){
    if(!employee?.canOverride)fields.dailyRateMinor='You do not have permission to override this rate';
    else try{dailyRateMinor=parseMoney(form.amount);if(!dailyRateMinor)throw new Error('Enter a positive rate');if(dailyRateMinor===rate?.dailyRateMinor)throw new Error('Use the configured rate instead of an identical override');}catch(e){fields.dailyRateMinor=e.message;}
    if(!form.overrideReason.trim()||form.overrideReason.trim().length>1000)fields.overrideReason='Enter a reason of 1–1000 characters';
  }
  if(form.remarks.length>1000)fields.remarks='Must be at most 1000 characters';
  let quote=null;
  if(!fields.rateId&&!fields.dailyRateMinor&&!fields.departureDate&&!fields.returnDate&&!fields.eligibleDays){
    try{quote=perDiemQuote({...form,eligibleDays,dailyRateMinor});}catch(e){fields.dailyRateMinor=e.message;}
  }
  return {fields,quote,body:{...(version===null?{employeeId:employee?.id}:{version}),rateId:rate?.id,rateVersion:rate?.version,
    purpose:form.purpose.trim(),departureDate:form.departureDate,returnDate:form.returnDate,eligibleDays,remarks:form.remarks.trim(),
    ...(form.override?{dailyRateMinor,overrideReason:form.overrideReason.trim()}:{})}};
}
export function rateForm(rate){
  return {destination:rate?.destination??'',travelType:rate?.travelType??'domestic',amount:rate?formatMoney(rate.dailyRateMinor):'',description:rate?.description??'',active:rate?.active??true};
}
export function parseRateForm(form,rate){
  const fields={};let dailyRateMinor;
  if(!form.destination.trim()||form.destination.trim().length>160)fields.destination='Enter a destination of 1–160 characters';
  if(!perDiemTravelTypes.includes(form.travelType))fields.travelType='Select a travel type';
  if(form.description.length>1000)fields.description='Must be at most 1000 characters';
  try{dailyRateMinor=parseMoney(form.amount);if(!dailyRateMinor)throw new Error('Enter a positive rate');}catch(e){fields.dailyRateMinor=e.message;}
  return {fields,body:{destination:form.destination.trim(),travelType:form.travelType,dailyRateMinor,description:form.description.trim()||null,
    ...(rate?{version:rate.version,active:form.active}:{description:form.description.trim()})}};
}

const paymentLabels={awaiting:'Awaiting advance',recorded:'Advance recorded',not_required:'No advance',not_applicable:'Not applicable'};
const methodLabels={bank_transfer:'Bank transfer',cash:'Cash',other:'Other'};
export const paymentOptions=perDiemPaymentStatuses.map(value=>({value,label:paymentLabels[value]}));
export const paymentMethods=perDiemPaymentMethods.map(value=>({value,label:methodLabels[value]}));
export const paymentLabel=value=>paymentLabels[value]??'—';
export const paymentMethodLabel=value=>methodLabels[value]??'—';
export function advanceForm(request){
  return {amount:formatMoney(request.totalMinor),paidOn:request.companyToday??'',paymentMethod:'',paymentReference:'',note:'',confirmed:false};
}
export function parseAdvance(form,request){
  const fields={};let amountMinor;
  try{amountMinor=parseMoney(form.amount);if(amountMinor<=0||amountMinor>request.totalMinor)throw new Error('Enter an amount greater than zero and within the approved total');}
  catch(e){fields.amountMinor=e.message;}
  if(!isTripDate(form.paidOn)||form.paidOn<request.approvalDate||form.paidOn>request.companyToday)fields.paidOn='Select a date between approval and today';
  if(!perDiemPaymentMethods.includes(form.paymentMethod))fields.paymentMethod='Select the payment method';
  if(!form.paymentReference.trim()||form.paymentReference.trim().length>200)fields.paymentReference='Enter a payment reference of 1–200 characters';
  if(form.note.length>1000)fields.note='Must be at most 1000 characters';
  if(!form.confirmed)fields.confirmed='Confirm that the advance has actually been paid';
  return {fields,body:{version:request.version,amountMinor,paidOn:form.paidOn,paymentMethod:form.paymentMethod,
    paymentReference:form.paymentReference.trim(),note:form.note.trim(),confirmed:form.confirmed}};
}

const settlementLabels={unreconciled:'Unreconciled',pending:'Awaiting confirmation',settled:'Settled',not_applicable:'Not applicable'};
export const settlementOptions=perDiemSettlementStatuses.map(value=>({value,label:settlementLabels[value]}));
export const settlementLabel=value=>settlementLabels[value]??'—';
export const balanceDirection=balance=>balance>0?'additional_payment':balance<0?'refund':'no_transfer';
export const balanceLabel=balance=>balance>0?'Additional payment':balance<0?'Refund to company':'No transfer';
export function reconciliationForm(request){
  const saved=request.reconciliation;
  return {noTravel:!!saved&&!saved.actualDepartureDate,actualDepartureDate:saved?saved.actualDepartureDate??'':request.departureDate,
    actualReturnDate:saved?saved.actualReturnDate??'':request.returnDate,actualEligibleDays:String(saved?.actualEligibleDays??request.eligibleDays),
    reason:saved?.reason??'',evidenceReference:saved?.evidenceReference??''};
}
export function updateActualTripDate(form,key,value){
  const previous=tripDays(form.actualDepartureDate,form.actualReturnDate),next={...form,[key]:value};
  const days=tripDays(next.actualDepartureDate,next.actualReturnDate);
  if(!form.actualEligibleDays||Number(form.actualEligibleDays)===previous)next.actualEligibleDays=days===null?'':String(days);
  return next;
}
export function parseReconciliation(form,request){
  const fields={},actualDepartureDate=form.noTravel?null:form.actualDepartureDate,actualReturnDate=form.noTravel?null:form.actualReturnDate;
  const actualEligibleDays=form.noTravel?0:Number(form.actualEligibleDays);
  if(!form.noTravel){
    if(!isTripDate(actualDepartureDate))fields.actualDepartureDate='Select the actual departure date';
    if(!isTripDate(actualReturnDate)||actualReturnDate<actualDepartureDate||actualReturnDate>request.companyToday)
      fields.actualReturnDate='Select an actual return date between departure and today';
    if(!/^\d+$/.test(form.actualEligibleDays)||!Number.isSafeInteger(actualEligibleDays)||actualEligibleDays<0)fields.actualEligibleDays='Enter whole eligible days (zero or more)';
  }
  if(!form.reason.trim()||form.reason.trim().length>1000)fields.reason='Enter a reason of 1–1000 characters';
  if(!form.evidenceReference.trim()||form.evidenceReference.trim().length>200)fields.evidenceReference='Enter a supporting record reference of 1–200 characters';
  let quote=null;
  if(!fields.actualDepartureDate&&!fields.actualReturnDate&&!fields.actualEligibleDays){
    try{quote=perDiemReconciliationQuote({actualDepartureDate,actualReturnDate,actualEligibleDays,dailyRateMinor:request.dailyRateMinor,advanceMinor:request.advanceMinor});}
    catch(e){fields.actualEligibleDays=e.message;}
  }
  return {fields,quote,body:{version:request.version,actualDepartureDate,actualReturnDate,actualEligibleDays,
    reason:form.reason.trim(),evidenceReference:form.evidenceReference.trim()}};
}
export function settlementForm(request){
  return {settlementDate:request.companyToday??'',paymentMethod:'',paymentReference:'',note:'',confirmed:false};
}
export function parseSettlement(form,request){
  const fields={},balance=request.reconciliation?.balanceMinor,direction=balanceDirection(balance);
  if(!Number.isSafeInteger(balance))fields.amountMinor='Reload the reconciliation balance';
  if(balance!==0){
    if(!isTripDate(form.settlementDate)||form.settlementDate<request.settlementEarliest||form.settlementDate>request.companyToday)
      fields.settlementDate='Choose a date from approval, return and advance payment through today';
    if(!perDiemPaymentMethods.includes(form.paymentMethod))fields.paymentMethod='Select the method';
    if(!form.paymentReference.trim()||form.paymentReference.trim().length>200)fields.paymentReference='Enter the actual transfer or refund reference';
  }
  if(form.note.length>1000)fields.note='Must be at most 1000 characters';
  if(!form.confirmed)fields.confirmed='Confirm the actual settlement or that no transfer is needed';
  return {fields,body:{version:request.version,amountMinor:Math.abs(balance),direction,note:form.note.trim(),confirmed:form.confirmed,
    ...(balance!==0?{settlementDate:form.settlementDate,paymentMethod:form.paymentMethod,paymentReference:form.paymentReference.trim()}:{})}};
}
