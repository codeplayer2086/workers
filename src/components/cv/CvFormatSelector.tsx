import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { useState } from 'react';
export type CvLayout = 'CV' | 'CV3' | 'BIODATA';
export function useCvLayout() {
  const [layout, update] = useState<CvLayout>(() => {
    const saved = localStorage.getItem('cv-layout');
    return saved === 'CV3' || saved === 'BIODATA' ? saved : 'CV';
  });
  const setLayout = (value: CvLayout) => { localStorage.setItem('cv-layout', value); update(value); };
  return [layout, setLayout] as const;
}
export function CvFormatSelector({ value, onChange }: { value: CvLayout; onChange: (value: CvLayout) => void }) {
  const { t } = useCompanyLocale();
  return <label className="inline-flex items-center gap-2 text-sm font-medium">{t('Document format')}<select aria-label={t('Document format')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900" value={value} onChange={e => onChange(e.target.value as CvLayout)}><option value="CV">CV</option><option value="CV3">CV3</option><option value="BIODATA">{t('Bio Data')}</option></select></label>;
}
