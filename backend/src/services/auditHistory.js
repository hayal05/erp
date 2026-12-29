import {permissionScope} from './accessScope.js';
import {hasPermission} from './permissions.js';
import {REQUEST_AUDIT_FIELDS,canReadDepartmentRequestAudit} from './departmentRequestAudit.js';
// Registry identifiers and field allowlists are server constants, never interpolated user input.
const HR=['audit.hr'],FIN=['audit.finance'],BOTH=['audit.hr','audit.finance'];
const salary=['basicMinor','allowanceMinor','allowanceTaxable','allowancePensionable','pensionApplies','allowances','benefits'];
export const AUDIT_RECORDS={
 department_request:{table:'department_requests',entity:'department_request',domains:BOTH,read:'requests.inbox.read',fields:REQUEST_AUDIT_FIELDS.department_request},
 department_request_type:{table:'department_request_types',entity:'department_request_type',domains:BOTH,read:'requests.types.manage',fields:REQUEST_AUDIT_FIELDS.department_request_type},
 custom_access_role:{table:'custom_access_roles',entity:'custom_access_role',domains:['audit.access'],read:'access.manage',fields:['name','activities']},
 custom_access_grant:{table:'custom_access_grants',entity:'custom_access_grant',domains:['audit.access'],read:'access.manage',fields:['userId','employeeId','roleName','scopeType','departmentIds','employeeIds','roleId']},
 employee_attachment:{table:'employee_attachments',entity:'employee_attachment',domains:HR,read:'employees.manage',fields:['employeeId','direction','documentType','fileName','byteSize']},
 retirement_settings:{table:'retirement_settings',entity:'retirement_settings',domains:HR,read:'employees.manage',singleton:true,fields:['retirementAge']},
 vacancy:{table:'internal_vacancies',entity:'vacancy',domains:HR,read:'vacancies.manage',fields:['title','description','departmentId','positionId','closingOn','status']},
 vacancy_application:{table:'vacancy_applications',entity:'vacancy_application',domains:HR,read:'vacancies.review',fields:['vacancyId','status']},
 employee:{table:'employees',entity:'employee',domains:HR,read:'employees.manage',fields:['employeeCode','fullName','gender','dateOfBirth','fieldOfStudy','username','email','phone','departmentId','departmentName','positionId','positionName','jobGradeId','jobTitle','startDate','employmentType','shiftId','status','inactiveKind','probationDays','progressId','kind','salaryApplied','byteSize']},
 department:{table:'departments',entity:'department',domains:HR,read:'organization.manage',fields:['name']},
 position:{table:'positions',entity:'position',domains:HR,read:'organization.manage',fields:['name','departmentId','gradeId','gradeName',...salary]},
 salary_profile:{table:'employees',entity:'salary_profile',domains:HR,read:'salary_profiles.manage',fields:salary},
 attendance_record:{table:'attendance_records',entity:'attendance_record',domains:HR,read:'attendance.manage',fields:['status','checkInTime','checkOutTime','lateMinutes']},
 training_call:{table:'training_calls',entity:'training_call',domains:HR,read:'training.calls.manage',fields:['title','provider','trainingType','employeeIds','selectedEmployeeCount','startOn','endOn','nominationDeadline','description','status']},
 training_record:{table:'training_records',entity:'training_record',domains:HR,read:'training.records.manage',fields:['employeeId','callId','title','provider','startOn','endOn','status','remarks']},
 leave_type:{table:'leave_types',entity:'leave_type',domains:HR,read:'leave.types.manage',fields:['name','defaultDays','isPaid','hasBalance','active','effectiveYear']},
 leave_request:{table:'leave_requests',entity:'leave_request',domains:HR,read:'leave.manage',fields:['employeeId','status','startDate','endDate','days','remarks','leaveTypeId']},
 payroll_period:{table:'payroll_periods',entity:'payroll_period',domains:BOTH,read:'payroll.read',fields:['month','employeeCount','from','to','paidOn','periodId','employeeId','basicMinor','allowanceMinor','benefitMinor','grossMinor','incomeTaxMinor','employeePensionMinor','employerPensionMinor','otherDeductionsMinor','netMinor','taxableIncomeMinor','otherTaxMinor','pensionableMinor','employerCostMinor']},
 access_employee:{table:'employees',entity:'access_grant',domains:['audit.access'],read:'access.manage',fields:['userId','accessRole','bootstrap']},
 announcement:{table:'announcements',entity:'announcement',domains:HR,read:'announcements.manage',fields:['title','status','fromStatus','toStatus']},
 settlement_period:{table:'payroll_periods',entity:'payroll_settlement',domains:FIN,read:'settlements.manage',fields:['periodId','kind','amountMinor','paymentDate','reference']},
 payroll_settings:{table:'payroll_settings',entity:'payroll_settings',domains:BOTH,read:'payroll_settings.read',singleton:true,fields:['taxBase','pensionBase','employeePensionRate','companyPensionRate','absenceDeductionEnabled','unpaidLeaveDeductionEnabled','currencyCode']},
};
export const EMPLOYEE_AUDIT_PERMISSIONS=['employees.manage','employees.photos.manage','employees.status.manage','employees.progress.read'];
export const canReadAudit=(user,type)=>{if(Object.hasOwn(REQUEST_AUDIT_FIELDS,type))return canReadDepartmentRequestAudit(user,type);const c=AUDIT_RECORDS[type];return !!c&&(type!=='leave_type'||permissionScope(user,'leave.types.manage')===null)&&(type!=='training_call'||permissionScope(user,'training.calls.manage')===null)&&(type==='employee'?EMPLOYEE_AUDIT_PERMISSIONS.some(p=>hasPermission(user,p)):hasPermission(user,c.read))&&c.domains.some(p=>hasPermission(user,p));};
function value(v){
 if(v===null||['string','number','boolean'].includes(typeof v))return typeof v==='string'?v.slice(0,500):v;
 if(Array.isArray(v)&&v.length>0&&v.length<=60&&v.every(x=>x&&typeof x.type==='string'&&Number.isSafeInteger(x.amountMinor)&&typeof x.taxable==='boolean'))return v.map(x=>`${x.type}: ${(x.amountMinor/100).toFixed(2)} (${x.taxable?'taxable':'not taxable'})`).join('; ').slice(0,500);
 if(Array.isArray(v)&&v.length<=20&&v.every(x=>['string','number','boolean'].includes(typeof x)))return v;
 return '[Structured value omitted]';
}
export function auditChanges(details,fields){
 const out=[];const changes=details?.changes;
 if(changes&&typeof changes==='object')for(const key of fields){
  const c=changes[key];if(c&&typeof c==='object'&&(Object.hasOwn(c,'from')||Object.hasOwn(c,'to')))out.push({field:key,from:value(c.from??null),to:value(c.to??null)});
 }
 for(const key of fields)if(Object.hasOwn(details||{},key)&&!out.some(c=>c.field===key))out.push({field:key,value:value(details[key])});
 return out;
}
