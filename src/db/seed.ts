import crypto from 'node:crypto';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  companies,
  companyCvTemplates,
  users,
  workerDocuments,
  workers,
} from './schema.ts';
import { ensureSeedAssetsInPrivateStorage } from '../lib/image-storage.ts';
import { validateSuperAdminConfig } from '../lib/security-utils.ts';
import { invalidateUserAuthCache } from '../lib/server-auth.ts';
import { syncSuperAdminAccount } from '../lib/super-admin-sync.ts';
import { ensureMySqlTablesExist } from './bootstrap.ts';
import { backfillWorkerOperations } from '../lib/worker-operations-service.ts';

let initPromise: Promise<void> | null = null;

export async function ensureDatabaseSeeded(): Promise<void> {
  if (!initPromise) {
    initPromise = runStartupInit().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function syncSuperAdminFromEnv(): Promise<void> {
  const config = validateSuperAdminConfig(process.env);
  await syncSuperAdminAccount(config, {
    async findByEmail(email) {
      const [row] = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          email: users.email,
          passwordHash: users.passwordHash,
          role: users.role,
          companyId: users.companyId,
          isActive: users.isActive,
          isSuperAdmin: users.isSuperAdmin,
          tokenVersion: users.tokenVersion,
        })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      return row ?? null;
    },
    async insertSuperAdmin(input) {
      const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
      await db.insert(users).values({
        id,
        fullName: input.fullName,
        email: input.email,
        passwordHash: input.passwordHash,
        role: 'ADMIN',
        companyId: null,
        isActive: true,
        isSuperAdmin: true,
        tokenVersion: 0,
      });
      const [created] = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          email: users.email,
          passwordHash: users.passwordHash,
          role: users.role,
          companyId: users.companyId,
          isActive: users.isActive,
          isSuperAdmin: users.isSuperAdmin,
          tokenVersion: users.tokenVersion,
        })
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      return created;
    },
    async updateToSuperAdmin(id, input) {
      await db
        .update(users)
        .set({
          fullName: input.fullName,
          passwordHash: input.passwordHash,
          role: 'ADMIN',
          companyId: null,
          isActive: true,
          isSuperAdmin: true,
          updatedAt: new Date(),
          ...(input.incrementTokenVersion
            ? { tokenVersion: sql`${users.tokenVersion} + 1` }
            : {}),
        })
        .where(eq(users.id, id));
    },
    async demoteOtherSuperAdmins(exceptEmail) {
      const others = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.isSuperAdmin, true), ne(users.email, exceptEmail)));
      if (others.length === 0) return [];
      await db
        .update(users)
        .set({
          isSuperAdmin: false,
          updatedAt: new Date(),
        })
        .where(and(eq(users.isSuperAdmin, true), ne(users.email, exceptEmail)));
      return others.map((row) => row.id);
    },
    async writeSyncAudit(targetUserId, metadata) {
      await db.insert(auditLogs).values({
        id: `aud_${crypto.randomUUID().slice(0, 12)}`,
        actorId: targetUserId,
        action: 'SUPER_ADMIN_SYNCED',
        entityType: 'User',
        entityId: targetUserId,
        metadata,
      });
    },
    invalidateCache(userId) {
      invalidateUserAuthCache(userId);
    },
  });
}

