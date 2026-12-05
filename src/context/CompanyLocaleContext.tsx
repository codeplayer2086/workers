import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { COMPANY_AR } from '../lib/company-locale';
import type { CvLang } from '../lib/cv-dictionary';
interface Locale { language: CvLang; isAr: boolean; setLanguage: (value: CvLang) => void; t: (text: string) => string }
const Context = createContext<Locale>({ language: 'EN', isAr: false, setLanguage: () => {}, t: text => text });
export function CompanyLocaleProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const key = user?.role === 'COMPANY' ? `company-interface-language:${user.id}` : null;
  const [preference, setPreference] = useState<{key: string | null; language: CvLang}>({ key: null, language: 'EN' });
  function read(): CvLang { try { return key && localStorage.getItem(key) === 'AR' ? 'AR' : 'EN'; } catch { return 'EN'; } }
  const language = key ? preference.key === key ? preference.language : read() : 'EN';
  const setLanguage = (language: CvLang) => {
    if (!key) return;
    setPreference({ key, language });
    try { localStorage.setItem(key, language); } catch { /* Session-only preference when storage is unavailable. */ }
  };
  useEffect(() => {
    if (!key) return;
    const root = document.documentElement;
    const oldLang = root.lang, oldDir = root.dir;
    root.lang = language === 'AR' ? 'ar' : 'en'; root.dir = language === 'AR' ? 'rtl' : 'ltr';
    return () => { root.lang = oldLang; root.dir = oldDir; };
  }, [key, language]);
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (key && event.key === key) setPreference({key, language: event.newValue === 'AR' ? 'AR' : 'EN'}); };
    window.addEventListener('storage', sync); return () => window.removeEventListener('storage', sync);
  }, [key]);
  return <Context.Provider value={{ language, isAr: language === 'AR', setLanguage, t: text => language === 'AR' ? COMPANY_AR[text] || text : text }}>{children}</Context.Provider>;
}
export const useCompanyLocale = () => useContext(Context);
