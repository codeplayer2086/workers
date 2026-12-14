import { formatCalendarDate } from '../../lib/date-format';
import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  calculateAge, getOccupationLabel, getEducationLabel, getNationalityLabel,
  getReligionLabel, getMaritalStatusLabel, getLanguageLevelLabel,
  getCountryLabel, getSkillValueLabel, SKILL_LABELS, type CvLang,
} from '../../lib/cv-dictionary';
import type { Company, CompanyCvTemplate, WorkerDetail } from '../../types/portal';
import { PrivateImage } from '../common/PrivateImage';
import type { CvLayout } from './CvFormatSelector';

type Row = [string, string, React.ReactNode];
interface Props {
  candidate: WorkerDetail;
  company: Company | null;
  template: CompanyCvTemplate | null;
  language: CvLang;
  layout?: CvLayout;
  hideSensitiveDetails?: boolean;
}

export const CVDocumentA4 = React.forwardRef<HTMLDivElement, Props>(function CVDocumentA4(
  { candidate: c, company, template, language, layout = 'CV', hideSensitiveDetails = false }, ref,
) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const fit = () => setScale(Math.min(1, 1079 / Math.max(1, content.offsetHeight)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(content);
    return () => observer.disconnect();
  }, [c, company, template, language, layout]);
  const ar = language === 'AR';
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const name = ar ? c.fullNameAr || c.fullNameEn : c.fullNameEn;
  const visible = template?.visibleFields;
  const showPassport = !hideSensitiveDetails && template?.showPassportNumber !== false;
  const showSalary = template?.showSalary !== false;
  const border = layout === 'CV' ? '#32b9ef' : '#777';
  const headerBg = template?.secondaryColor ?? '#f1f5f9';
  const headerText = template?.primaryColor ?? '#0f172a';
  const nationality = getNationalityLabel(c.nationality, c.gender, language);
  const age = c.dateOfBirth ? c.age ?? calculateAge(c.dateOfBirth) : '—';
  const salary = c.expectedSalarySar == null ? '—' : `${c.expectedSalarySar} SAR`;
  const notes = ar ? c.notesAr || c.notesEn : c.notesEn;
  const occupation = getOccupationLabel(c.occupationCode, language);
  const rowHeight = layout === 'BIODATA' ? 25 : 27;
  const cell: React.CSSProperties = { border: `1px solid ${border}`, padding: '4px 5px', overflowWrap: 'anywhere', verticalAlign: 'middle' };
  const nameRow: Row = ['Full name', 'الاسم الكامل', name];
  const nationalityRow: Row = ['Nationality', 'الجنسية', nationality];
  const ageRow: Row = ['Age', 'العمر', age];
  const heightRow: Row = ['Height', 'الطول', c.heightCm ? `${c.heightCm} cm` : '—'];
  const weightRow: Row = ['Weight', 'الوزن', c.weightKg ? `${c.weightKg} kg` : '—'];
  const childrenRow: Row = ['No. of children', 'عدد الأطفال', c.childrenCount];
  const personal: Row[] = [
    nationalityRow,
    ['Religion', 'الديانة', getReligionLabel(c.religion, c.gender, language)],
    ['Date of birth', 'تاريخ الميلاد', formatCalendarDate(c.dateOfBirth)], ageRow,
    ...(visible?.placeOfBirth !== false ? [['Place of birth', 'مكان الميلاد', ar ? c.placeOfBirthAr || c.placeOfBirthEn : c.placeOfBirthEn] as Row] : []),
    ['Marital status', 'الحالة الاجتماعية', getMaritalStatusLabel(c.maritalStatus, c.gender, language)],
    ...(visible?.children !== false ? [childrenRow] : []),
    ...(visible?.weight !== false ? [weightRow] : []),
    ...(visible?.height !== false ? [heightRow] : []),
    ...(visible?.education !== false ? [['Education level', 'المؤهل العلمي', getEducationLabel(c.educationCode, language)] as Row] : []),
  ];
  const passportRows: Row[] = showPassport ? [
    ['Passport number', 'رقم جواز السفر', c.passportNumber],
    ['Place of issue', 'مكان الإصدار', '—'],
    ['Date of issue', 'تاريخ الإصدار', formatCalendarDate(c.passportIssueDate)],
    ['Date of expiry', 'تاريخ الانتهاء', formatCalendarDate(c.passportExpiryDate)],
  ] : [];
  const summary: Row[] = [
    ['Post applied for', 'الوظيفة', occupation],
    ...(showSalary ? [['Monthly salary', 'الراتب الشهري', salary] as Row] : []),
    ['Contract period', 'مدة العقد', '—'], nameRow,
  ];
  const languages: Row[] = [
    ['English', 'الإنجليزية', getLanguageLevelLabel(c.englishLevel, language)],
    ['Arabic', 'العربية', getLanguageLevelLabel(c.arabicLevel, language)],
  ];
  const table = (rows: Row[], ruled = true, fontSize: number | 'inherit' = 'inherit') => <table style={{ width: '100%', fontSize, fontFamily: 'inherit', borderCollapse: 'collapse', tableLayout: 'fixed' }}><tbody>{rows.map(([en, arabic, value]) => <tr key={en} style={{ height: rowHeight }}>
    <td style={{ ...cell, border: ruled ? cell.border : 'none', width: '36%', fontWeight: 700 }}>{en}</td>
    <td style={{ ...cell, border: ruled ? cell.border : 'none', width: '38%', textAlign: layout === 'CV3' ? 'left' : 'center' }}>{value == null || value === '' ? '—' : value}</td>
    <td dir="rtl" style={{ ...cell, border: ruled ? cell.border : 'none', width: '26%', fontWeight: 700 }}>{arabic}</td>
  </tr>)}</tbody></table>;
  const section = (en: string, arabic: string, body: React.ReactNode, { headingSize = 11, stretch = false } = {}) => (
    <section
      style={{
        border: `1px solid ${border}`,
        borderRadius: layout === 'CV3' ? 9 : 0,
        overflow: 'hidden',
        ...(stretch ? { display: 'flex', flexDirection: 'column', flex: 1 } : {}),
      }}
    >
      <h3
        style={{
          margin: 0,
          minHeight: 24,
          boxSizing: 'border-box',
          padding: '5px 8px',
          borderBottom: `1px solid ${border}`,
          backgroundColor: headerBg,
          color: headerText,
          textAlign: 'center',
          fontSize: headingSize,
          fontWeight: 700,
          letterSpacing: ar ? 0 : '0.03em',
        }}
      >
        {t(en, arabic)}
      </h3>
      {body}
    </section>
  );
  const photo = (src: string | null, height: number | string, portrait = false) => (
    <div
      style={{
        width: '100%',
        height,
        minWidth: 0,
        boxSizing: 'border-box',
        border: portrait ? '1px solid #777' : undefined,
        borderRadius: portrait ? 5 : undefined,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {src ? (
        <PrivateImage
          src={src}
          alt={t('Worker photograph', 'صورة العامل')}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      ) : (
        <span style={{ color: '#888', fontSize: 10 }}>
          {t('Photo unavailable', 'الصورة غير متوفرة')}
        </span>
      )}
    </div>
  );
  const passportCopy = (height: number | string) => (
    <div
      style={{
        width: '100%',
        height,
        boxSizing: 'border-box',
        border: '1px solid #aaa',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#888',
        fontSize: 10,
      }}
    >
      {layout === 'CV3' && showPassport && c.passportCopyPath ? (
        <PrivateImage
          src={c.passportCopyPath}
          alt={t('Passport copy', 'نسخة جواز السفر')}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      ) : (
        t('Passport copy unavailable', 'نسخة جواز السفر غير متوفرة')
      )}
    </div>
  );
  const countryRows = (c.previousCountries || []).map(p => [getCountryLabel(p.countryCode, language), `${p.years} ${t('years', 'سنوات')}`]);
  const countries = countryRows.length ? countryRows.map(r => r[0]).join(', ') : '—';
  const periods = countryRows.length ? countryRows.map(r => r[1]).join(', ') : `${c.experienceYears} ${t('years', 'سنوات')}`;
  const experience = table([['Country', 'الدولة', countries], ['Period', 'المدة', periods], ...(!hideSensitiveDetails && visible?.notes !== false ? [['Note', 'ملاحظة', notes] as Row] : [])]);
  const skillKeys = ['arabic_cooking', 'baby_care', 'cleaning', 'ironing'];
  const skillName = (key: string) => SKILL_LABELS.find(s => s.key === key);
  const skillValue = (key: string) => {
    const value = c.skillsMatrix?.[key as keyof typeof c.skillsMatrix];
    return value ? getSkillValueLabel(value, c.gender, language) : '—';
  };
  const skills = <table style={{ width: '100%', flex: 1, fontSize: 14, fontFamily: 'inherit', borderCollapse: 'collapse', tableLayout: 'fixed' }}><tbody><tr>{skillKeys.map(key => <th key={key} style={{ ...cell, textAlign: 'center', fontSize: 12 }}>{skillName(key)?.en}<br /><span dir="rtl">{skillName(key)?.ar}</span></th>)}</tr><tr>{skillKeys.map(key => <td key={key} style={{ ...cell, textAlign: 'center' }}>{skillValue(key)}</td>)}</tr></tbody></table>;
  const experienceByCountry = (
    <table style={{ width: '100%', flex: 1, fontSize: 'inherit', fontFamily: 'inherit', borderCollapse: 'collapse' }}>
      <tbody>
        <tr><th style={cell}>{t('COUNTRY', 'الدولة')}</th><th style={cell}>{t('PERIOD', 'المدة')}</th></tr>
        {(countryRows.length ? countryRows : [['—', periods]]).map(([country, period], index) => (
          <tr key={index}><td style={{ ...cell, textAlign: 'center' }}>{country}</td><td style={{ ...cell, textAlign: 'center' }}>{period}</td></tr>
        ))}
      </tbody>
    </table>
  );
  const header = <header style={{ height: 148.8, marginBottom: 10, width: '100%' }}>
    {company?.cvHeaderPath && <PrivateImage src={company.cvHeaderPath} alt="Company CV upper frame" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
  </header>;

  const cvPersonal = [personal[1], personal[2], ...(showPassport ? [passportRows[0], passportRows[3]] : []), ...personal.slice(4)];
  return <div ref={ref} data-testid="cv-a4-document" data-cv-lang={language} data-cv-layout={layout} dir="ltr" style={{ width: 794, height: 1123, overflow: 'hidden', boxSizing: 'border-box', padding: '22px 25px', background: '#fff', color: '#111', fontFamily: layout === 'CV' ? 'Arial, sans-serif' : '"Times New Roman", serif', fontSize: 12, lineHeight: 1.2 }}>
    <div ref={contentRef} data-cv-content="true" style={{ transform: `scale(${scale})`, transformOrigin: 'top center' }}>
    {header}
    {layout === 'CV' ? <>
      <h2 style={{ textAlign: 'center', fontSize: 20, margin: 0, border: `1px solid ${border}`, padding: 7 }}>{t('Curriculum Vitae', 'السيرة الذاتية')}</h2>
      {table([nameRow, nationalityRow, ageRow, ...(!hideSensitiveDetails && template?.showBorderAndIqama !== false ? [['Border No.', 'الرقم الحدودي', c.borderNumber], ['Iqama No.', 'رقم الإقامة', c.iqamaNumber]] as Row[] : []), ['Experience (specify locations)', 'الخبرة العملية', c.experienceYears > 0 ? t('YES', 'نعم') : t('NO', 'لا')], ['Agency code', 'رمز المكتب', c.agencyCode]])}
      <div style={{ display: 'grid', gridTemplateColumns: '60% 40%', marginTop: 10, alignItems: 'stretch' }}>
        <div>
          {section('PERSONAL INFORMATION', 'المعلومات الشخصية', table(cvPersonal, true, 14), { headingSize: 13 })}
          {section('LANGUAGE PROFICIENCY', 'اللغات', table(languages, true, 14), { headingSize: 13 })}
          {showSalary && table([['Salary', 'الراتب', salary]])}
        </div>
        <div style={{ position: 'relative', border: `1px solid ${border}`, borderLeft: 'none', overflow: 'hidden' }}>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {photo(c.fullBodyPhotoPath, '100%')}
          </div>
        </div>
      </div>
      {section('WORK EXPERIENCE', 'خبرات العمل', experience)}
    </> : layout === 'CV3' ? <>
      <div style={{ display: 'grid', gridTemplateColumns: '108px 1fr', gap: 10, border: '1.5px solid #222', borderRadius: 12, padding: 10, marginBottom: 10 }}>{photo(c.facePhotoPath, 130, true)}{table(summary, false)}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, alignItems: 'stretch' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {section('LANGUAGE KNOWN', 'اللغات', table(languages, false, 14), { headingSize: 13 })}
          {section('PASSPORT DETAILS', 'بيانات الجواز', table(passportRows, false, 14), { headingSize: 13 })}
          {section('WORK EXPERIENCE', 'مهارات العمل', skills, { headingSize: 13, stretch: true })}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {section('PERSONAL INFORMATION', 'المعلومات الشخصية', table(personal, false, 14), { headingSize: 13 })}
          {section('EXPERIENCE', 'الخبرة', experienceByCountry, { stretch: true })}
        </div>
      </div>
      <div style={{ marginTop: 12 }}>{section('Passport Copy & Full-length Photo', 'نسخة الجواز والصورة الكاملة', <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: 10 }}>{passportCopy(245)}{photo(c.fullBodyPhotoPath, 245)}</div>)}</div>
    </> : <>
      <div style={{ display: 'grid', gridTemplateColumns: '170px 1fr', border: `1px solid ${border}` }}><div style={{ padding: 15 }}>{photo(c.facePhotoPath, 145)}</div>{table([...summary.slice(0, -1), ['Sponsor name', 'الراعي', '—'], ['Mobile No.', 'رقم الجوال', '—'], ['Visa No.', 'رقم التأشيرة', '—'], ...(showPassport ? [passportRows[0]] : [])])}</div>
      {table([nameRow, ...(visible?.height !== false ? [heightRow] : []), ...(visible?.weight !== false ? [weightRow] : [])])}
      {section('Details of application', 'تفاصيل الطلب', table(personal.slice(0, 4)))}
      {table(skillKeys.map(key => [skillName(key)?.en || key, skillName(key)?.ar || key, skillValue(key)] as Row))}
      <div style={{ display: 'grid', gridTemplateColumns: '48% 52%' }}>
        <div>{visible?.children !== false && table([childrenRow])}{section('Knowledge of language', 'معرفة اللغة', <table style={{ width: '100%', fontSize: 'inherit', fontFamily: 'inherit', borderCollapse: 'collapse' }}><tbody><tr><th style={cell}>{t('Language', 'اللغة')}</th><th style={cell}>{t('Write', 'الكتابة')}</th><th style={cell}>{t('Speak', 'التحدث')}</th></tr>{languages.map(([en, arabic, level]) => <tr key={en}><td style={cell}>{t(en, arabic)}</td><td style={{ ...cell, textAlign: 'center' }}>—</td><td style={{ ...cell, textAlign: 'center' }}>{level}</td></tr>)}</tbody></table>)}{section('Previous experience', 'الخبرة السابقة', experience)}</div>
        <div style={{ position: 'relative', border: `1px solid ${border}`, borderLeft: 'none', overflow: 'hidden' }}>
          <div style={{ position: 'absolute', inset: 12, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {passportCopy('100%')}
          </div>
        </div>
      </div>
      <div style={{ border: `1px solid ${border}`, marginTop: 12, padding: 10, textAlign: 'center', minHeight: 18 }}><b>{t('Conditions', 'الشروط')}:</b> —</div>
    </>}
    </div>
  </div>;
});
