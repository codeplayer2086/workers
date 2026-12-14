import { assertWorkerDatabaseTarget } from '../lib/worker-database-target.ts';
import { ensureWorkerOperations } from './worker-operations-bootstrap.ts';
import { ensureLifecycleTables } from './lifecycle-bootstrap.ts';
import { ensureCashFlowTable } from './cash-flow-bootstrap.ts';
import { pool } from './index.ts';
import type { RowDataPacket } from 'mysql2';
import { workers } from './schema.ts';
import { ensurePerformanceSchema } from './performance-bootstrap.ts';
import { backfillWorkerOperations } from '../lib/worker-operations-service.ts';

const WORKER_STATUS_COLUMN = `${workers.status.getSQLType()} NOT NULL DEFAULT 'DRAFT'`;

const MYSQL_DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS local_agents (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    full_name VARCHAR(255) NOT NULL,
    phone_number VARCHAR(64) NOT NULL,
    address TEXT NULL,
    nid_number VARCHAR(64) NULL,
    portrait_path VARCHAR(255) NULL,
    INDEX local_agents_name_idx (full_name, id),
    UNIQUE INDEX local_agents_portrait_idx (portrait_path)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS companies (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    name_en VARCHAR(255) NOT NULL,
    name_ar VARCHAR(255) NOT NULL,
    country VARCHAR(120) NOT NULL DEFAULT 'Saudi Arabia',
    license_number VARCHAR(120) NULL,
    address TEXT NULL,
    contact_email VARCHAR(255) NULL,
    contact_phone VARCHAR(64) NULL,
    logo_path TEXT NULL,
    cv_header_path TEXT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS company_cv_templates (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    company_id VARCHAR(64) NOT NULL UNIQUE,
    primary_color VARCHAR(32) NOT NULL DEFAULT '#0F172A',
    secondary_color VARCHAR(32) NOT NULL DEFAULT '#F1F5F9',
    accent_color VARCHAR(32) NOT NULL DEFAULT '#0284C7',
    header_text_en TEXT NULL,
    header_text_ar TEXT NULL,
    footer_text_en TEXT NULL,
    footer_text_ar TEXT NULL,
    show_passport_number BOOLEAN NOT NULL DEFAULT TRUE,
    show_salary BOOLEAN NOT NULL DEFAULT TRUE,
    show_border_and_iqama BOOLEAN NOT NULL DEFAULT TRUE,
    visible_fields JSON NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_template_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role ENUM('ADMIN', 'EMPLOYEE', 'COMPANY') NOT NULL,
    company_id VARCHAR(64) NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
    permissions JSON NULL,
    token_version INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX users_role_company_idx (role, company_id),
    CONSTRAINT fk_user_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS workers (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    worker_code VARCHAR(64) NOT NULL UNIQUE,
    status ${WORKER_STATUS_COLUMN},
    full_name_en VARCHAR(255) NOT NULL,
    full_name_ar VARCHAR(255) NULL,
    date_of_birth DATETIME NOT NULL,
    gender VARCHAR(32) NOT NULL,
    nationality VARCHAR(120) NOT NULL DEFAULT 'Bangladeshi',
    religion VARCHAR(64) NOT NULL,
    marital_status VARCHAR(64) NOT NULL,
    children_count INT NOT NULL DEFAULT 0,
    place_of_birth_en VARCHAR(255) NULL,
    place_of_birth_ar VARCHAR(255) NULL,
    height_cm INT NULL,
    weight_kg INT NULL,
    phone_number VARCHAR(64) NULL,
    address_en TEXT NULL,
    passport_number VARCHAR(64) NOT NULL UNIQUE,
    passport_issue_date DATETIME NULL,
    passport_expiry_date DATETIME NULL,
    border_number VARCHAR(64) NULL,
    iqama_number VARCHAR(64) NULL,
    agency_code VARCHAR(64) NOT NULL DEFAULT 'BGD',
    occupation_code VARCHAR(64) NOT NULL,
    expected_salary_sar INT NULL,
    education_code VARCHAR(64) NULL,
    experience_years INT NOT NULL DEFAULT 0,
    previous_countries JSON NULL,
    arabic_level VARCHAR(32) NOT NULL DEFAULT 'NO',
    english_level VARCHAR(32) NOT NULL DEFAULT 'NO',
    skills_matrix JSON NOT NULL,
    notes_en TEXT NULL,
    notes_ar TEXT NULL,
    face_photo_path TEXT NULL,
    full_body_photo_path TEXT NULL,
    contracted_company_id VARCHAR(64) NULL,
    contracted_at DATETIME NULL,
    contracted_notes TEXT NULL,
    registered_by_id VARCHAR(64) NOT NULL,
    updated_by_id VARCHAR(64) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX workers_status_occ_idx (status, occupation_code),
    INDEX workers_passport_idx (passport_number),
    CONSTRAINT fk_worker_contract_company FOREIGN KEY (contracted_company_id) REFERENCES companies(id),
    CONSTRAINT fk_worker_registered_by FOREIGN KEY (registered_by_id) REFERENCES users(id),
    CONSTRAINT fk_worker_updated_by FOREIGN KEY (updated_by_id) REFERENCES users(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS worker_documents (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    worker_id VARCHAR(64) NOT NULL,
    doc_type VARCHAR(64) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_path TEXT NOT NULL,
    expiry_date DATETIME NULL,
    uploaded_by_id VARCHAR(64) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX worker_docs_worker_idx (worker_id),
    CONSTRAINT fk_doc_worker FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS cv_download_logs (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    worker_id VARCHAR(64) NOT NULL,
    agent_id VARCHAR(64) NOT NULL,
    company_id VARCHAR(64) NOT NULL,
    language ENUM('EN', 'AR') NOT NULL,
    format ENUM('PDF', 'PNG') NOT NULL,
    downloaded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX cv_logs_company_date_idx (company_id, downloaded_at),
    INDEX cv_logs_worker_idx (worker_id),
    CONSTRAINT fk_cvlog_worker FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
    CONSTRAINT fk_cvlog_agent FOREIGN KEY (agent_id) REFERENCES users(id),
    CONSTRAINT fk_cvlog_company FOREIGN KEY (company_id) REFERENCES companies(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    actor_id VARCHAR(64) NULL,
    action VARCHAR(120) NOT NULL,
    entity_type VARCHAR(64) NOT NULL,
    entity_id VARCHAR(64) NULL,
    metadata JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX audit_logs_created_idx (created_at),
    CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS agent_customers (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    agent_id VARCHAR(64) NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    country_code VARCHAR(16) NOT NULL,
    phone_number VARCHAR(32) NOT NULL,
    whatsapp_jid VARCHAR(128) NULL,
    whatsapp_status VARCHAR(32) NOT NULL DEFAULT 'UNVERIFIED',
    notes TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY agent_customers_agent_phone_uq (agent_id, phone_number),
    INDEX agent_customers_agent_idx (agent_id),
    CONSTRAINT fk_customer_agent FOREIGN KEY (agent_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS cv_share_logs (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    agent_id VARCHAR(64) NOT NULL,
    customer_id VARCHAR(64) NOT NULL,
    worker_id VARCHAR(64) NOT NULL,
    language VARCHAR(8) NOT NULL,
    format VARCHAR(8) NOT NULL,
    status VARCHAR(16) NOT NULL,
    error_msg TEXT NULL,
    sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX cv_share_logs_customer_idx (customer_id, sent_at),
    INDEX cv_share_logs_agent_idx (agent_id, sent_at),
    INDEX cv_share_logs_worker_idx (worker_id),
    CONSTRAINT fk_sharelog_agent FOREIGN KEY (agent_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_sharelog_customer FOREIGN KEY (customer_id) REFERENCES agent_customers(id) ON DELETE CASCADE,
    CONSTRAINT fk_sharelog_worker FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

export async function ensureMySqlTablesExist(): Promise<void> {
  assertWorkerDatabaseTarget(process.env);
  const schemaVersion = 2;
  let currentVersion = 0;
  try {
    const [versions] = await pool.query<RowDataPacket[]>('SELECT version FROM portal_schema_versions WHERE component=?', ['portal']);
    currentVersion = Number(versions[0]?.version ?? 0);
    if (currentVersion >= schemaVersion) return;
  } catch (error) {
    if ((error as { code?: string }).code !== 'ER_NO_SUCH_TABLE') throw error;
  }
  if (currentVersion < 1) await ensureInitialSchema();
  const [permissionColumns] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM users LIKE 'permissions'");
  if (!permissionColumns.length) {
    await pool.query('ALTER TABLE users ADD COLUMN permissions JSON NULL AFTER is_super_admin').catch(error => {
      if (error.code !== 'ER_DUP_FIELDNAME') throw error;
    });
  }
  await pool.query('CREATE TABLE IF NOT EXISTS portal_schema_versions (component VARCHAR(32) PRIMARY KEY, version INT NOT NULL) ENGINE=InnoDB');
  await pool.query(
    'INSERT INTO portal_schema_versions (component,version) VALUES (?,?) ON DUPLICATE KEY UPDATE version=GREATEST(version,VALUES(version))',
    ['portal', schemaVersion],
  );
}

async function ensureInitialSchema() {
  for (const stmt of MYSQL_DDL_STATEMENTS) {
    await pool.query(stmt);
  }
  await ensureCashFlowTable(pool);
  await ensureWorkerOperations(pool);



  // Upgrade pre-existing MySQL databases cleanly without requiring manual ALTER TABLE
  const [[workerStatus]] = await pool.query<(RowDataPacket & { Type: string })[]>(
    "SHOW COLUMNS FROM workers LIKE 'status'"
  );
  if (workerStatus?.Type.replace(/\s/g, '').toUpperCase() === "ENUM('DRAFT','PUBLISHED','UNPUBLISHED','CONTRACTED')") {
    await pool.query(`ALTER TABLE workers MODIFY COLUMN status ${WORKER_STATUS_COLUMN}`);
  }

  const [encColRows] = await pool.query("SHOW COLUMNS FROM users LIKE 'encrypted_password'");
  if (Array.isArray(encColRows) && encColRows.length > 0) {
    await pool.query('UPDATE users SET encrypted_password = NULL WHERE encrypted_password IS NOT NULL');
    await pool.query('ALTER TABLE users DROP COLUMN encrypted_password');
  }

  const [tokenVerRows] = await pool.query("SHOW COLUMNS FROM users LIKE 'token_version'");
  if (Array.isArray(tokenVerRows) && tokenVerRows.length === 0) {
    await pool.query(
      'ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0 AFTER is_active'
    );
  }

  const [headerColumns] = await pool.query("SHOW COLUMNS FROM companies LIKE 'cv_header_path'");
  if (Array.isArray(headerColumns) && !headerColumns.length) {
    await pool.query('ALTER TABLE companies ADD COLUMN cv_header_path TEXT NULL');
  }
  await ensureLifecycleTables();
  const [pendingColumn] = await pool.query("SHOW COLUMNS FROM users LIKE 'credentials_pending'");
  if (Array.isArray(pendingColumn) && !pendingColumn.length) {
    await pool.query('ALTER TABLE users ADD COLUMN credentials_pending BOOLEAN NOT NULL DEFAULT FALSE');
  }
  const [[roleColumn]] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM users LIKE 'role'");
  if (!String(roleColumn.Type).includes("'COMPANY'")) {
    await pool.query("ALTER TABLE users MODIFY role ENUM('ADMIN','EMPLOYEE','AGENT','COMPANY_REPRESENTATIVE','COMPANY') NOT NULL");
  }
  // Only legacy rows are reset. Rerunning bootstrap preserves configured Company accounts.
  await pool.query("UPDATE users SET role = 'COMPANY', is_active = FALSE, credentials_pending = TRUE, token_version = token_version + 1 WHERE role IN ('AGENT','COMPANY_REPRESENTATIVE')");
  const [oldColumn] = await pool.query("SHOW COLUMNS FROM users LIKE 'active_representative_company'");
  if (Array.isArray(oldColumn) && oldColumn.length) {
    await pool.query('ALTER TABLE users DROP COLUMN active_representative_company');
  }
  const [activeColumn] = await pool.query("SHOW COLUMNS FROM users LIKE 'active_company_id'");
  if (Array.isArray(activeColumn) && !activeColumn.length) {
    await pool.query("ALTER TABLE users ADD COLUMN active_company_id VARCHAR(64) GENERATED ALWAYS AS (CASE WHEN role = 'COMPANY' AND is_active = TRUE THEN company_id ELSE NULL END) STORED, ADD UNIQUE INDEX users_one_active_company (active_company_id)");
  }
  if (String(roleColumn.Type) !== "enum('ADMIN','EMPLOYEE','COMPANY')") {
    await pool.query("ALTER TABLE users MODIFY role ENUM('ADMIN','EMPLOYEE','COMPANY') NOT NULL");
  }
  const [superAdminRows] = await pool.query("SHOW COLUMNS FROM users LIKE 'is_super_admin'");
  if (Array.isArray(superAdminRows) && superAdminRows.length === 0) {
    await pool.query(
      'ALTER TABLE users ADD COLUMN is_super_admin BOOLEAN NOT NULL DEFAULT FALSE AFTER is_active'
    );
  }

  try {
    const [uidCols] = await pool.query(
      `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'uid'`
    );
    if (Array.isArray(uidCols) && uidCols.length > 0) {
      const [uidIndexes] = await pool.query(
        `SELECT DISTINCT INDEX_NAME
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME = 'users'
           AND COLUMN_NAME = 'uid'
           AND INDEX_NAME <> 'PRIMARY'`
      );
      if (Array.isArray(uidIndexes)) {
        for (const idxRow of uidIndexes as Array<{ INDEX_NAME?: string; index_name?: string }>) {
          const indexName = idxRow.INDEX_NAME ?? idxRow.index_name;
          if (indexName && /^[A-Za-z0-9_]+$/.test(indexName)) {
            try {
              await pool.query(`ALTER TABLE users DROP INDEX \`${indexName}\``);
            } catch (idxErr) {
              console.warn(`Guarded migration: could not drop index ${indexName} on users.uid:`, idxErr);
            }
          }
        }
      }
      await pool.query('ALTER TABLE users DROP COLUMN uid');
    }
  } catch (err) {
    console.warn('Guarded migration for users.uid failed (continuing startup):', err);
  }
  await ensurePerformanceSchema(pool);
  await backfillWorkerOperations();
}
