-- Review on the confirmed Namecheap database copy before rollout.
-- Application bootstrap checks WORKER_DEPLOYMENT_TARGET and the exact database name.
-- Existing records and tables remain; absent draft facts become nullable.
ALTER TABLE workers MODIFY date_of_birth DATETIME NULL, MODIFY passport_number VARCHAR(64) NULL,
 MODIFY gender VARCHAR(32) NULL, MODIFY religion VARCHAR(64) NULL,
 MODIFY marital_status VARCHAR(64) NULL, MODIFY occupation_code VARCHAR(64) NULL;

CREATE TABLE IF NOT EXISTS worker_operations (worker_id VARCHAR(64) PRIMARY KEY, version INT NOT NULL DEFAULT 0, published BOOLEAN NOT NULL DEFAULT FALSE, archived BOOLEAN NOT NULL DEFAULT FALSE, approved_profile JSON NULL, current_placement_id VARCHAR(64) NULL, updated_at DATETIME(3) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS worker_placements (id VARCHAR(64) PRIMARY KEY,worker_id VARCHAR(64) NOT NULL,company_id VARCHAR(64) NOT NULL,profile JSON NOT NULL,state JSON NOT NULL,placed_at DATETIME(3) NULL,placed_by VARCHAR(64) NULL,ended_at DATETIME(3) NULL,end_reason TEXT NULL,legacy BOOLEAN NOT NULL DEFAULT FALSE, INDEX placement_worker(worker_id),INDEX placement_company(company_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS worker_approvals (id VARCHAR(64) PRIMARY KEY,worker_id VARCHAR(64) NOT NULL,placement_id VARCHAR(64) NULL,kind VARCHAR(16) NOT NULL,status VARCHAR(24) NOT NULL DEFAULT 'pending',expected_version INT NOT NULL,payload JSON NOT NULL,requested_by VARCHAR(64) NOT NULL,requested_at DATETIME(3) NOT NULL,decided_by VARCHAR(64) NULL,decided_at DATETIME(3) NULL,decision_notes TEXT NULL, INDEX approval_worker(worker_id,status)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS worker_operation_events (id VARCHAR(64) PRIMARY KEY,worker_id VARCHAR(64) NOT NULL,placement_id VARCHAR(64) NULL,actor_id VARCHAR(64) NULL,action VARCHAR(64) NOT NULL,details JSON NOT NULL,occurred_at DATETIME(3) NOT NULL, INDEX operation_history(worker_id,occurred_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS worker_document_versions (id VARCHAR(64) PRIMARY KEY,worker_id VARCHAR(64) NOT NULL,document JSON NOT NULL,removed_by VARCHAR(64) NOT NULL,removed_at DATETIME(3) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bootstrap adds this only when absent; existing financial entries remain unlinked.
-- ALTER TABLE cash_flow_entries ADD COLUMN placement_id VARCHAR(64) NULL, ADD INDEX cash_flow_placement_idx(placement_id);
