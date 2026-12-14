import type { Pool, RowDataPacket } from 'mysql2/promise';

const indexes: Record<string, Record<string, string>> = {
  workers: {
    workers_updated_idx: 'updated_at',
    workers_status_updated_idx: 'status, updated_at',
    workers_status_created_idx: 'status, created_at',
    workers_company_idx: 'contracted_company_id',
    workers_registrar_idx: 'registered_by_id',
    workers_face_path_idx: 'face_photo_path(191)',
    workers_full_path_idx: 'full_body_photo_path(191)',
  },
  worker_operations: {
    worker_visibility_idx: 'archived, published',
    worker_current_placement_idx: 'current_placement_id',
    worker_approved_face_idx: 'approved_face_key, archived, published, current_placement_id',
    worker_approved_full_idx: 'approved_full_key, archived, published, current_placement_id',
  },
  worker_placements: {
    placement_face_idx: 'company_id, profile_face_key',
    placement_full_idx: 'company_id, profile_full_key',
    placement_company_worker_idx: 'company_id, worker_id, placed_at',
  },
  worker_documents: { worker_docs_path_idx: 'file_path(191)' },
  worker_document_versions: { worker_doc_versions_idx: 'worker_id, removed_at' },
  audit_logs: {
    audit_entity_date_idx: 'entity_id, created_at',
    audit_actor_date_idx: 'actor_id, created_at',
    audit_worker_date_idx: 'worker_id, created_at',
  },
  cv_download_logs: { cv_logs_agent_date_idx: 'agent_id, downloaded_at' },
  cash_flow_entries: {
    cash_flow_active_date_idx: 'deleted_at, currency, transaction_date',
    cash_flow_company_active_idx: 'company_id, deleted_at, currency',
  },
};

export async function ensurePerformanceSchema(pool: Pool) {
  const tables = Object.keys(indexes);
  const [[columns], [statistics]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      'SELECT TABLE_NAME AS tableName,COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)',
      [tables],
    ),
    pool.query<RowDataPacket[]>(
      'SELECT TABLE_NAME AS tableName,INDEX_NAME AS indexName,COLUMN_NAME AS columnName,NON_UNIQUE AS nonUnique FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)',
      [tables],
    ),
  ]);
  const add = async (table: string, name: string, definition: string) => {
    await pool.query(`ALTER TABLE ${table} ADD ${definition}`).catch(error => {
      if (!['ER_DUP_KEYNAME', 'ER_DUP_FIELDNAME'].includes(error.code) || !String(error.message).includes(name)) throw error;
    });
  };
  if (!columns.some(c => c.tableName === 'audit_logs' && c.columnName === 'worker_id')) {
    await add('audit_logs', 'worker_id', 'COLUMN worker_id VARCHAR(64) NULL');
  }
  if (!columns.some(c => c.tableName === 'cash_flow_entries' && c.columnName === 'uses_recorded_date')) {
    await add('cash_flow_entries', 'uses_recorded_date', 'COLUMN uses_recorded_date BOOLEAN NOT NULL DEFAULT FALSE');
  }
  for (const [table, source, prefix] of [
    ['worker_operations', 'approved_profile', 'approved'],
    ['worker_placements', 'profile', 'profile'],
  ]) {
    for (const side of ['face', 'full']) {
      const name = `${prefix}_${side}_key`;
      const field = side === 'face' ? 'facePhotoPath' : 'fullBodyPhotoPath';
      if (!columns.some(c => c.tableName === table && c.columnName === name)) {
        await add(table, name, `COLUMN ${name} VARCHAR(64) GENERATED ALWAYS AS
          (SHA2(JSON_UNQUOTE(JSON_EXTRACT(${source}, '$.${field}')), 256)) STORED`);
      }
    }
  }
  await pool.query(`
    UPDATE audit_logs
    SET worker_id=JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.workerId'))
    WHERE worker_id IS NULL AND JSON_TYPE(JSON_EXTRACT(metadata,'$.workerId'))='STRING'
      AND CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.workerId'))) <= 64
  `);
  await pool.query(`
    UPDATE cash_flow_entries SET uses_recorded_date=TRUE,
      transaction_date=DATE(TIMESTAMPADD(SECOND, UNIX_TIMESTAMP(created_at) + 21600, '1970-01-01 00:00:00'))
    WHERE transaction_date IS NULL
  `);
  for (const [table, columns] of Object.entries(indexes)) {
    for (const [name, fields] of Object.entries(columns)) {
      if (!statistics.some(i => i.tableName === table && i.indexName === name)) {
        await add(table, name, `INDEX ${name} (${fields})`);
      }
    }
  }
  const workerIndexes = statistics.filter(index => index.tableName === 'workers');
  const passportIndexes = workerIndexes.filter(index => index.columnName === 'passport_number' && Number(index.nonUnique) === 0);
  const hasUniquePassport = passportIndexes.some(index => workerIndexes.filter(i => i.indexName === index.indexName).length === 1);
  if (hasUniquePassport && workerIndexes.some(index => index.indexName === 'workers_passport_idx' && Number(index.nonUnique) === 1)) {
    await pool.query('ALTER TABLE workers DROP INDEX workers_passport_idx').catch(error => {
      if (error.code !== 'ER_CANT_DROP_FIELD_OR_KEY') throw error;
    });
  }
}
