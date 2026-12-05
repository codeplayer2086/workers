export const APPROVAL_KINDS = ['publish','place','success','return','archive','release'] as const;
export type ApprovalKind = typeof APPROVAL_KINDS[number];
export const workerCoreMissing = (w: Record<string, any>) => {
  const missing: string[] = [];
  for (const [key, label] of Object.entries({fullNameEn:'English name',dateOfBirth:'Date of birth',gender:'Gender',nationality:'Nationality',religion:'Religion',maritalStatus:'Marital status',passportNumber:'Passport number',occupationCode:'Occupation',facePhotoPath:'Face photo',fullBodyPhotoPath:'Full-body photo'})) if (!w[key]) missing.push(label);
  if (w.dateOfBirth && (!Number.isFinite(Date.parse(w.dateOfBirth)) || Date.parse(w.dateOfBirth) >= Date.now())) missing.push('Valid date of birth');
  if (w.passportNumber && String(w.passportNumber).trim().length < 5) missing.push('Valid passport number');
  if (w.passportIssueDate && w.passportExpiryDate && Date.parse(w.passportExpiryDate) <= Date.parse(w.passportIssueDate)) missing.push('Passport expiry after issue date');
  return missing;
};
export function companyCanRead(state: { archived: boolean; published: boolean; currentCompanyId: string | null }, companyId: string | null) {
  return !!companyId && !state.archived && ((state.published && !state.currentCompanyId) || state.currentCompanyId === companyId);
}
export function companySafeProfile(w: Record<string, any>): Record<string, any> {
  const { phoneNumber, addressEn, registeredById, updatedById, notesEn, notesAr, ...safe } = w;
  return {...safe, notesEn:null, notesAr:null};
}
export function canApprove(role: string) { return role === 'ADMIN'; }
export function availableWorkerRequests(operations:Record<string,any>,profile:Record<string,any>,stage?:string):ApprovalKind[]{
 if(operations.archived)return [];
 const result:ApprovalKind[]=[];
 if(!workerCoreMissing(profile).length)result.push('publish');
 if(!operations.current_placement_id){if(operations.published)result.push('place');result.push('archive');}
 else if(stage==='contacted')result.push('success');
 else if(stage==='problematic_contract')result.push('return');
 else if(stage==='successful_contract')result.push('release');
 return result;
}
