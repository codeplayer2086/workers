import { resolveMysqlConfig } from './runtime-config.ts';
export function assertWorkerDatabaseTarget(env: NodeJS.ProcessEnv) {
  const cfg=resolveMysqlConfig(env);const uri=cfg.uri?new URL(cfg.uri):null;
  const host=uri?uri.hostname:cfg.host;const database=uri?decodeURIComponent(uri.pathname.slice(1)):cfg.database;
  const confirmed=!!env.WORKER_DATABASE_NAME&&database===env.WORKER_DATABASE_NAME;
  const namecheap=confirmed&&env.WORKER_DEPLOYMENT_TARGET==='namecheap'&&(database||'').startsWith('emedkrvo_')&&['localhost','127.0.0.1','199.188.206.66'].includes(host||'');
  const localCopy=confirmed&&env.WORKER_DEPLOYMENT_TARGET==='local-test'&&database==='workers_portal_local_test'&&['localhost','127.0.0.1'].includes(host||'')&&(uri?Number(uri.port||3306):cfg.port)===13307;
  if(!namecheap&&!localCopy) {
    throw new Error('Database initialization refused: confirm the Namecheap database, or use the explicit local-test copy workers_portal_local_test on loopback port 13307, with a matching WORKER_DATABASE_NAME.');
  }
}
