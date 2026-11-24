import path from 'node:path';

export interface ResolvedMysqlConfig {
  uri?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl?: { minVersion?: 'TLSv1.2' | 'TLSv1.3'; rejectUnauthorized: boolean };
}

export function isMysqlConfigured(env: Record<string, string | undefined>): boolean {
  const uri = (env.DATABASE_URL || env.MYSQL_URL || '').trim();
  if (uri.length > 0) return true;
  const host = (env.MYSQL_HOST || env.DB_HOST || env.TIDB_HOST || '').trim();
  const portRaw = (env.MYSQL_PORT || env.DB_PORT || env.TIDB_PORT || '').trim();
  const port = Number(portRaw);
  const dbName = (env.MYSQL_DATABASE || env.DB_NAME || env.TIDB_DATABASE || '').trim();
  const user = (env.MYSQL_USER || env.DB_USER || env.TIDB_USER || '').trim();
  return (
    host.length > 0 &&
    portRaw.length > 0 &&
    Number.isInteger(port) &&
    port > 0 &&
    dbName.length > 0 &&
    user.length > 0
  );
}

export function resolveMysqlConfig(
  env: Record<string, string | undefined>
): ResolvedMysqlConfig {
  const sslMode = (env.MYSQL_SSL || env.DB_SSL || env.TIDB_ENABLE_SSL || '').trim().toLowerCase();
  const explicitDisable =
    sslMode === 'false' || sslMode === '0' || sslMode === 'disable' || sslMode === 'off';
  const explicitEnable =
    sslMode === 'true' ||
    sslMode === '1' ||
    sslMode === 'require' ||
    sslMode === 'verify' ||
    sslMode === 'strict';
  const rejectUnauthorized =
    (env.MYSQL_SSL_REJECT_UNAUTHORIZED || env.DB_SSL_REJECT_UNAUTHORIZED || '')
      .trim()
      .toLowerCase() !== 'false';

  const rawUri = (env.DATABASE_URL || env.MYSQL_URL || '').trim();
  const uri =
    (rawUri.startsWith('"') && rawUri.endsWith('"')) ||
    (rawUri.startsWith("'") && rawUri.endsWith("'"))
      ? rawUri.slice(1, -1).trim()
      : rawUri;

  if (uri.length > 0) {
    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(uri);
    } catch {
      parsedUrl = null;
    }

    const sslParam = parsedUrl?.searchParams.get('ssl') || '';
    const sslModeParam = (
      parsedUrl?.searchParams.get('ssl-mode') ||
      parsedUrl?.searchParams.get('sslmode') ||
      parsedUrl?.searchParams.get('sslaccept') ||
      ''
    )
      .trim()
      .toLowerCase();

    let uriRejectUnauthorized = rejectUnauthorized;
    if (sslParam.startsWith('{')) {
      try {
        const parsedSslJson = JSON.parse(sslParam) as { rejectUnauthorized?: unknown };
        if (parsedSslJson.rejectUnauthorized === false) {
          uriRejectUnauthorized = false;
        }
      } catch {
        // ignore malformed JSON in ssl query param
      }
    }

    const parsedPort = parsedUrl?.port ? Number(parsedUrl.port) : undefined;
    const validPort =
      parsedPort !== undefined && Number.isInteger(parsedPort) && parsedPort > 0
        ? parsedPort
        : undefined;
    const hostname = parsedUrl?.hostname || '';
    const uriNeedsTls =
      hostname.toLowerCase().endsWith('.tidbcloud.com') ||
      validPort === 4000 ||
      sslParam === 'true' ||
      sslParam.startsWith('{') ||
      sslModeParam === 'required' ||
      sslModeParam === 'verify_ca' ||
      sslModeParam === 'verify_identity' ||
      sslModeParam === 'strict';

    const ssl =
      !explicitDisable && (explicitEnable || uriNeedsTls)
        ? { minVersion: 'TLSv1.2' as const, rejectUnauthorized: uriRejectUnauthorized }
        : undefined;

    if (parsedUrl && hostname && validPort && parsedUrl.pathname.replace(/^\/+/, '')) {
      return {
        host: hostname,
        port: validPort,
        user: decodeURIComponent(parsedUrl.username || ''),
        password: decodeURIComponent(parsedUrl.password || ''),
        database: decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, '')),
        ...(ssl ? { ssl } : {}),
      };
    }

    return {
      uri,
      ...(ssl ? { ssl } : {}),
    };
  }

  const host = (env.MYSQL_HOST || env.DB_HOST || env.TIDB_HOST || '').trim() || undefined;
  const portRaw = (env.MYSQL_PORT || env.DB_PORT || env.TIDB_PORT || '').trim();
  const parsedPort = portRaw ? Number(portRaw) : undefined;
  const port =
    parsedPort !== undefined && Number.isInteger(parsedPort) && parsedPort > 0
      ? parsedPort
      : undefined;
  const autoTls =
    port === 4000 || Boolean(host && host.toLowerCase().endsWith('.tidbcloud.com'));
  const ssl =
    !explicitDisable && (explicitEnable || autoTls)
      ? { minVersion: 'TLSv1.2' as const, rejectUnauthorized }
      : undefined;

  return {
    host,
    port,
    user: (env.MYSQL_USER || env.DB_USER || env.TIDB_USER || '').trim() || undefined,
    password: env.MYSQL_PASSWORD ?? env.DB_PASSWORD ?? env.TIDB_PASSWORD,
    database: (env.MYSQL_DATABASE || env.DB_NAME || env.TIDB_DATABASE || '').trim() || undefined,
    ...(ssl ? { ssl } : {}),
  };
}

export function resolveUploadRoot(
  env: Record<string, string | undefined>,
  cwd: string = process.cwd()
): string {
  const custom = env.UPLOAD_DIR?.trim();
  if (env.VERCEL) {
    if (custom && custom.startsWith('/tmp')) {
      return path.resolve(custom);
    }
    return '/tmp/private_uploads';
  }
  if (custom) {
    return path.resolve(cwd, custom);
  }
  return path.resolve(cwd, 'private_uploads');
}

export function getCookieSecurityOptions(isHttps: boolean): {
  httpOnly: true;
  sameSite: 'none' | 'lax';
  secure: boolean;
  path: '/';
  partitioned?: true;
} {
  return {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    path: '/',
    ...(isHttps ? { partitioned: true as const } : {}),
  };
}
