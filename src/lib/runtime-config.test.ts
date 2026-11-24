import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  getCookieSecurityOptions,
  isMysqlConfigured,
  resolveMysqlConfig,
  resolveUploadRoot,
} from './runtime-config';

test('isMysqlConfigured requires explicit host, port, user, and database (or URI) with zero hardcoded defaults', () => {
  assert.equal(isMysqlConfigured({}), false);
  assert.equal(isMysqlConfigured({ MYSQL_DATABASE: 'db_only' }), false);
  assert.equal(isMysqlConfigured({ MYSQL_USER: 'root', MYSQL_DATABASE: 'maktab' }), false);
  assert.equal(
    isMysqlConfigured({
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: '3306',
      MYSQL_USER: 'root',
      MYSQL_DATABASE: 'maktab',
    }),
    true
  );
  assert.equal(
    isMysqlConfigured({
      TIDB_HOST: 'gateway01.ap-southeast-1.prod.aws.tidbcloud.com',
      TIDB_PORT: '4000',
      TIDB_USER: 'u.root',
      TIDB_DATABASE: 'test',
    }),
    true
  );
  assert.equal(isMysqlConfigured({ DATABASE_URL: 'mysql://u:p@host:3306/db' }), true);
});

test('resolveMysqlConfig parses DATABASE_URL or MYSQL_URL cleanly and enables TLSv1.2 when toggled or using TiDB', () => {
  const cfg = resolveMysqlConfig({
    DATABASE_URL: 'mysql://user:p%40ss@mysql.hostinger.com:3306/u123_maktab',
    MYSQL_SSL: 'true',
  });
  assert.equal(cfg.host, 'mysql.hostinger.com');
  assert.equal(cfg.port, 3306);
  assert.equal(cfg.user, 'user');
  assert.equal(cfg.password, 'p@ss');
  assert.equal(cfg.database, 'u123_maktab');
  assert.deepEqual(cfg.ssl, { minVersion: 'TLSv1.2', rejectUnauthorized: true });

  const tidbUri = resolveMysqlConfig({
    DATABASE_URL:
      'mysql://2xAb.root:secret@gateway01.ap-southeast-1.prod.aws.tidbcloud.com:4000/test?ssl={"rejectUnauthorized":true}',
  });
  assert.equal(tidbUri.host, 'gateway01.ap-southeast-1.prod.aws.tidbcloud.com');
  assert.equal(tidbUri.port, 4000);
  assert.equal(tidbUri.database, 'test');
  assert.deepEqual(tidbUri.ssl, { minVersion: 'TLSv1.2', rejectUnauthorized: true });

  const disabledUri = resolveMysqlConfig({
    DATABASE_URL: 'mysql://user:pass@mysql.hostinger.com:3306/u123_maktab',
    DB_SSL: 'false',
  });
  assert.equal(disabledUri.ssl, undefined);
});

test('resolveMysqlConfig reads env-only host/port parameters and respects MYSQL_SSL/DB_SSL/TIDB_ENABLE_SSL', () => {
  const emptyCfg = resolveMysqlConfig({});
  assert.equal(emptyCfg.host, undefined);
  assert.equal(emptyCfg.port, undefined);
  assert.equal(emptyCfg.ssl, undefined);

  const hostingerCfg = resolveMysqlConfig({
    MYSQL_HOST: 'mysql.hostinger.internal',
    MYSQL_PORT: '3306',
    MYSQL_USER: 'maktab_user',
    MYSQL_PASSWORD: 'secret',
    MYSQL_DATABASE: 'maktab_db',
    MYSQL_SSL: 'false',
  });
  assert.equal(hostingerCfg.uri, undefined);
  assert.equal(hostingerCfg.host, 'mysql.hostinger.internal');
  assert.equal(hostingerCfg.port, 3306);
  assert.equal(hostingerCfg.user, 'maktab_user');
  assert.equal(hostingerCfg.database, 'maktab_db');
  assert.equal(hostingerCfg.ssl, undefined);

  const tidbCfg = resolveMysqlConfig({
    TIDB_HOST: 'gateway01.us-east-1.prod.aws.tidbcloud.com',
    TIDB_PORT: '4000',
    TIDB_USER: 'root',
    TIDB_PASSWORD: 'secret',
    TIDB_DATABASE: 'maktab_db',
    TIDB_ENABLE_SSL: 'true',
  });
  assert.equal(tidbCfg.host, 'gateway01.us-east-1.prod.aws.tidbcloud.com');
  assert.equal(tidbCfg.port, 4000);
  assert.deepEqual(tidbCfg.ssl, { minVersion: 'TLSv1.2', rejectUnauthorized: true });
});

test('resolveUploadRoot uses /tmp/private_uploads on Vercel and respects UPLOAD_DIR locally', () => {
  assert.equal(
    resolveUploadRoot({}, '/srv/maktab'),
    path.resolve('/srv/maktab', 'private_uploads')
  );
  assert.equal(
    resolveUploadRoot({ UPLOAD_DIR: '/var/data/maktab-uploads' }, '/srv/maktab'),
    '/var/data/maktab-uploads'
  );
  assert.equal(resolveUploadRoot({ VERCEL: '1' }, '/var/task'), '/tmp/private_uploads');
  assert.equal(
    resolveUploadRoot({ VERCEL: '1', UPLOAD_DIR: './private_uploads' }, '/var/task'),
    '/tmp/private_uploads'
  );
});

test('getCookieSecurityOptions adapts to HTTPS iframe/proxy vs local HTTP', () => {
  assert.deepEqual(getCookieSecurityOptions(true), {
    httpOnly: true,
    sameSite: 'none',
    secure: true,
    path: '/',
    partitioned: true,
  });
  assert.deepEqual(getCookieSecurityOptions(false), {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    path: '/',
  });
});
