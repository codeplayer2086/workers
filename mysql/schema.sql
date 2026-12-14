-- Maktab Placement — MySQL 8 / MariaDB / TiDB Schema (utf8mb4)
-- You can import this via phpMyAdmin OR run `npm run db:push` OR let the server auto-create tables on first API call.
-- In TiDB Cloud SQL Editor: select a database (e.g. `test`, NOT `sys`) in the top-right dropdown or run `USE test;` first.

CREATE TABLE IF NOT EXISTS local_agents (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  full_name VARCHAR(255) NOT NULL,
  phone_number VARCHAR(64) NOT NULL,
  address TEXT NULL,
  nid_number VARCHAR(64) NULL,
  portrait_path VARCHAR(255) NULL,
  INDEX local_agents_name_idx (full_name, id),
  UNIQUE INDEX local_agents_portrait_idx (portrait_path)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS companies (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS company_cv_templates (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  full_name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role ENUM('ADMIN', 'EMPLOYEE', 'COMPANY') NOT NULL,
  company_id VARCHAR(64) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  permissions JSON NULL,
  credentials_pending BOOLEAN NOT NULL DEFAULT FALSE,
  active_company_id VARCHAR(64) GENERATED ALWAYS AS (CASE WHEN role = 'COMPANY' AND is_active = TRUE THEN company_id ELSE NULL END) STORED,
  UNIQUE INDEX users_one_active_company (active_company_id),
  token_version INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX users_role_company_idx (role, company_id),
  CONSTRAINT fk_user_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workers (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  worker_code VARCHAR(64) NOT NULL UNIQUE,
  status ENUM('DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'CONTRACTED', 'REJECTED') NOT NULL DEFAULT 'DRAFT',
  full_name_en VARCHAR(255) NOT NULL,
  full_name_ar VARCHAR(255) NULL,
  date_of_birth DATETIME NULL,
  gender VARCHAR(32) NULL,
  nationality VARCHAR(120) NOT NULL DEFAULT 'Bangladeshi',
  religion VARCHAR(64) NULL,
  marital_status VARCHAR(64) NULL,
  children_count INT NOT NULL DEFAULT 0,
  place_of_birth_en VARCHAR(255) NULL,
  place_of_birth_ar VARCHAR(255) NULL,
  height_cm INT NULL,
  weight_kg INT NULL,
  phone_number VARCHAR(64) NULL,
  address_en TEXT NULL,
  passport_number VARCHAR(64) NULL UNIQUE,
  passport_issue_date DATETIME NULL,
  passport_expiry_date DATETIME NULL,
  border_number VARCHAR(64) NULL,
  iqama_number VARCHAR(64) NULL,
  agency_code VARCHAR(64) NOT NULL DEFAULT 'BGD',
  occupation_code VARCHAR(64) NULL,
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS worker_documents (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cv_download_logs (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  actor_id VARCHAR(64) NULL,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(64) NULL,
  metadata JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX audit_logs_created_idx (created_at),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_customers (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cv_share_logs (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS contract_settings (id INT PRIMARY KEY, duration_days INT NOT NULL, updated_by VARCHAR(64) NULL, updated_at DATETIME(3) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS worker_lifecycle (
      worker_id VARCHAR(64) PRIMARY KEY, status VARCHAR(32) NOT NULL DEFAULT 'pending_contact',
      contacted_at DATETIME(3) NULL, countdown_deadline DATETIME(3) NULL, stopped_at DATETIME(3) NULL,
      completed_at DATETIME(3) NULL, final_decision_at DATETIME(3) NULL, version INT NOT NULL DEFAULT 0,
      INDEX lifecycle_status_deadline (status, countdown_deadline),
      FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contract_problems (
      id VARCHAR(64) PRIMARY KEY, worker_id VARCHAR(64) NOT NULL, description TEXT NOT NULL,
      supporting_notes TEXT NULL, reported_by VARCHAR(64) NOT NULL, reported_at DATETIME(3) NOT NULL,
      decision VARCHAR(16) NULL, resolved_by VARCHAR(64) NULL, resolved_at DATETIME(3) NULL, resolution_notes TEXT NULL,
      INDEX problem_worker (worker_id, reported_at), FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lifecycle_events (
      id VARCHAR(64) PRIMARY KEY, worker_id VARCHAR(64) NOT NULL, request_id VARCHAR(64) NOT NULL UNIQUE,
      previous_status VARCHAR(32) NULL, new_status VARCHAR(32) NOT NULL, action VARCHAR(40) NOT NULL,
      actor_id VARCHAR(64) NULL, occurred_at DATETIME(3) NOT NULL, version INT NOT NULL DEFAULT 0, notes TEXT NULL, problem_id VARCHAR(64) NULL,
      INDEX lifecycle_history (worker_id, occurred_at), FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO contract_settings (id,duration_days,updated_at) VALUES (1,90,UTC_TIMESTAMP(3));


-- Shared internal cash flow ledger. Confirmed records are retained with their worker and actor.
CREATE TABLE IF NOT EXISTS cash_flow_entries (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  placement_id VARCHAR(64) NULL,
  type ENUM('PAYMENT', 'DEPOSIT') NOT NULL,
  worker_id VARCHAR(64) NULL,
  company_id VARCHAR(64) NULL,
  amount DECIMAL(14,2) NOT NULL,
  currency VARCHAR(3) NOT NULL,
  transaction_date DATE NULL,
  uses_recorded_date BOOLEAN NOT NULL DEFAULT FALSE,
  transaction_reference VARCHAR(120) NULL,
  payment_method ENUM('CASH', 'BANK', 'OTHER') NULL,
  comment TEXT NULL,
  created_by_id VARCHAR(64) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  version INT NOT NULL DEFAULT 0,
  deleted_at DATETIME(3) NULL,
  INDEX cash_flow_created_idx (created_at, id),
  INDEX cash_flow_placement_idx (placement_id),
  INDEX cash_flow_worker_idx (worker_id),
  INDEX cash_flow_company_idx (company_id),
  CONSTRAINT fk_cash_flow_worker FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cash_flow_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cash_flow_actor FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
