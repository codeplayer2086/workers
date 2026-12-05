import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type EmployeeLang = 'en' | 'ar';

const STORAGE_KEY = 'maktab_employee_lang';

const DICTIONARY = {
  en: {
    brandSubtitle: 'Mother Overseas Recruitment Portal',
    employeeRole: 'Dhaka Staff',
    navDashboard: 'Dashboard',
    navRegisterWorker: 'Register Worker',
    navAllWorkers: 'All Workers',
    navDraftWorkers: 'Draft Workers',
    navPublishedWorkers: 'Published Workers',
    navDocuments: 'Documents',
    navCvPreview: 'CV Preview',
    navActivities: 'My Activities',
    navProfile: 'My Profile',
    signOut: 'Sign Out',
    promoHeadline: 'Building Global Careers Together',
    promoSubline: 'Dhaka to GCC Verified Placement Desk',
    searchPlaceholder: 'Search workers by name, code, nationality...',
    searchNoMatches: 'No matching workers found',
    searchViewAll: 'View all matching results',
    notificationsTitle: 'Latest Notifications',
    notificationsEmpty: 'All worker dossiers are up to date.',
    viewAll: 'View All',
    dashboardTitle: 'Employee Dashboard',
    dashboardSubtitle: 'Manage your worker profiles and track progress',
    lastLogin: 'Last Login',
    scopeAll: 'All Dhaka Office',
    scopeMine: 'My Workers',
    kpiRegistered: 'Registered Workers',
    kpiMyRegistered: 'My Registered Workers',
    kpiPublished: 'Published Workers',
    kpiDrafts: 'Draft Profiles',
    kpiContracted: 'Contracted Placements',
    completionTitle: 'Worker Profile Completion',
    completionFieldsOf: (done: number, total: number) =>
      `${done} of ${total} required fields completed`,
    completionGreat:
      'Great! Most information is ready. Complete the missing documents before publishing.',
    completionNeedsWork: (missingDocs: number, missingPhotos: number) =>
      `${missingDocs} active profiles need compliance files and ${missingPhotos} need portraits before publishing.`,
    completionAllComplete:
      'Every active worker dossier has complete profile fields, portraits, and compliance files.',
    completionFixAction: 'Complete next dossier',
    statusOverviewTitle: 'Profile Status Overview',
    totalLabel: 'Total',
    statusPublished: 'Published',
    statusDraft: 'Draft',
    statusReadyToPublish: 'Ready to Publish',
    statusContracted: 'Contracted',
    statusUnpublished: 'Unpublished',
    quickActionsTitle: 'Quick Actions',
    actionRegisterWorker: 'Register New Worker',
    actionViewAllWorkers: 'View All Workers',
    actionUploadDocs: 'Upload Documents',
    actionPreviewCv: 'Preview Worker CV',
    recentWorkersTitle: 'Recent Workers',
    myRecentWorkersTitle: 'My Recent Workers',
    colPhoto: 'Photo',
    colName: 'Name',
    colNationality: 'Nationality',
    colEducation: 'Education',
    colStatus: 'Status',
    colAction: 'Action',
    actionView: 'View',
    menuEditDossier: 'Edit Dossier',
    menuPreviewCv: 'Preview A4 CV',
    menuManageDocs: 'Manage Documents',
    emptyWorkersTitle: 'No workers registered in this view yet',
    emptyWorkersCta: 'Register First Worker',
    footerLeft: 'Secure · Reliable · Global Opportunities',
    footerRight: 'Mother Overseas — International Recruitment System',
    // Documents page
    documentsTitle: 'Compliance Documents Vault',
    documentsSubtitle: 'Upload, inspect, and track passport, GAMCA medical, and clearance files',
    tabAllFiles: 'All Uploaded Files',
    tabMissingDocs: 'Missing Documents',
    tabExpiringPassports: 'Expiring Passports (180d)',
    uploadDocumentBtn: 'Upload Document',
    selectWorkerLabel: 'Select Worker',
    docTypeLabel: 'Document Type',
    expiryOptionalLabel: 'Expiry Date (Optional)',
    chooseFileLabel: 'Choose PDF or Image',
    uploadingLabel: 'Uploading...',
    // CV Preview page
    cvStudioTitle: 'Dual-Language CV Preview Studio',
    cvStudioSubtitle: 'Inspect and export company-branded English or Arabic A4 CVs',
    selectCandidateLabel: 'Candidate Dossier',
    selectAgencyTemplateLabel: 'Partner Agency Branding',
    // Activities page
    activitiesTitle: 'Activity & Audit Timeline',
    activitiesSubtitle: 'Track registrations, edits, compliance uploads, and publication updates',
    activityScopeMine: 'My Activity',
    activityScopeAll: 'All Dhaka Staff',
    activityFilterAll: 'All Events',
  },
  ar: {
    brandSubtitle: 'بوابة التوظيف — دكا',
    employeeRole: 'موظف مكتب دكا',
    navDashboard: 'لوحة التحكم',
    navRegisterWorker: 'تسجيل عامل',
    navAllWorkers: 'جميع العمال',
    navDraftWorkers: 'المسودات',
    navPublishedWorkers: 'العمال المنشورون',
    navDocuments: 'المستندات',
    navCvPreview: 'معاينة السيرة الذاتية',
    navActivities: 'نشاطاتي',
    navProfile: 'ملفي الشخصي',
    signOut: 'تسجيل الخروج',
    promoHeadline: 'نبني مسارات مهنية عالمية معاً',
    promoSubline: 'مكتب دكا للتوظيف الموثق إلى الخليج',
    searchPlaceholder: 'ابحث عن عامل بالاسم أو الرمز أو الجنسية...',
    searchNoMatches: 'لم يتم العثور على عمال مطابقين',
    searchViewAll: 'عرض جميع النتائج المطابقة',
    notificationsTitle: 'أحدث التنبيهات',
    notificationsEmpty: 'جميع ملفات العمال مكتملة ومحدّثة.',
    viewAll: 'عرض الكل',
    dashboardTitle: 'لوحة تحكم الموظف',
    dashboardSubtitle: 'إدارة ملفات العمال ومتابعة جاهزية التوظيف',
    lastLogin: 'آخر تسجيل دخول',
    scopeAll: 'كل مكتب دكا',
    scopeMine: 'ملفاتي فقط',
    kpiRegistered: 'العمال المسجلون',
    kpiMyRegistered: 'العمال المسجلون بواسطتي',
    kpiPublished: 'العمال المنشورون',
    kpiDrafts: 'الملفات المسودة',
    kpiContracted: 'التعاقدات المكتملة',
    completionTitle: 'اكتمال ملفات العمال',
    completionFieldsOf: (done: number, total: number) =>
      `تم إكمال ${done} من أصل ${total} حقلاً مطلوباً`,
    completionGreat:
      'ممتاز! معظم البيانات جاهزة. أكمل المستندات الناقصة قبل النشر للوكالات.',
    completionNeedsWork: (missingDocs: number, missingPhotos: number) =>
      `${missingDocs} ملفات نشطة تحتاج إلى مستندات امتثال و${missingPhotos} تحتاج إلى صور شخصية قبل النشر.`,
    completionAllComplete:
      'جميع ملفات العمال النشطة مكتملة البيانات والصور ومستندات الامتثال.',
    completionFixAction: 'إكمال الملف التالي',
    statusOverviewTitle: 'نظرة عامة على حالات الملفات',
    totalLabel: 'الإجمالي',
    statusPublished: 'منشور',
    statusDraft: 'مسودة',
    statusReadyToPublish: 'جاهز للنشر',
    statusContracted: 'متعاقد',
    statusUnpublished: 'غير منشور',
    quickActionsTitle: 'إجراءات سريعة',
    actionRegisterWorker: 'تسجيل عامل جديد',
    actionViewAllWorkers: 'عرض جميع العمال',
    actionUploadDocs: 'رفع المستندات',
    actionPreviewCv: 'معاينة السيرة الذاتية',
    recentWorkersTitle: 'أحدث العمال',
    myRecentWorkersTitle: 'أحدث عمالي',
    colPhoto: 'الصورة',
    colName: 'الاسم',
    colNationality: 'الجنسية',
    colEducation: 'التعليم',
    colStatus: 'الحالة',
    colAction: 'الإجراء',
    actionView: 'عرض',
    menuEditDossier: 'تعديل الملف',
    menuPreviewCv: 'معاينة السيرة A4',
    menuManageDocs: 'إدارة المستندات',
    emptyWorkersTitle: 'لا توجد ملفات عمال في هذا النطاق بعد',
    emptyWorkersCta: 'تسجيل أول عامل',
    footerLeft: 'آمن · موثوق · فرص عالمية',
    footerRight: 'Mother Overseas — نظام إدارة الاستقدام الدولي',
    // Documents page
    documentsTitle: 'خزينة مستندات الامتثال',
    documentsSubtitle: 'رفع ومتابعة جوازات السفر والفحص الطبي GAMCA وشهادات حسن السيرة',
    tabAllFiles: 'جميع الملفات المرفوعة',
    tabMissingDocs: 'ملفات بدون مستندات',
    tabExpiringPassports: 'جوازات تنتهي خلال 180 يوماً',
    uploadDocumentBtn: 'رفع مستند',
    selectWorkerLabel: 'اختر العامل',
    docTypeLabel: 'نوع المستند',
    expiryOptionalLabel: 'تاريخ الانتهاء (اختياري)',
    chooseFileLabel: 'اختر ملف PDF أو صورة',
    uploadingLabel: 'جاري الرفع...',
    // CV Preview page
    cvStudioTitle: 'استوديو معاينة السيرة الذاتية ثنائي اللغة',
    cvStudioSubtitle: 'معاينة وتصدير السير الذاتية A4 بالعربية أو الإنجليزية بشعار الوكالة',
    selectCandidateLabel: 'ملف المرشح',
    selectAgencyTemplateLabel: 'قالب الوكالة الشريكة',
    // Activities page
    activitiesTitle: 'سجل النشاط والعمليات',
    activitiesSubtitle: 'متابعة التسجيلات والتعديلات ورفع المستندات وتحديثات النشر',
    activityScopeMine: 'نشاطي فقط',
    activityScopeAll: 'كل موظفي دكا',
    activityFilterAll: 'جميع العمليات',
  },
} as const;

