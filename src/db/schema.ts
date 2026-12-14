import {
  mysqlTable,
  mysqlEnum,
  varchar,
  text,
  int,
  boolean,
  date,
  datetime,
  timestamp,
  json,
  index,
  uniqueIndex,
  decimal,
} from 'drizzle-orm/mysql-core';
import { sql, relations } from 'drizzle-orm';
import type { EmployeePermission } from '../lib/employee-permissions.ts';

export const userRoleEnum = mysqlEnum('role', ['ADMIN', 'EMPLOYEE', 'COMPANY']);
export const workerStatusEnum = mysqlEnum('status', [
  'DRAFT',
  'PUBLISHED',
  'UNPUBLISHED',
  'CONTRACTED',
  'REJECTED',
]);
export const cvLanguageEnum = mysqlEnum('language', ['EN', 'AR']);
export const cvFormatEnum = mysqlEnum('format', ['PDF', 'PNG']);

export interface VisibleFieldsConfig {
  height: boolean;
  weight: boolean;
  children: boolean;
  notes: boolean;
  education: boolean;
  placeOfBirth: boolean;
}

export interface PreviousCountryExperience {
  countryCode: string;
  years: number;
}

export interface SkillsMatrix {
  baby_care: 'YES' | 'NO' | 'WILLING';
  child_care: 'YES' | 'NO' | 'WILLING';
  elderly_care: 'YES' | 'NO' | 'WILLING';
  cleaning: 'YES' | 'NO' | 'WILLING';
  washing: 'YES' | 'NO' | 'WILLING';
  ironing: 'YES' | 'NO' | 'WILLING';
  arabic_cooking: 'YES' | 'NO' | 'WILLING';
  sewing: 'YES' | 'NO' | 'WILLING';
}

