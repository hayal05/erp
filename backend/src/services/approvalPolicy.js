// Only fixed administrative operations may enter the queue. Daily attendance, QR,
// personal profiles/passwords and existing leave decisions do not use this wrapper.
const rules=[
 ['hr','per_diem.rates.manage',/^\/api\/per-diem\/rates(?:\/\d+)?$/, ['per_diem_rates']],
 ['hr','staff_loans.adjust',/^\/api\/staff-loans\/\d+\/(?:pause|resume|reschedule)$/, ['staff_loans','staff_loan_installments','staff_loan_transactions','staff_loan_adjustments','employees']],
 ['hr','staff_loans.types.manage',/^\/api\/staff-loans\/types(?:\/\d+)?$/, ['staff_loan_types']],
 ['hr','training.calls.manage',/^\/api\/training\/calls(?:\/\d+)?$/,['training_calls','training_records','training_call_recipients','employees']],
 ['hr','training.records.manage',/^\/api\/training\/records(?:\/\d+)?$/,['training_calls','training_records','training_call_recipients','employees']],
 ['hr','appraisals.configure',/^\/api\/appraisals\/cycles(?:\/\d+(?:\/(?:assignments|open))?)?$/,['appraisal_assignments','appraisal_cycles','appraisal_template_publications','employees']],
 ['hr','appraisals.configure',/^\/api\/appraisals\/templates\/\d+\/publications$/,['appraisal_template_publications','appraisal_template_ratings','appraisal_template_structures','appraisal_templates']],
 ['hr','appraisals.configure',/^\/api\/appraisals\/templates\/\d+\/structure$/,['appraisal_templates','appraisal_template_structures']],
 ['hr','appraisals.configure',/^\/api\/appraisals\/templates(?:\/\d+)?$/,['appraisal_templates','departments','positions','position_job_grades']],
 ['hr','employees.manage',/^\/api\/employees\/\d+\/attachments$/,['employees']],
 ['hr','employees.photos.manage',/^\/api\/employees\/\d+\/photo$/,['employees','employee_profile_photos']],
 ['hr','employees.manage',/^\/api\/retirement\/settings$/,['retirement_settings']],
 ['hr','vacancies.review',/^\/api\/vacancies\/\d+\/applications\/\d+$/,['vacancy_applications']],
 ['hr','vacancies.manage',/^\/api\/vacancies(?:\/\d+)?$/,['internal_vacancies','positions','departments']],
 ['hr','employees.progress.manage',/^\/api\/employees\/\d+\/progress$/,['employees','positions','position_job_grades','departments','salary_profiles']],
 ['hr','employees.status.manage',/^\/api\/employees\/\d+\/(?:activate|deactivate|suspend|terminate|resign)$/,['employees','users','salary_profiles','positions','departments','shifts']],
 ['hr','employees.manage',/^\/api\/employees(?:\/\d+)?$/,['employees','users','salary_profiles','positions','departments','shifts']],
 ['hr','organization.manage',/^\/api\/positions\/\d+\/grades(?:\/\d+)?$/,['positions','position_job_grades']],
 ['hr','organization.manage',/^\/api\/(?:departments(?:\/\d+(?:\/positions)?)?|positions\/\d+|shifts(?:\/\d+)?|settings\/holidays(?:\/\d+)?)$/,['departments','positions','employees','shifts','holidays']],
 ['hr','salary_profiles.manage',/^\/api\/salary-profiles\/\d+$/,['salary_profiles','employees']],
 ['hr','attendance.manage',/^\/api\/attendance-records\/\d+$/,['attendance_records','employees','shifts']],
 ['hr','leave.types.manage',/^\/api\/leave-admin\/types(?:\/\d+)?$/,['leave_types','leave_type_defaults','leave_balances','leave_requests']],
 ['hr','leave.manage',/^\/api\/leave-admin\/balances$/,['leave_balances','leave_types','employees']],
 ['hr','announcements.manage',/^\/api\/announcements(?:\/\d+)?$/,['announcements']],
 ['finance','payroll_settings.manage',/^\/api\/payroll-settings\/(?:brackets|calculation|attendance-deductions|other-taxes(?:\/\d+)?)$/,['payroll_settings','income_tax_brackets','other_taxes']],
 ['finance','deductions.manage',/^\/api\/deductions(?:\/\d+)?$/,['deduction_items','payroll_periods']],
 ['finance','settlements.manage',/^\/api\/settlements\/\d+\/payments$/,['payroll_settlements','payroll_periods']],
 ['finance','payroll.approve',/^\/api\/payroll\/periods\/\d+\/approve$/,['payroll_periods','payroll_entries','payroll_entry_items','salary_profiles','payroll_settings','income_tax_brackets','other_taxes','deduction_items','attendance_records','leave_requests','leave_types','employees','shifts','holidays']],
 ['finance','payroll.pay',/^\/api\/payroll\/periods\/\d+\/pay$/,['payroll_periods','payroll_entries']],
 ['hr','payroll.prepare',/^\/api\/payroll\/periods(?:\/\d+\/(?:regenerate|entries\/\d+))?$/,['payroll_periods','payroll_entries','payroll_entry_items','salary_profiles','payroll_settings','income_tax_brackets','other_taxes','deduction_items','attendance_records','leave_requests','leave_types','employees','shifts','holidays']],
];
export function approvalPolicy(method,path){
 if(!['POST','PUT','PATCH','DELETE'].includes(method))return null;
 const found=rules.find(r=>r[2].test(path));
 if(!found)return null;
 const policy={department:found[0],permission:found[1],tables:found[3],...(found[1]==='vacancies.review'?{recordScope:{table:'vacancy_applications',id:Number(path.split('/').at(-1))}}:{})};
 if(found[1]==='employees.photos.manage'&&path.endsWith('/photo'))policy.photoOperation={id:Number(path.split('/').at(-2))};
 if(found[1]==='staff_loans.adjust')policy.loanAdjustment={id:Number(path.split('/').at(-2))};
 if(found[1]==='training.calls.manage'||found[1]==='training.records.manage')policy.trainingOperation={kind:found[1],method,id:method==='POST'?null:Number(path.split('/').at(-1))};
 if(['payroll.prepare','payroll.approve','payroll.pay'].includes(policy.permission))policy.loanPayroll={permission:policy.permission,periodId:Number(path.split('/')[4])||null};
 return policy;
}
export const leaveDecision=(method,path)=>method==='POST'&&/^\/api\/leave-admin\/requests\/\d+\/(approve|reject)$/.test(path);