export type EmployeeDictionary = (typeof DICTIONARY)['en'] | (typeof DICTIONARY)['ar'];

interface EmployeeLocaleContextValue {
  lang: EmployeeLang;
  isRtl: boolean;
  setLang: (next: EmployeeLang) => void;
  toggleLang: () => void;
  t: EmployeeDictionary;
}

const EmployeeLocaleContext = createContext<EmployeeLocaleContextValue | undefined>(undefined);

export function EmployeeLocaleProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<EmployeeLang>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      return saved === 'ar' ? 'ar' : 'en';
    } catch {
      return 'en';
    }
  });

  const setLang = (next: EmployeeLang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage failures
    }
  };

  useEffect(() => {
    // Keep document language attribute cleanly synced when toggled
    if (lang === 'ar') {
      document.documentElement.dataset.employeeLang = 'ar';
    } else {
      document.documentElement.dataset.employeeLang = 'en';
    }
  }, [lang]);

  const value = useMemo<EmployeeLocaleContextValue>(
    () => ({
      lang,
      isRtl: lang === 'ar',
      setLang,
      toggleLang: () => setLang(lang === 'en' ? 'ar' : 'en'),
      t: DICTIONARY[lang],
    }),
    [lang]
  );

  return <EmployeeLocaleContext.Provider value={value}>{children}</EmployeeLocaleContext.Provider>;
}

export function useEmployeeLocale(): EmployeeLocaleContextValue {
  const ctx = useContext(EmployeeLocaleContext);
  if (!ctx) {
    return {
      lang: 'en',
      isRtl: false,
      setLang: () => {},
      toggleLang: () => {},
      t: DICTIONARY.en,
    };
  }
  return ctx;
}