export const companies = mysqlTable('companies', {
  id: varchar('id', { length: 64 }).primaryKey(),
  nameEn: varchar('name_en', { length: 255 }).notNull(),
  nameAr: varchar('name_ar', { length: 255 }).notNull(),
  country: varchar('country', { length: 120 }).notNull().default('Saudi Arabia'),
  licenseNumber: varchar('license_number', { length: 120 }),
  address: text('address'),
  contactEmail: varchar('contact_email', { length: 255 }),
  contactPhone: varchar('contact_phone', { length: 64 }),
  logoPath: text('logo_path'),
  cvHeaderPath: text('cv_header_path'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
});

export const companyCvTemplates = mysqlTable('company_cv_templates', {
  id: varchar('id', { length: 64 }).primaryKey(),
  companyId: varchar('company_id', { length: 64 })
    .notNull()
    .unique()
    .references(() => companies.id, { onDelete: 'cascade' }),
  primaryColor: varchar('primary_color', { length: 32 }).notNull().default('#0F172A'),
  secondaryColor: varchar('secondary_color', { length: 32 }).notNull().default('#F1F5F9'),
  accentColor: varchar('accent_color', { length: 32 }).notNull().default('#0284C7'),
  headerTextEn: text('header_text_en'),
  headerTextAr: text('header_text_ar'),
  footerTextEn: text('footer_text_en'),
  footerTextAr: text('footer_text_ar'),
  showPassportNumber: boolean('show_passport_number').notNull().default(true),
  showSalary: boolean('show_salary').notNull().default(true),
  showBorderAndIqama: boolean('show_border_and_iqama').notNull().default(true),
  visibleFields: json('visible_fields').$type<VisibleFieldsConfig>().notNull(),
  updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
});

export const users = mysqlTable(
  'users',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    fullName: varchar('full_name', { length: 255 }).notNull(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    role: mysqlEnum('role', ['ADMIN', 'EMPLOYEE', 'COMPANY']).notNull(),
    companyId: varchar('company_id', { length: 64 }).references(() => companies.id, {
      onDelete: 'restrict',
    }),
    isActive: boolean('is_active').notNull().default(true),
    credentialsPending: boolean('credentials_pending').notNull().default(false),
    activeCompanyId: varchar('active_company_id', { length: 64 }).generatedAlwaysAs(sql`CASE WHEN role = 'COMPANY' AND is_active = TRUE THEN company_id ELSE NULL END`, { mode: 'stored' }),
    isSuperAdmin: boolean('is_super_admin').notNull().default(false),
    permissions: json('permissions').$type<EmployeePermission[] | null>(),
    tokenVersion: int('token_version').notNull().default(0),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
  },
  (table) => [index('users_role_company_idx').on(table.role, table.companyId), uniqueIndex('users_one_active_company').on(table.activeCompanyId)]
);

export const localAgents = mysqlTable('local_agents', {
  id: varchar('id', { length: 36 }).primaryKey(),
  fullName: varchar('full_name', { length: 255 }).notNull(),
  phoneNumber: varchar('phone_number', { length: 64 }).notNull(),
  address: text('address'),
  nidNumber: varchar('nid_number', { length: 64 }),
  portraitPath: varchar('portrait_path', { length: 255 }),
}, (table) => [
  index('local_agents_name_idx').on(table.fullName, table.id),
  uniqueIndex('local_agents_portrait_idx').on(table.portraitPath),
]);

export const workers = mysqlTable(
  'workers',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    workerCode: varchar('worker_code', { length: 64 }).notNull().unique(),
    status: workerStatusEnum
      .notNull()
      .default('DRAFT'),

    // 1. Personal Information
    fullNameEn: varchar('full_name_en', { length: 255 }).notNull(),
    fullNameAr: varchar('full_name_ar', { length: 255 }),
    dateOfBirth: datetime('date_of_birth', { mode: 'date' }),
    gender: varchar('gender', { length: 32 }),
    nationality: varchar('nationality', { length: 120 }).notNull().default('Bangladeshi'),
    religion: varchar('religion', { length: 64 }),
    maritalStatus: varchar('marital_status', { length: 64 }),
    childrenCount: int('children_count').notNull().default(0),
    placeOfBirthEn: varchar('place_of_birth_en', { length: 255 }),
    placeOfBirthAr: varchar('place_of_birth_ar', { length: 255 }),
    heightCm: int('height_cm'),
    weightKg: int('weight_kg'),
    phoneNumber: varchar('phone_number', { length: 64 }),
    addressEn: text('address_en'),

    // 2. Passport & GCC Returnee Information
    passportNumber: varchar('passport_number', { length: 64 }).unique(),
    passportIssueDate: datetime('passport_issue_date', { mode: 'date' }),
    passportExpiryDate: datetime('passport_expiry_date', { mode: 'date' }),
    borderNumber: varchar('border_number', { length: 64 }),
    iqamaNumber: varchar('iqama_number', { length: 64 }),
    agencyCode: varchar('agency_code', { length: 64 }).notNull().default('BGD'),

    // 3. Occupation, Experience & Compensation
    occupationCode: varchar('occupation_code', { length: 64 }),
    expectedSalarySar: int('expected_salary_sar'),
    educationCode: varchar('education_code', { length: 64 }),
    experienceYears: int('experience_years').notNull().default(0),
    previousCountries: json('previous_countries').$type<PreviousCountryExperience[]>(),

    // 4. Language & Domestic Skills Matrix
    arabicLevel: varchar('arabic_level', { length: 32 }).notNull().default('NO'),
    englishLevel: varchar('english_level', { length: 32 }).notNull().default('NO'),
    skillsMatrix: json('skills_matrix').$type<SkillsMatrix>().notNull(),
    notesEn: text('notes_en'),
    notesAr: text('notes_ar'),

    // 5. Mandatory CV Photographs
    facePhotoPath: text('face_photo_path'),
    fullBodyPhotoPath: text('full_body_photo_path'),

    // 6. Contracting Outcome
    contractedCompanyId: varchar('contracted_company_id', { length: 64 }).references(
      () => companies.id
    ),
    contractedAt: datetime('contracted_at', { mode: 'date' }),
    contractedNotes: text('contracted_notes'),

    // 7. Audit & Ownership
    registeredById: varchar('registered_by_id', { length: 64 })
      .notNull()
      .references(() => users.id),
    updatedById: varchar('updated_by_id', { length: 64 }).references(() => users.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
  },
  (table) => [
    index('workers_status_occ_idx').on(table.status, table.occupationCode),
    index('workers_updated_idx').on(table.updatedAt),
    index('workers_status_updated_idx').on(table.status, table.updatedAt),
    index('workers_status_created_idx').on(table.status, table.createdAt),
    index('workers_company_idx').on(table.contractedCompanyId),
    index('workers_registrar_idx').on(table.registeredById),
  ]
);

export const workerDocuments = mysqlTable(
  'worker_documents',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    workerId: varchar('worker_id', { length: 64 })
      .notNull()
      .references(() => workers.id, { onDelete: 'cascade' }),
    docType: varchar('doc_type', { length: 64 }).notNull(),
    fileName: varchar('file_name', { length: 255 }).notNull(),
    filePath: text('file_path').notNull(),
    expiryDate: datetime('expiry_date', { mode: 'date' }),
    uploadedById: varchar('uploaded_by_id', { length: 64 }).notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [index('worker_docs_worker_idx').on(table.workerId)]
);

export const cvDownloadLogs = mysqlTable(
  'cv_download_logs',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    workerId: varchar('worker_id', { length: 64 })
      .notNull()
      .references(() => workers.id, { onDelete: 'cascade' }),
    agentId: varchar('agent_id', { length: 64 })
      .notNull()
      .references(() => users.id),
    companyId: varchar('company_id', { length: 64 })
      .notNull()
      .references(() => companies.id),
    language: mysqlEnum('language', ['EN', 'AR']).notNull(),
    format: mysqlEnum('format', ['PDF', 'PNG']).notNull(),
    downloadedAt: timestamp('downloaded_at').notNull().defaultNow(),
  },
  (table) => [
    index('cv_logs_company_date_idx').on(table.companyId, table.downloadedAt),
    index('cv_logs_worker_idx').on(table.workerId),
    index('cv_logs_agent_date_idx').on(table.agentId, table.downloadedAt),
  ]
);

