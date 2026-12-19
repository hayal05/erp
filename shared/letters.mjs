// Only the server fills placeholders, using authorized employee and source records.
// The keys and supported kinds are shared by the API and the template editor.
export const LETTER_KINDS = [
  ['promotion','Promotion'], ['demotion','Demotion'], ['lateral_transfer','Lateral transfer'],
  ['termination','Termination'], ['suspension','Suspension'], ['resignation','Resignation acknowledgement'],
  ['employment_confirmation','Employment confirmation'], ['training_nomination','Training nomination'],
  ['experience_certificate','Experience certificate'], ['custom','Custom letter'],
];
export const LETTER_LABELS = Object.fromEntries(LETTER_KINDS);
export const PROGRESS_LETTERS = ['promotion','demotion','lateral_transfer'];
export const STATUS_LETTERS = {termination:['terminate','terminated'],suspension:['suspend','suspended'],resignation:['resign','resigned']};
export const requiresLetterSource = kind => PROGRESS_LETTERS.includes(kind) || Object.hasOwn(STATUS_LETTERS,kind) || kind==='training_nomination';
const commonTokens=['company_name','employee_name','employee_code','department','position','employment_start','employment_status'];
const progressTokens=['event_date','previous_department','previous_position','previous_grade','new_department','new_position','new_grade','event_reason'];
export const letterTokens = kind => [...commonTokens,...(PROGRESS_LETTERS.includes(kind)?progressTokens:
 Object.hasOwn(STATUS_LETTERS,kind)?['event_date','event_reason']:kind==='training_nomination'?['training_title','training_provider','training_start','training_end','training_type']:[])];
const tokenPattern = /\{\{\s*([a-z_]+)\s*\}\}/g;
export function templateProblem(kind, text) {
 const allowed=new Set(letterTokens(kind));
 const unknown=[...text.matchAll(tokenPattern)].find(m=>!allowed.has(m[1]));
 if(unknown)return 'Unknown or unsupported placeholder: '+unknown[0];
 if(/\{\{|\}\}/.test(text.replace(tokenPattern,'')))return 'Use placeholders in the form {{employee_name}}';
 return '';
}
export function fillLetterTemplate(kind,text,data) {
 const problem=templateProblem(kind,text);
 if(problem)throw new Error(problem);
 return text.replace(tokenPattern,(_,key)=>String(data[key]??'Not recorded'));
}
