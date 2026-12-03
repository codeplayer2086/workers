import type { RowDataPacket } from 'mysql2/promise';
import { pool } from './index.ts';
export async function ensureLifecycleTables() {
  const [columns] = await pool.query<RowDataPacket[]>("SHOW FULL COLUMNS FROM workers WHERE Field='id'");
  const collation = String(columns[0]?.Collation || 'utf8mb4_unicode_ci');
  if (!/^utf8mb4_[a-zA-Z0-9_]+$/.test(collation)) throw new Error('Unsupported workers identifier collation');
  for (const ddl of [
    `CREATE TABLE IF NOT EXISTS contract_settings (id INT PRIMARY KEY, duration_days INT NOT NULL, updated_by VARCHAR(64) NULL, updated_at DATETIME(3) NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS worker_lifecycle (
      worker_id VARCHAR(64) PRIMARY KEY, status VARCHAR(32) NOT NULL DEFAULT 'pending_contact',
      contacted_at DATETIME(3) NULL, countdown_deadline DATETIME(3) NULL, stopped_at DATETIME(3) NULL,
      completed_at DATETIME(3) NULL, final_decision_at DATETIME(3) NULL, version INT NOT NULL DEFAULT 0,
      INDEX lifecycle_status_deadline (status, countdown_deadline),
      FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE)`,
    `CREATE TABLE IF NOT EXISTS contract_problems (
      id VARCHAR(64) PRIMARY KEY, worker_id VARCHAR(64) NOT NULL, description TEXT NOT NULL,
      supporting_notes TEXT NULL, reported_by VARCHAR(64) NOT NULL, reported_at DATETIME(3) NOT NULL,
      decision VARCHAR(16) NULL, resolved_by VARCHAR(64) NULL, resolved_at DATETIME(3) NULL, resolution_notes TEXT NULL,
      INDEX problem_worker (worker_id, reported_at), FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE)`,
    `CREATE TABLE IF NOT EXISTS lifecycle_events (
      id VARCHAR(64) PRIMARY KEY, worker_id VARCHAR(64) NOT NULL, request_id VARCHAR(64) NOT NULL UNIQUE,
      previous_status VARCHAR(32) NULL, new_status VARCHAR(32) NOT NULL, action VARCHAR(40) NOT NULL,
      actor_id VARCHAR(64) NULL, occurred_at DATETIME(3) NOT NULL, version INT NOT NULL DEFAULT 0, notes TEXT NULL, problem_id VARCHAR(64) NULL,
      INDEX lifecycle_history (worker_id, occurred_at), FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE)`,
  ]) await pool.query(`${ddl} ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=${collation}`);
  const [eventColumns] = await pool.query("SHOW COLUMNS FROM lifecycle_events LIKE 'version'");
  if (Array.isArray(eventColumns) && !eventColumns.length) await pool.query('ALTER TABLE lifecycle_events ADD COLUMN version INT NOT NULL DEFAULT 0');
  await pool.query('INSERT IGNORE INTO contract_settings (id,duration_days,updated_at) VALUES (1,90,UTC_TIMESTAMP(3))');
}
