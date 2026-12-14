import type { Pool, RowDataPacket } from 'mysql2/promise';

export async function ensureCashFlowTable(pool: Pool): Promise<void> {
  // Older installations can have different identifier collations on these tables.
  const collations: string[] = [];
  for (const table of ['workers', 'companies', 'users']) {
    const [columns] = await pool.query<RowDataPacket[]>(`SHOW FULL COLUMNS FROM ${table} WHERE Field='id'`);
    const collation = String(columns[0]?.Collation || 'utf8mb4_unicode_ci');
    if (!/^utf8mb4_[a-zA-Z0-9_]+$/.test(collation)) throw new Error('Unsupported cash flow identifier collation');
    collations.push(collation);
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS cash_flow_entries (
    id VARCHAR(64) NOT NULL PRIMARY KEY,
    placement_id VARCHAR(64) NULL,
    type ENUM('PAYMENT', 'DEPOSIT') NOT NULL,
    worker_id VARCHAR(64) COLLATE ${collations[0]} NULL,
    company_id VARCHAR(64) COLLATE ${collations[1]} NULL,
    amount DECIMAL(14,2) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    transaction_date DATE NULL,
    uses_recorded_date BOOLEAN NOT NULL DEFAULT FALSE,
    transaction_reference VARCHAR(120) NULL,
    payment_method ENUM('CASH', 'BANK', 'OTHER') NULL,
    comment TEXT NULL,
    created_by_id VARCHAR(64) COLLATE ${collations[2]} NOT NULL,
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  const [columns] = await pool.query<RowDataPacket[]>('SHOW COLUMNS FROM cash_flow_entries');
  const fields = new Map(columns.map(column => [column.Field, column]));
  const updates: string[] = [];
  if (!fields.has('placement_id')) updates.push('ADD COLUMN placement_id VARCHAR(64) NULL, ADD INDEX cash_flow_placement_idx (placement_id)');
  if (fields.get('worker_id')?.Null === 'NO') updates.push(`MODIFY COLUMN worker_id VARCHAR(64) COLLATE ${collations[0]} NULL`);
  if (!fields.has('transaction_date')) updates.push('ADD COLUMN transaction_date DATE NULL');
  if (!fields.has('transaction_reference')) updates.push('ADD COLUMN transaction_reference VARCHAR(120) NULL');
  if (!fields.has('payment_method')) updates.push("ADD COLUMN payment_method ENUM('CASH', 'BANK', 'OTHER') NULL");
  if (!fields.has('version')) updates.push('ADD COLUMN version INT NOT NULL DEFAULT 0');
  if (!fields.has('deleted_at')) updates.push('ADD COLUMN deleted_at DATETIME(3) NULL');
  if (updates.length) await pool.query('ALTER TABLE cash_flow_entries ' + updates.join(', '));
}
