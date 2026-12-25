import {HttpError} from '../middleware/error.js';
import {parse} from '../middleware/validate.js';
import {analyticsMonths,comparisonMonth} from '../../../shared/analyticsPeriods.mjs';
import {companyDate} from './attendance.js';
import {analyticsCatalog,payrollAnalyticsLookups,payrollAnalyticsSchema,readPayrollAnalytics,financialAnalyticsDefinitions,readFinancialAnalytics} from './reportAnalytics.js';
import {workforceAnalyticsCatalog,workforceAnalyticsDefinitions,workforceAnalyticsLookups,workforceSnapshotSchema,workforcePeriodSchema,readWorkforceAnalytics,workforceRange} from './workforceAnalytics.js';
import {operationsCatalog,operationsDefinitions,operationsSchema,operationsLookups,readOperations} from './operationsAnalytics.js';
import {loanSettlementCatalog,loanSettlementDefinitions,loanSettlementSchema,loanSettlementLookups,readLoanSettlement} from './loanSettlementAnalytics.js';
import {requestReportPermission,requestAnalyticsDefinition,requestAnalyticsCatalog,requestAnalyticsSchema,requestReportLookups,readRequestAnalytics} from './departmentRequestReports.js';
import {perDiemAnalyticsCatalog,perDiemAnalyticsDefinitions,perDiemAnalyticsSchema,perDiemAnalyticsLookups,readPerDiemAnalytics} from './perDiemAnalytics.js';

// One registry for JSON analytics and exports. All readers still apply their
// original activity-specific scopes and saved-data semantics.
export const analyticsRegistry=[
  {id:'payroll-overview',permissions:['payroll.read'],schema:payrollAnalyticsSchema,lookups:payrollAnalyticsLookups,read:readPayrollAnalytics,payroll:true},
  ...financialAnalyticsDefinitions.map(def=>({id:def.id,permissions:[def.permission],schema:payrollAnalyticsSchema,payroll:true,
    lookups:user=>payrollAnalyticsLookups(user,def.permission),read:(user,filters)=>readFinancialAnalytics(user,filters,def)})),
  ...workforceAnalyticsDefinitions.map(def=>({id:def.id,permissions:def.permissions,schema:def.snapshot?workforceSnapshotSchema:workforcePeriodSchema,
    lookups:user=>workforceAnalyticsLookups(user,def),read:(user,filters)=>readWorkforceAnalytics(user,def,filters),snapshot:!!def.snapshot})),
  ...operationsDefinitions.map(def=>({id:def.id,permissions:[def.permission],schema:operationsSchema(def),annual:!!def.annual,allowFuture:def.id!=='attendance-intelligence',
    lookups:user=>operationsLookups(user,def),read:(user,filters)=>readOperations(user,def,filters)})),
  ...loanSettlementDefinitions.map(def=>({id:def.id,permissions:[def.permission],schema:loanSettlementSchema(def),snapshot:!!def.snapshot,
    allowFuture:def.id==='settlement-liabilities',lookups:user=>loanSettlementLookups(user,def),read:(user,filters)=>readLoanSettlement(user,def,filters)})),
  {id:requestAnalyticsDefinition.id,permissions:[requestReportPermission],schema:requestAnalyticsSchema,lookups:requestReportLookups,read:readRequestAnalytics},
  ...perDiemAnalyticsDefinitions.map(def=>({id:def.id,permissions:['per_diem.read'],schema:perDiemAnalyticsSchema(def),snapshot:!!def.snapshot,
    lookups:user=>perDiemAnalyticsLookups(user,def),read:(user,filters)=>readPerDiemAnalytics(user,def,filters)})),
];
export function availableAnalytics(user){
  return [...analyticsCatalog(user),...workforceAnalyticsCatalog(user),...operationsCatalog(user),...loanSettlementCatalog(user),...perDiemAnalyticsCatalog(user),...requestAnalyticsCatalog(user)];
}
export function authorizedAnalysis(user,id){
  const metadata=availableAnalytics(user).find(item=>item.id===id);
  const definition=analyticsRegistry.find(item=>item.id===id);
  if(!metadata||!definition)throw new HttpError(403,'You do not have access to this analysis','forbidden');
  return {...definition,...metadata};
}
export function presetFilters(def,raw,today=companyDate()){
  // Saved filters use the same schema as a normal query. Reject unknown keys
  // rather than unintentionally saving a different filter selection.
  if(raw==null||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(key=>!Object.hasOwn(def.schema,key)))
    throw new HttpError(400,'Invalid analytics filters','validation');
  const {value,errors}=parse(def.schema,raw,{coerce:true});
  if(errors)throw new HttpError(400,'Invalid analytics filters','validation',{fields:errors});
  if(def.payroll){
    try{analyticsMonths(value.fromMonth,value.toMonth);comparisonMonth(value.fromMonth,value.comparison);}
    catch(error){throw new HttpError(400,error.message,'validation');}
  }else if(!def.snapshot&&!def.annual)workforceRange(value,today,{allowFuture:!!def.allowFuture});
  return value;
}