export const auditLogs = mysqlTable(
  'audit_logs',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    actorId: varchar('actor_id', { length: 64 }).references(() => users.id),
    action: varchar('action', { length: 120 }).notNull(),
    entityType: varchar('entity_type', { length: 64 }).notNull(),
    entityId: varchar('entity_id', { length: 64 }),
    workerId: varchar('worker_id', { length: 64 }),
    metadata: json('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('audit_logs_created_idx').on(table.createdAt),
    index('audit_entity_date_idx').on(table.entityId, table.createdAt),
    index('audit_actor_date_idx').on(table.actorId, table.createdAt),
    index('audit_worker_date_idx').on(table.workerId, table.createdAt),
  ]
);

export const agentCustomers = mysqlTable(
  'agent_customers',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    agentId: varchar('agent_id', { length: 64 })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fullName: varchar('full_name', { length: 255 }).notNull(),
    countryCode: varchar('country_code', { length: 16 }).notNull(),
    phoneNumber: varchar('phone_number', { length: 32 }).notNull(),
    whatsappJid: varchar('whatsapp_jid', { length: 128 }),
    whatsappStatus: varchar('whatsapp_status', { length: 32 }).notNull().default('UNVERIFIED'),
    notes: text('notes'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow().onUpdateNow(),
  },
  (table) => [
    uniqueIndex('agent_customers_agent_phone_uq').on(table.agentId, table.phoneNumber),
    index('agent_customers_agent_idx').on(table.agentId),
  ]
);

