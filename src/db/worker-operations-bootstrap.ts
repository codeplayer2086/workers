import type { Pool } from 'mysql2/promise';
// Additive tables deliberately keep legacy identifiers and their original collations intact.
export async function ensureWorkerOperations(pool: Pool) {
  // Incomplete drafts store absent facts as NULL, never synthetic passport numbers or birth dates.
  for (const [column, type] of Object.entries({date_of_birth:'DATETIME',passport_number:'VARCHAR(64)',gender:'VARCHAR(32)',religion:'VARCHAR(64)',marital_status:'VARCHAR(64)',occupation_code:'VARCHAR(64)'})) {
    const [rows] = await pool.query<any[]>(`SHOW COLUMNS FROM workers LIKE ?`,[column]);
    if(rows[0]?.Null==='NO') await pool.query(`ALTER TABLE workers MODIFY COLUMN ${column} ${type} NULL`);
  }
  const [ids] = await pool.query<any[]>("SHOW FULL COLUMNS FROM workers WHERE Field='id'");
  const collation = String(ids[0]?.Collation || 'utf8mb4_unicode_ci');
  if (!/^utf8mb4_[a-zA-Z0-9_]+$/.test(collation)) throw new Error('Unsupported worker identifier collation');
  for (const ddl of [
    `worker_operations (worker_id VARCHAR(64) PRIMARY KEY, version INT NOT NULL DEFAULT 0, published BOOLEAN NOT NULL DEFAULT FALSE, archived BOOLEAN NOT NULL DEFAULT FALSE, approved_profile JSON NULL, current_placement_id VARCHAR(64) NULL, updated_at DATETIME(3) NOT NULL)`,
    `worker_placements (id VARCHAR(64) PRIMARY KEY,worker_id VARCHAR(64) NOT NULL,company_id VARCHAR(64) NOT NULL,profile JSON NOT NULL,state JSON NOT NULL,placed_at DATETIME(3) NULL,placed_by VARCHAR(64) NULL,ended_at DATETIME(3) NULL,end_reason TEXT NULL,legacy BOOLEAN NOT NULL DEFAULT FALSE, INDEX placement_worker(worker_id),INDEX placement_company(company_id))`,
    `worker_approvals (id VARCHAR(64) PRIMARY KEY,worker_id VARCHAR(64) NOT NULL,placement_id VARCHAR(64) NULL,kind VARCHAR(16) NOT NULL,status VARCHAR(24) NOT NULL DEFAULT 'pending',expected_version INT NOT NULL,payload JSON NOT NULL,requested_by VARCHAR(64) NOT NULL,requested_at DATETIME(3) NOT NULL,decided_by VARCHAR(64) NULL,decided_at DATETIME(3) NULL,decision_notes TEXT NULL, INDEX approval_worker(worker_id,status))`,
    `worker_operation_events (id VARCHAR(64) PRIMARY KEY,worker_id VARCHAR(64) NOT NULL,placement_id VARCHAR(64) NULL,actor_id VARCHAR(64) NULL,action VARCHAR(64) NOT NULL,details JSON NOT NULL,occurred_at DATETIME(3) NOT NULL, INDEX operation_history(worker_id,occurred_at))`,
    `worker_document_versions (id VARCHAR(64) PRIMARY KEY,worker_id VARCHAR(64) NOT NULL,document JSON NOT NULL,removed_by VARCHAR(64) NOT NULL,removed_at DATETIME(3) NOT NULL)`,
  ]) await pool.query(`CREATE TABLE IF NOT EXISTS ${ddl} ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=${collation}`);
}
