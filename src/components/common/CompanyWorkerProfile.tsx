import { formatCalendarDate } from '../../lib/date-format';
import type { ReactNode } from 'react';
import type { CompanyCvTemplate, WorkerDetail } from '../../types/portal';
import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { CV_LABELS, PROFILE_LABELS, SKILL_LABELS, calculateAge, getCountryLabel, getEducationLabel, getLanguageLevelLabel, getMaritalStatusLabel, getNationalityLabel, getOccupationLabel, getReligionLabel, getSkillValueLabel } from '../../lib/cv-dictionary';
import { getWorkerExperienceYears } from '../../lib/worker-experience';
import { PrivateImage } from './PrivateImage';
import { WorkerVideoPopup } from './WorkerVideoPopup';
import './company-profile.css';

export function CompanyWorkerProfile({ candidate: w, template, onPhoto }: { candidate: WorkerDetail; template: CompanyCvTemplate | null; onPhoto: (photo: {src: string; label: string}) => void }) {
  const { language: lang, isAr, t } = useCompanyLocale();
  const c = CV_LABELS[lang], p = PROFILE_LABELS[lang];
  const visible = template?.visibleFields;
  const name = isAr ? w.fullNameAr || w.fullNameEn : w.fullNameEn;
  const years = getWorkerExperienceYears(w);
  const field = (label: string, value: ReactNode, identifier = false) => <div key={label}><dt>{label}</dt><dd dir={identifier ? 'ltr' : undefined}>{value ?? p.notSpecified}</dd></div>;
  return <section aria-label={p.profileView} className="company-worker-profile" dir={isAr ? 'rtl' : 'ltr'}>
    <aside className="company-worker-summary">
      <div className="company-worker-photos">{[[w.facePhotoPath, c.facePhotoLabel], [w.fullBodyPhotoPath, p.fullBodyPortrait]].map(([src, label], index) => <button key={index} type="button" disabled={!src} aria-label={`${p.clickToEnlarge}: ${label}`} onClick={() => src && onPhoto({src, label: `${name} — ${label}`})}>{src ? <PrivateImage src={src} alt={label!} className="h-full w-full object-contain" /> : <span>{t('No photo')}</span>}</button>)}</div>
      <WorkerVideoPopup workerId={w.id} />
      <h2>{name}</h2><p dir="ltr">{w.workerCode}</p><p>{getOccupationLabel(w.occupationCode, lang)}</p>
      <dl>{field(p.availability, ({PUBLISHED:p.availableNow, CONTRACTED:p.contractedLabel,DRAFT:p.draftLabel,UNPUBLISHED:p.unpublishedLabel,REJECTED:p.rejectedLabel})[w.status])}
      {template?.showSalary !== false && field(c.monthlySalary, w.expectedSalarySar ? `${w.expectedSalarySar} ${c.sarPerMonth}` : c.negotiable)}
      {field(c.agencyCode,w.agencyCode,true)}
      {w.contractedCompanyName && field(t('Hiring company'), w.contractedCompanyName)}</dl>
    </aside>
    <div className="company-worker-groups">
      <section><h3>{p.basicInfo}</h3><dl className="company-profile-fields">
        {field(c.age,w.dateOfBirth ? `${w.age ?? calculateAge(w.dateOfBirth)} ${c.yearsOld}` : p.notSpecified)}{field(c.dateOfBirth,formatCalendarDate(w.dateOfBirth, p.notSpecified))}
        {field(c.nationality,getNationalityLabel(w.nationality,w.gender,lang))}{field(c.religion,getReligionLabel(w.religion,w.gender,lang))}
        {field(c.maritalStatus,getMaritalStatusLabel(w.maritalStatus,w.gender,lang))}{visible?.children !== false && field(c.children,w.childrenCount)}
        {visible?.height !== false && field(c.height,w.heightCm ? `${w.heightCm} ${c.cm}` : p.notSpecified)}{visible?.weight !== false && field(c.weight,w.weightKg ? `${w.weightKg} ${c.kg}` : p.notSpecified)}
        {visible?.placeOfBirth !== false && field(c.placeOfBirth,(isAr ? w.placeOfBirthAr || w.placeOfBirthEn : w.placeOfBirthEn) || p.notSpecified)}
      </dl></section>
      {template?.showPassportNumber !== false && <section><h3>{p.identificationDetails}</h3><dl className="company-profile-fields">
        {field(c.passportNumber,w.passportNumber,true)}{field(c.passportIssueDate,formatCalendarDate(w.passportIssueDate, p.notSpecified))}{field(c.passportExpiryDate,formatCalendarDate(w.passportExpiryDate, p.notSpecified))}
        {template?.showBorderAndIqama !== false && <>{field(c.iqamaNumber,w.iqamaNumber || p.notSpecified,true)}{field(c.borderNumber,w.borderNumber || p.notSpecified,true)}</>}
      </dl></section>}
      <section><h3>{p.educationAndExperience}</h3><dl className="company-profile-fields">
        {visible?.education !== false && field(p.highestQualifications,getEducationLabel(w.educationCode,lang))}
        {field(p.employmentHistory,years ? `${years} ${c.yearsLabel}` : c.freshCandidate)}
        {field(p.experienceLocation,w.previousCountries?.length ? w.previousCountries.map(country => `${getCountryLabel(country.countryCode,lang)} (${country.years} ${c.yearsLabel})`).join(' · ') : c.noPreviousAbroad)}
        {field(c.arabicLanguage,getLanguageLevelLabel(w.arabicLevel,lang))}{field(c.englishLanguage,getLanguageLevelLabel(w.englishLevel,lang))}
      </dl></section>
      <section><h3>{p.skillsAndKnowledge}</h3><dl className="company-profile-skills">{SKILL_LABELS.map(skill => field(isAr ? skill.ar : skill.en,getSkillValueLabel(w.skillsMatrix[skill.key as keyof typeof w.skillsMatrix],w.gender,lang)))}</dl></section>
      {visible?.notes !== false && <section className="company-profile-notes"><h3>{p.interviewerNotes}</h3><p className="whitespace-pre-wrap">{(isAr ? w.notesAr || w.notesEn : w.notesEn) || p.notSpecified}</p></section>}
    </div>
  </section>;
}
