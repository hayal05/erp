import {dashboardIssueDefinition} from '../../../shared/dashboardIssues.mjs';
export const issueHref=key=>{
 const issue=dashboardIssueDefinition(key);
 return issue?`/hr/${issue.module}?dashboardIssue=${issue.key}`:null;
};
export function issueLocation(pathname,search){
 const key=new URLSearchParams(search).get('dashboardIssue'),issue=dashboardIssueDefinition(key);
 return issue&&['/hr/','/finance/'].some(prefix=>pathname===prefix+issue.module)?issue:null;
}
export function linkWithQuery(path,values){
 const params=new URLSearchParams();
 for(const [key,value] of Object.entries(values))if(value!=null&&value!=='')params.set(key,String(value));
 return params.size?`${path}?${params}`:path;
}
export function positiveId(value){return /^\d+$/.test(value??'')&&Number.isSafeInteger(Number(value))&&Number(value)>0?Number(value):null;}
export function recordHref(key,row){
 switch(key){
  case 'incomplete_attendance':return linkWithQuery('/hr/attendance',{view:'archive',from:row.date,to:row.date,employeeId:row.employeeId,status:'incomplete'});
  case 'missing_salary':case 'probation_ended':case 'probation_upcoming':return linkWithQuery('/hr/employees',{search:row.employeeCode,status:'active'});
  case 'retirement_reached':case 'retirement_upcoming':return linkWithQuery('/hr/retirement',{search:row.employeeCode,status:key==='retirement_reached'?'reached':'within_year'});
  case 'pending_leave':return linkWithQuery('/hr/leave',{employeeId:row.employeeId,status:'pending'});
  case 'pending_vacancy_applications':return linkWithQuery('/hr/vacancies',{vacancyId:row.vacancyId,applicationId:row.recordId});
  case 'pending_letters':return linkWithQuery('/hr/letters',{letterId:row.recordId,status:'pending'});
  case 'employee_approvals':case 'payroll_approvals':case 'other_approvals':return linkWithQuery('/hr/approvals',{requestId:row.recordId});
  case 'unpaid_payroll':return linkWithQuery('/hr/payroll',{period:row.recordId});
  case 'training_upcoming':return linkWithQuery('/hr/training',{callId:row.recordId,title:row.name});
  case 'appraisal_upcoming':return linkWithQuery('/hr/appraisals',{cycleId:row.recordId,search:row.employeeCode});
  case 'loan_overdue':case 'loan_approval':case 'loan_disbursement':return linkWithQuery('/hr/staff-loans',{loanId:row.recordId});
  case 'loan_fund_transfer':return linkWithQuery('/hr/settlements',{loanFundPeriodId:row.recordId});
  case 'per_diem_returned':case 'per_diem_settlement':return linkWithQuery('/hr/per-diem',{perDiemId:row.recordId,view:'settlements'});
  case 'per_diem_approval':case 'per_diem_advance':case 'per_diem_upcoming':return linkWithQuery('/hr/per-diem',{perDiemId:row.recordId});
  case 'requests_overdue':case 'requests_open':case 'requests_upcoming':return linkWithQuery('/hr/requests',{requestId:row.recordId,view:'inbox'});
  default:return null;
 }
}