async function runStartupInit(): Promise<void> {
  await ensureMySqlTablesExist();
  await syncSuperAdminFromEnv();

  if (process.env.ALLOW_DEMO_SEED !== 'true') {
    return;
  }

  await ensureSeedAssetsInPrivateStorage();

  const existingCompanies = await db.select({ value: count() }).from(companies);
  if (Number(existingCompanies[0]?.value ?? 0) > 0) {
    return;
  }

  // 1. Seed International Saudi Companies + CV Templates (only when ALLOW_DEMO_SEED=true)
  await db.insert(companies).values([
    {
      id: 'comp_aljazira',
      nameEn: 'Al-Jazira International Manpower',
      nameAr: 'شركة الجزيرة الدولية للاستقدام',
      country: 'Saudi Arabia',
      licenseNumber: 'KSA-MOMRA-4091',
      address: 'King Fahd Road, Al Olaya District, Riyadh 12214, Saudi Arabia',
      contactEmail: 'recruitment@aljazira.sa',
      contactPhone: '+966 11 482 9900',
      logoPath: '/api/files/logos/seed_aljazira_logo.webp',
      isActive: true,
    },
    {
      id: 'comp_alnoor',
      nameEn: 'Al-Noor Gulf Recruitment Agency',
      nameAr: 'مكتب النور الخليجي للاستقدام',
      country: 'Saudi Arabia',
      licenseNumber: 'KSA-MOMRA-7712',
      address: 'Al Madinah Al Munawarah Road, Jeddah 23432, Saudi Arabia',
      contactEmail: 'intake@alnoor-hr.sa',
      contactPhone: '+966 12 661 4410',
      logoPath: '/api/files/logos/seed_aljazira_logo.webp',
      isActive: true,
    },
  ]);

  await db.insert(companyCvTemplates).values([
    {
      id: 'tpl_aljazira',
      companyId: 'comp_aljazira',
      primaryColor: '#0F172A',
      secondaryColor: '#F1F5F9',
      accentColor: '#0284C7',
      headerTextEn: 'Authorized Saudi Domestic & Skilled Recruitment Partner',
      headerTextAr: 'شريك معتمد لاستقدام العمالة المنزلية والمهنية — المملكة العربية السعودية',
      footerTextEn: 'Verified by Dhaka Placement Office · Subject to external bilateral contracting',
      footerTextAr: 'ملف موثق من مكتب الإرسال في دكا · يخضع للتعاقد الثنائي الرسمي',
      showPassportNumber: true,
      showSalary: true,
      showBorderAndIqama: true,
      visibleFields: {
        height: true,
        weight: true,
        children: true,
        notes: true,
        education: true,
        placeOfBirth: true,
      },
    },
    {
      id: 'tpl_alnoor',
      companyId: 'comp_alnoor',
      primaryColor: '#134E4A',
      secondaryColor: '#F0FDFA',
      accentColor: '#0D9488',
      headerTextEn: 'Jeddah Accredited Domestic Placement Division',
      headerTextAr: 'مكتب النور للاستقدام — قسم العمالة المنزلية بجدة',
      footerTextEn: 'Confidential Candidate Dossier · Do not distribute publicly',
      footerTextAr: 'ملف مرشح سري · للاستخدام الرسمي للمكتب فقط',
      showPassportNumber: true,
      showSalary: true,
      showBorderAndIqama: false,
      visibleFields: {
        height: true,
        weight: true,
        children: true,
        notes: true,
        education: true,
        placeOfBirth: true,
      },
    },
  ]);

  // Seed demo workers only if an existing user exists to own them (no default users or passwords)
  const [ownerUser] = await db.select({ id: users.id }).from(users).limit(1);
  if (!ownerUser) {
    return;
  }

  await db.insert(workers).values([
    {
      id: 'wkr_0001',
      workerCode: 'WKR-2026-0001',
      status: 'PUBLISHED',
      fullNameEn: 'Amina Begum',
      fullNameAr: 'أمينة بيجوم',
      dateOfBirth: new Date('1998-04-12T00:00:00Z'),
      gender: 'FEMALE',
      nationality: 'Bangladeshi',
      religion: 'MUSLIM',
      maritalStatus: 'MARRIED',
      childrenCount: 2,
      placeOfBirthEn: 'Cumilla, Bangladesh',
      placeOfBirthAr: 'كوميلا، بنغلاديش',
      heightCm: 158,
      weightKg: 54,
      phoneNumber: '+880 1711 204810',
      addressEn: 'Muradnagar, Cumilla, Bangladesh',
      passportNumber: 'EB0491823',
      passportIssueDate: new Date('2023-06-15T00:00:00Z'),
      passportExpiryDate: new Date('2033-06-14T00:00:00Z'),
      borderNumber: '3849102941',
      iqamaNumber: '2410928374',
      agencyCode: 'BGD-DHK-09',
      occupationCode: 'HOUSEMAID',
      expectedSalarySar: 1200,
      educationCode: 'SECONDARY',
      experienceYears: 4,
      previousCountries: [
        { countryCode: 'KSA', years: 2 },
        { countryCode: 'UAE', years: 2 },
      ],
      arabicLevel: 'BASIC',
      englishLevel: 'BASIC',
      skillsMatrix: {
        baby_care: 'YES',
        child_care: 'YES',
        elderly_care: 'WILLING',
        cleaning: 'YES',
        washing: 'YES',
        ironing: 'YES',
        arabic_cooking: 'YES',
        sewing: 'NO',
      },
      notesEn:
        'Experienced Riyadh household worker familiar with Saudi family etiquette, Kabsa and Mandi preparation, and infant care.',
      notesAr:
        'عاملة منزلية ذات خبرة في الرياض، ملمة بآداب الأسرة السعودية، وتجيد إعداد الكبسة والمندي ورعاية الأطفال.',
      facePhotoPath: '/api/files/face/seed_amina_face.webp',
      fullBodyPhotoPath: '/api/files/full/seed_amina_full.webp',
      registeredById: ownerUser.id,
      updatedById: ownerUser.id,
    },
    {
      id: 'wkr_0002',
      workerCode: 'WKR-2026-0002',
      status: 'PUBLISHED',
      fullNameEn: 'Karim Uddin',
      fullNameAr: 'كريم الدين',
      dateOfBirth: new Date('1994-09-21T00:00:00Z'),
      gender: 'MALE',
      nationality: 'Bangladeshi',
      religion: 'MUSLIM',
      maritalStatus: 'MARRIED',
      childrenCount: 1,
      placeOfBirthEn: 'Dhaka, Bangladesh',
      placeOfBirthAr: 'دكا، بنغلاديش',
      heightCm: 173,
      weightKg: 71,
      phoneNumber: '+880 1819 339201',
      addressEn: 'Savar, Dhaka, Bangladesh',
      passportNumber: 'EC9012745',
      passportIssueDate: new Date('2024-01-10T00:00:00Z'),
      passportExpiryDate: new Date('2034-01-09T00:00:00Z'),
      borderNumber: '5190238411',
      iqamaNumber: '2390118273',
      agencyCode: 'BGD-DHK-09',
      occupationCode: 'DRIVER',
      expectedSalarySar: 1600,
      educationCode: 'HIGHER_SECONDARY',
      experienceYears: 5,
      previousCountries: [{ countryCode: 'KSA', years: 5 }],
      arabicLevel: 'FLUENT',
      englishLevel: 'BASIC',
      skillsMatrix: {
        baby_care: 'NO',
        child_care: 'YES',
        elderly_care: 'YES',
        cleaning: 'YES',
        washing: 'NO',
        ironing: 'NO',
        arabic_cooking: 'NO',
        sewing: 'NO',
      },
      notesEn:
        'Holds valid GCC driving record with 5 years in Jeddah & Riyadh family transport. Fluent conversational Arabic and GPS navigation.',
      notesAr:
        'سائق خاص بخبرة 5 سنوات لدى عائلات في جدة والرياض، يتحدث العربية بطلاقة ويجيد استخدام أنظمة الملاحة.',
      facePhotoPath: '/api/files/face/seed_karim_face.webp',
      fullBodyPhotoPath: '/api/files/full/seed_karim_full.webp',
      registeredById: ownerUser.id,
      updatedById: ownerUser.id,
    },
    {
      id: 'wkr_0003',
      workerCode: 'WKR-2026-0003',
      status: 'PUBLISHED',
      fullNameEn: 'Fatema Khatun',
      fullNameAr: 'فاطمة خاتون',
      dateOfBirth: new Date('2000-02-08T00:00:00Z'),
      gender: 'FEMALE',
      nationality: 'Bangladeshi',
      religion: 'MUSLIM',
      maritalStatus: 'SINGLE',
      childrenCount: 0,
      placeOfBirthEn: 'Sylhet, Bangladesh',
      placeOfBirthAr: 'سيلهت، بنغلاديش',
      heightCm: 155,
      weightKg: 50,
      phoneNumber: '+880 1912 778104',
      addressEn: 'Beanibazar, Sylhet, Bangladesh',
      passportNumber: 'EB8845120',
      passportIssueDate: new Date('2025-02-01T00:00:00Z'),
      passportExpiryDate: new Date('2035-01-31T00:00:00Z'),
      borderNumber: null,
      iqamaNumber: null,
      agencyCode: 'BGD-DHK-09',
      occupationCode: 'BABY_CARE',
      expectedSalarySar: 1000,
      educationCode: 'HIGHER_SECONDARY',
      experienceYears: 0,
      previousCountries: [],
      arabicLevel: 'NO',
      englishLevel: 'FLUENT',
      skillsMatrix: {
        baby_care: 'YES',
        child_care: 'YES',
        elderly_care: 'WILLING',
        cleaning: 'YES',
        washing: 'YES',
        ironing: 'YES',
        arabic_cooking: 'WILLING',
        sewing: 'YES',
      },
      notesEn:
        'First-time candidate trained in Dhaka TTC for infant hygiene, bottle sterilization, and bilingual nursery care.',
      notesAr:
        'مرشحة جديدة متدربة في مركز التدريب في دكا على رعاية الرضع والنظافة والأعمال المنزلية.',
      facePhotoPath: '/api/files/face/seed_amina_face.webp',
      fullBodyPhotoPath: '/api/files/full/seed_amina_full.webp',
      registeredById: ownerUser.id,
      updatedById: ownerUser.id,
    },
    {
      id: 'wkr_0004',
      workerCode: 'WKR-2026-0004',
      status: 'DRAFT',
      fullNameEn: 'Rahima Akter',
      fullNameAr: 'رحيمة أختر',
      dateOfBirth: new Date('1992-11-19T00:00:00Z'),
      gender: 'FEMALE',
      nationality: 'Bangladeshi',
      religion: 'MUSLIM',
      maritalStatus: 'WIDOWED',
      childrenCount: 1,
      placeOfBirthEn: 'Rajshahi, Bangladesh',
      placeOfBirthAr: 'راجشاهي، بنغلاديش',
      heightCm: 156,
      weightKg: 57,
      phoneNumber: '+880 1755 901244',
      addressEn: 'Paba, Rajshahi, Bangladesh',
      passportNumber: 'EB3094811',
      passportIssueDate: new Date('2024-08-10T00:00:00Z'),
      passportExpiryDate: new Date('2034-08-09T00:00:00Z'),
      borderNumber: null,
      iqamaNumber: null,
      agencyCode: 'BGD-DHK-09',
      occupationCode: 'COOK',
      expectedSalarySar: 1300,
      educationCode: 'PRIMARY',
      experienceYears: 3,
      previousCountries: [{ countryCode: 'QAT', years: 3 }],
      arabicLevel: 'BASIC',
      englishLevel: 'NO',
      skillsMatrix: {
        baby_care: 'NO',
        child_care: 'YES',
        elderly_care: 'YES',
        cleaning: 'YES',
        washing: 'YES',
        ironing: 'YES',
        arabic_cooking: 'YES',
        sewing: 'NO',
      },
      notesEn: 'Awaiting GAMCA medical clearance scan before publishing to agents.',
      notesAr: 'بانتظار رفع الفحص الطبي قبل النشر للمكاتب.',
      facePhotoPath: '/api/files/face/seed_amina_face.webp',
      fullBodyPhotoPath: '/api/files/full/seed_amina_full.webp',
      registeredById: ownerUser.id,
      updatedById: ownerUser.id,
    },
    {
      id: 'wkr_0005',
      workerCode: 'WKR-2026-0005',
      status: 'CONTRACTED',
      fullNameEn: 'Salma Begum',
      fullNameAr: 'سلمى بيجوم',
      dateOfBirth: new Date('1995-07-03T00:00:00Z'),
      gender: 'FEMALE',
      nationality: 'Bangladeshi',
      religion: 'MUSLIM',
      maritalStatus: 'MARRIED',
      childrenCount: 2,
      placeOfBirthEn: 'Chattogram, Bangladesh',
      placeOfBirthAr: 'شيتاغونغ، بنغلاديش',
      heightCm: 159,
      weightKg: 55,
      phoneNumber: '+880 1611 498201',
      addressEn: 'Hathazari, Chattogram, Bangladesh',
      passportNumber: 'EB6120934',
      passportIssueDate: new Date('2023-03-11T00:00:00Z'),
      passportExpiryDate: new Date('2033-03-10T00:00:00Z'),
      borderNumber: '2201948120',
      iqamaNumber: '2401938472',
      agencyCode: 'BGD-DHK-09',
      occupationCode: 'ELDERLY_CARE',
      expectedSalarySar: 1350,
      educationCode: 'SECONDARY',
      experienceYears: 4,
      previousCountries: [{ countryCode: 'KSA', years: 4 }],
      arabicLevel: 'FLUENT',
      englishLevel: 'BASIC',
      skillsMatrix: {
        baby_care: 'YES',
        child_care: 'YES',
        elderly_care: 'YES',
        cleaning: 'YES',
        washing: 'YES',
        ironing: 'YES',
        arabic_cooking: 'YES',
        sewing: 'WILLING',
      },
      notesEn: 'Contracted with Riyadh sponsor via Al-Jazira International Manpower.',
      notesAr: 'تم التعاقد مع كفيل في الرياض عبر شركة الجزيرة الدولية للاستقدام.',
      facePhotoPath: '/api/files/face/seed_amina_face.webp',
      fullBodyPhotoPath: '/api/files/full/seed_amina_full.webp',
      contractedCompanyId: 'comp_aljazira',
      contractedAt: new Date('2026-10-28T00:00:00Z'),
      contractedNotes: 'Visa stamped and flight scheduled via Hazrat Shahjalal Intl.',
      registeredById: ownerUser.id,
      updatedById: ownerUser.id,
    },
  ]);

  await backfillWorkerOperations();
  await db.insert(workerDocuments).values([
    {
      id: 'doc_001',
      workerId: 'wkr_0001',
      docType: 'PASSPORT_SCAN',
      fileName: 'Amina_Begum_Passport_Bio.pdf',
      filePath: '/api/files/face/seed_amina_face.webp',
      uploadedById: ownerUser.id,
    },
    {
      id: 'doc_002',
      workerId: 'wkr_0001',
      docType: 'GAMCA_MEDICAL',
      fileName: 'Amina_GAMCA_Fit_Report.pdf',
      filePath: '/api/files/face/seed_amina_face.webp',
      uploadedById: ownerUser.id,
    },
    {
      id: 'doc_003',
      workerId: 'wkr_0002',
      docType: 'POLICE_CLEARANCE',
      fileName: 'Karim_Uddin_PCC_Dhaka.pdf',
      filePath: '/api/files/face/seed_karim_face.webp',
      uploadedById: ownerUser.id,
    },
  ]);

  await db.insert(auditLogs).values([
    {
      id: 'aud_001',
      actorId: ownerUser.id,
      action: 'COMPANY_CREATED',
      entityType: 'Company',
      entityId: 'comp_aljazira',
      metadata: { nameEn: 'Al-Jazira International Manpower' },
    },
  ]);
}
