import { assertWorkerDatabaseTarget } from '../lib/worker-database-target.ts';
import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';
import { isMysqlConfigured, resolveMysqlConfig } from '../lib/runtime-config.ts';

dotenv.config();

if (!isMysqlConfigured(process.env)) {
  throw new Error(
    'Set DATABASE_URL/MYSQL_URL or MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, and MYSQL_DATABASE (or DB_*/TIDB_* equivalents).'
  );
}

assertWorkerDatabaseTarget(process.env);
const cfg = resolveMysqlConfig(process.env);

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'mysql',
  dbCredentials: cfg.uri
    ? { url: cfg.uri }
    : {
        host: cfg.host!,
        port: cfg.port!,
        user: cfg.user!,
        password: cfg.password || '',
        database: cfg.database!,
        ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
      },
  verbose: true,
});