export const cvShareLogs = mysqlTable(
  'cv_share_logs',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    agentId: varchar('agent_id', { length: 64 })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    customerId: varchar('customer_id', { length: 64 })
      .notNull()
      .references(() => agentCustomers.id, { onDelete: 'cascade' }),
    workerId: varchar('worker_id', { length: 64 })
      .notNull()
      .references(() => workers.id, { onDelete: 'cascade' }),
    language: varchar('language', { length: 8 }).notNull(),
    format: varchar('format', { length: 8 }).notNull(),
    status: varchar('status', { length: 16 }).notNull(),
    errorMsg: text('error_msg'),
    sentAt: timestamp('sent_at').notNull().defaultNow(),
  },
  (table) => [
    index('cv_share_logs_customer_idx').on(table.customerId, table.sentAt),
    index('cv_share_logs_agent_idx').on(table.agentId, table.sentAt),
    index('cv_share_logs_worker_idx').on(table.workerId),
  ]
);

export const companiesRelations = relations(companies, ({ one, many }) => ({
  template: one(companyCvTemplates, {
    fields: [companies.id],
    references: [companyCvTemplates.companyId],
  }),
  agents: many(users),
  contractedWorkers: many(workers),
  cvDownloads: many(cvDownloadLogs),
}));

export const companyCvTemplatesRelations = relations(companyCvTemplates, ({ one }) => ({
  company: one(companies, {
    fields: [companyCvTemplates.companyId],
    references: [companies.id],
  }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  company: one(companies, {
    fields: [users.companyId],
    references: [companies.id],
  }),
  cvDownloads: many(cvDownloadLogs),
  auditLogs: many(auditLogs),
  customers: many(agentCustomers),
  cvShares: many(cvShareLogs),
}));

export const agentCustomersRelations = relations(agentCustomers, ({ one, many }) => ({
  agent: one(users, {
    fields: [agentCustomers.agentId],
    references: [users.id],
  }),
  shareLogs: many(cvShareLogs),
}));

export const cvShareLogsRelations = relations(cvShareLogs, ({ one }) => ({
  agent: one(users, {
    fields: [cvShareLogs.agentId],
    references: [users.id],
  }),
  customer: one(agentCustomers, {
    fields: [cvShareLogs.customerId],
    references: [agentCustomers.id],
  }),
  worker: one(workers, {
    fields: [cvShareLogs.workerId],
    references: [workers.id],
  }),
}));

export const workersRelations = relations(workers, ({ one, many }) => ({
  contractedCompany: one(companies, {
    fields: [workers.contractedCompanyId],
    references: [companies.id],
  }),
  registeredBy: one(users, {
    fields: [workers.registeredById],
    references: [users.id],
  }),
  documents: many(workerDocuments),
  cvDownloads: many(cvDownloadLogs),
  cvShareLogs: many(cvShareLogs),
}));

export const workerDocumentsRelations = relations(workerDocuments, ({ one }) => ({
  worker: one(workers, {
    fields: [workerDocuments.workerId],
    references: [workers.id],
  }),
}));

export const cashFlowEntries = mysqlTable('cash_flow_entries', {
  placementId: varchar('placement_id', { length: 64 }),
  id: varchar('id', { length: 64 }).primaryKey(),
  type: mysqlEnum('type', ['PAYMENT', 'DEPOSIT']).notNull(),
  workerId: varchar('worker_id', { length: 64 }).references(() => workers.id, { onDelete: 'restrict' }),
  companyId: varchar('company_id', { length: 64 }).references(() => companies.id, { onDelete: 'restrict' }),
  amount: decimal('amount', { precision: 14, scale: 2 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  transactionDate: date('transaction_date', { mode: 'string' }),
  usesRecordedDate: boolean('uses_recorded_date').notNull().default(false),
  transactionReference: varchar('transaction_reference', { length: 120 }),
  paymentMethod: mysqlEnum('payment_method', ['CASH', 'BANK', 'OTHER']),
  comment: text('comment'),
  createdById: varchar('created_by_id', { length: 64 }).notNull().references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  version: int('version').notNull().default(0),
  deletedAt: datetime('deleted_at', { mode: 'date', fsp: 3 }),
}, table => [
  index('cash_flow_created_idx').on(table.createdAt, table.id),
  index('cash_flow_placement_idx').on(table.placementId),
  index('cash_flow_worker_idx').on(table.workerId),
  index('cash_flow_company_idx').on(table.companyId),
  index('cash_flow_active_date_idx').on(table.deletedAt, table.currency, table.transactionDate),
  index('cash_flow_company_active_idx').on(table.companyId, table.deletedAt, table.currency),
]);

// Contract follow-up is independent of recruitment publication status.
export const contractSettings = mysqlTable('contract_settings', {
  id: int('id').primaryKey(),
  durationDays: int('duration_days').notNull(),
  updatedBy: varchar('updated_by', { length: 64 }),
  updatedAt: datetime('updated_at', { mode: 'date', fsp: 3 }).notNull(),
});
export const workerLifecycle = mysqlTable('worker_lifecycle', {
  workerId: varchar('worker_id', { length: 64 }).primaryKey().references(() => workers.id, { onDelete: 'cascade' }),
  status: varchar('status', { length: 32 }).notNull().default('pending_contact'),
  contactedAt: datetime('contacted_at', { mode: 'date', fsp: 3 }),
  countdownDeadline: datetime('countdown_deadline', { mode: 'date', fsp: 3 }),
  stoppedAt: datetime('stopped_at', { mode: 'date', fsp: 3 }),
  completedAt: datetime('completed_at', { mode: 'date', fsp: 3 }),
  finalDecisionAt: datetime('final_decision_at', { mode: 'date', fsp: 3 }),
  version: int('version').notNull().default(0),
}, table => [index('lifecycle_status_deadline').on(table.status, table.countdownDeadline)]);
export const contractProblems = mysqlTable('contract_problems', {
  id: varchar('id', { length: 64 }).primaryKey(),
  workerId: varchar('worker_id', { length: 64 }).notNull().references(() => workers.id, { onDelete: 'cascade' }),
  description: text('description').notNull(), supportingNotes: text('supporting_notes'),
  reportedBy: varchar('reported_by', { length: 64 }).notNull(),
  reportedAt: datetime('reported_at', { mode: 'date', fsp: 3 }).notNull(),
  decision: varchar('decision', { length: 16 }), resolvedBy: varchar('resolved_by', { length: 64 }),
  resolvedAt: datetime('resolved_at', { mode: 'date', fsp: 3 }), resolutionNotes: text('resolution_notes'),
}, table => [index('problem_worker').on(table.workerId, table.reportedAt)]);
export const lifecycleEvents = mysqlTable('lifecycle_events', {
  id: varchar('id', { length: 64 }).primaryKey(),
  workerId: varchar('worker_id', { length: 64 }).notNull().references(() => workers.id, { onDelete: 'cascade' }),
  requestId: varchar('request_id', { length: 64 }).notNull().unique(),
  previousStatus: varchar('previous_status', { length: 32 }), newStatus: varchar('new_status', { length: 32 }).notNull(),
  action: varchar('action', { length: 40 }).notNull(), actorId: varchar('actor_id', { length: 64 }),
  occurredAt: datetime('occurred_at', { mode: 'date', fsp: 3 }).notNull(),
  version: int('version').notNull().default(0),
  notes: text('notes'), problemId: varchar('problem_id', { length: 64 }),
}, table => [index('lifecycle_history').on(table.workerId, table.occurredAt)]);

// Worker approval and placement history. Legacy identifiers are retained unchanged.
export const workerOperations = mysqlTable('worker_operations', {
  workerId: varchar('worker_id', {length:64}).primaryKey(),
  version: int('version').notNull().default(0),
  published: boolean('published').notNull().default(false),
  archived: boolean('archived').notNull().default(false),
  approvedProfile: json('approved_profile'),
  currentPlacementId: varchar('current_placement_id',{length:64}),
  updatedAt: datetime('updated_at',{fsp:3,mode:'date'}).notNull(),
  approvedFaceKey: varchar('approved_face_key', { length: 64 }).generatedAlwaysAs(sql`SHA2(JSON_UNQUOTE(JSON_EXTRACT(approved_profile, '$.facePhotoPath')), 256)`, { mode: 'stored' }),
  approvedFullKey: varchar('approved_full_key', { length: 64 }).generatedAlwaysAs(sql`SHA2(JSON_UNQUOTE(JSON_EXTRACT(approved_profile, '$.fullBodyPhotoPath')), 256)`, { mode: 'stored' }),
}, table => [
  index('worker_visibility_idx').on(table.archived, table.published),
  index('worker_current_placement_idx').on(table.currentPlacementId),
  index('worker_approved_face_idx').on(table.approvedFaceKey, table.archived, table.published, table.currentPlacementId),
  index('worker_approved_full_idx').on(table.approvedFullKey, table.archived, table.published, table.currentPlacementId),
]);
export const workerPlacements = mysqlTable('worker_placements', {
  id: varchar('id',{length:64}).primaryKey(),workerId:varchar('worker_id',{length:64}).notNull(),companyId:varchar('company_id',{length:64}).notNull(),
  profile:json('profile').notNull(),state:json('state').notNull(),placedAt:datetime('placed_at',{fsp:3,mode:'date'}),placedBy:varchar('placed_by',{length:64}),
  endedAt:datetime('ended_at',{fsp:3,mode:'date'}),endReason:text('end_reason'),legacy:boolean('legacy').notNull().default(false),
  profileFaceKey: varchar('profile_face_key', { length: 64 }).generatedAlwaysAs(sql`SHA2(JSON_UNQUOTE(JSON_EXTRACT(profile, '$.facePhotoPath')), 256)`, { mode: 'stored' }),
  profileFullKey: varchar('profile_full_key', { length: 64 }).generatedAlwaysAs(sql`SHA2(JSON_UNQUOTE(JSON_EXTRACT(profile, '$.fullBodyPhotoPath')), 256)`, { mode: 'stored' }),
},t=>[
  index('placement_worker').on(t.workerId),index('placement_company').on(t.companyId),
  index('placement_face_idx').on(t.companyId,t.profileFaceKey),
  index('placement_full_idx').on(t.companyId,t.profileFullKey),
  index('placement_company_worker_idx').on(t.companyId,t.workerId,t.placedAt),
]);
export const workerApprovals = mysqlTable('worker_approvals', {
  id:varchar('id',{length:64}).primaryKey(),workerId:varchar('worker_id',{length:64}).notNull(),placementId:varchar('placement_id',{length:64}),
  kind:varchar('kind',{length:16}).notNull(),status:varchar('status',{length:24}).notNull().default('pending'),expectedVersion:int('expected_version').notNull(),
  payload:json('payload').notNull(),requestedBy:varchar('requested_by',{length:64}).notNull(),requestedAt:datetime('requested_at',{fsp:3,mode:'date'}).notNull(),
  decidedBy:varchar('decided_by',{length:64}),decidedAt:datetime('decided_at',{fsp:3,mode:'date'}),decisionNotes:text('decision_notes'),
},t=>[index('approval_worker').on(t.workerId,t.status)]);
export const workerOperationEvents = mysqlTable('worker_operation_events', {
  id:varchar('id',{length:64}).primaryKey(),workerId:varchar('worker_id',{length:64}).notNull(),placementId:varchar('placement_id',{length:64}),actorId:varchar('actor_id',{length:64}),
  action:varchar('action',{length:64}).notNull(),details:json('details').notNull(),occurredAt:datetime('occurred_at',{fsp:3,mode:'date'}).notNull(),
},t=>[index('operation_history').on(t.workerId,t.occurredAt)]);
export const workerDocumentVersions = mysqlTable('worker_document_versions', {
  id:varchar('id',{length:64}).primaryKey(),workerId:varchar('worker_id',{length:64}).notNull(),document:json('document').notNull(),removedBy:varchar('removed_by',{length:64}).notNull(),removedAt:datetime('removed_at',{fsp:3,mode:'date'}).notNull(),
}, table => [index('worker_doc_versions_idx').on(table.workerId, table.removedAt)]);
