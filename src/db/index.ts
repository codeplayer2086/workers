import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import * as schema from './schema.ts';
import { resolveMysqlConfig } from '../lib/runtime-config.ts';

declare global {
  var _mysqlPool: mysql.Pool | undefined;
}

export const createPool = (): mysql.Pool => {
  if (!global._mysqlPool) {
    const cfg = resolveMysqlConfig(process.env);
    const parsedLimit = Number.parseInt(process.env.MYSQL_POOL_LIMIT || '', 10);
    const connectionLimit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? parsedLimit
        : process.env.VERCEL
          ? 3
          : 8;
    if (cfg.uri) {
      global._mysqlPool = mysql.createPool({
        uri: cfg.uri,
        waitForConnections: true,
        connectionLimit,
        connectTimeout: 20000,
        enableKeepAlive: true,
        keepAliveInitialDelay: 10000,
        charset: 'utf8mb4',
        timezone: 'Z',
        ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
      });
    } else {
      global._mysqlPool = mysql.createPool({
        host: cfg.host,
        port: cfg.port,
        user: cfg.user,
        password: cfg.password,
        database: cfg.database,
        waitForConnections: true,
        connectionLimit,
        connectTimeout: 20000,
        enableKeepAlive: true,
        keepAliveInitialDelay: 10000,
        charset: 'utf8mb4',
        timezone: 'Z',
        ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
      });
    }
  }
  return global._mysqlPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema, mode: 'default' });
