import 'dotenv/config';
import { hasEmployeePermission, resolveEmployeePermissions } from './src/lib/employee-permissions.ts';
import { checkWorkerContractClock, startWorkerContractClock } from './src/lib/worker-status-service.ts';
import { companyCanReadFile, installWorkerOperations } from './src/lib/worker-operations-routes.ts';
import { currentVideoRevision, decode, event as recordWorkerEvent, initializeWorker, snapshotVideo, transaction as workerTransaction, workerProfile } from './src/lib/worker-operations-service.ts';
import { workerCoreMissing } from './src/lib/worker-operations-policy.ts';
import { directoryLifecycleResults, emptyLifecycle } from './src/lib/worker-directory-lifecycle.ts';
import { LifecycleError, LIFECYCLE_STATUSES } from './src/lib/contract-lifecycle.ts';
import { installLifecycleRoutes } from './src/lib/lifecycle-routes.ts';
import { installCashFlowRoutes } from './src/lib/cash-flow-routes.ts';
import { installLocalAgentRoutes } from './src/lib/local-agent-routes.ts';
import { installCompanyHeader } from './src/lib/company-header.ts';
import { installWorkerVideo } from './src/lib/worker-video.ts';
import { isStaffRole, resolveWhatsappCustomerAgentIds } from './src/lib/whatsapp-scope.ts';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import multer from 'multer';
import type { RowDataPacket } from 'mysql2/promise';
import sharp from 'sharp';
import { and, count, desc, eq, gte, inArray, like, lte, ne, or, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import { db, pool } from './src/db/index.ts';
import {
  agentCustomers,
  auditLogs,
  companies,
  companyCvTemplates,
  cvDownloadLogs,
  cvShareLogs,
  users,
  workerDocuments,
  workerLifecycle,
  workerOperations,
  workers,
} from './src/db/schema.ts';
import { ensureDatabaseSeeded } from './src/db/seed.ts';
import {
  clearSessionCookie,
  hashPassword,
  hashPasswordAsync,
  invalidateUserAuthCache,
  isHttpsRequest,
  requireAuth,
  requireRole,
  requireStaffPermission,
  requirePermissionForEmployee,
  requireWorkerAccess,
  employeeWorkerOwner,
  requireSuperAdmin,
  setSessionCookie,
  signSessionToken,
  verifyPasswordAsync,
  type AuthenticatedUser,
  type AuthRequest,
} from './src/lib/server-auth.ts';
import {
  adminPasswordResetSchema,
  adminUpdateUserSchema,
  companyCreateSchema,
  companyDetailsSchema,
  companyAccountSchema,
  contractWorkerSchema,
  createAdminSchema,
  createAgentCustomerSchema,
  createEmployeeSchema,
  employeePermissionArraySchema,
  cvLogSchema,
  cvTemplateUpdateSchema,
  getPasswordPolicyError,
  selfProfileUpdateSchema,
  sendCvWhatsAppSchema,
  workerInputSchema,
  workerStatusChangeSchema,
  workerStatusSchema,
} from './src/lib/validation.ts';
import {
  resolvePrivateFilePath,
  saveOptimizedPhoto,
  savePrivateDocumentFile,
  type PrivateFileBucket,
} from './src/lib/image-storage.ts';
import {
  localWorkerArabic,
  translateCompanyNameToArabic,
  translateWorkerFieldsToArabic,
} from './src/lib/arabic-translator.ts';
import { calculateAge } from './src/lib/cv-dictionary.ts';
import { isMysqlConfigured } from './src/lib/runtime-config.ts';
import { createAsyncCache } from './src/lib/async-cache.ts';
import { buildWorkerAlerts } from './src/lib/admin-analytics.ts';
import {
  buildEmployeeNotifications,
  computeFleetCompletionSummary,
  evaluateWorkerCompletion,
} from './src/lib/employee-analytics.ts';
import {
  buildWhatsAppCvCaption,
  normalizeWhatsAppPhone,
  canReceiveWhatsAppCv,
  type WhatsAppVerificationStatus,
} from './src/lib/whatsapp-utils.ts';
import {
  GatewayNotConfiguredError,
  getCentralGatewayStatus,
  prepareCentralWhatsAppCv,
  verifyNumberOnCentralWhatsApp,
} from './src/lib/whatsapp-gateway.ts';
import {
  isAllowedCsrfOrigin,
  validateSessionSecret,
  validateSuperAdminConfig,
} from './src/lib/security-utils.ts';

const PORT = Number(process.env.PORT || 3000);
const activeWorkerFilter = sql`NOT EXISTS (
  SELECT 1 FROM ${workerOperations}
  WHERE ${workerOperations.workerId} = ${workers.id} AND ${workerOperations.archived} = TRUE
)`;
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(24).toString('hex'));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
});
const workerRegistrationUpload = upload.fields([
  { name: 'passportImage', maxCount: 1 },
  { name: 'facePhoto', maxCount: 1 },
  { name: 'fullBodyPhoto', maxCount: 1 },
]);

type WorkerSaveFile = { bucket: PrivateFileBucket; filePath: string };

async function saveWorkerProfilePhotos(files: Record<string, Express.Multer.File[]> | undefined, id: string, saved: WorkerSaveFile[]) {
  const save = async (name: string, bucket: 'face' | 'full') => {
    const file = files?.[name]?.[0];
    if (!file) return undefined;
    const filePath = await saveOptimizedPhoto(file.buffer, bucket, id);
    saved.push({ bucket, filePath });
    return filePath;
  };
  const [face, full] = await Promise.allSettled([save('facePhoto', 'face'), save('fullBodyPhoto', 'full')]);
  if (face.status === 'rejected') throw face.reason;
  if (full.status === 'rejected') throw full.reason;
  return { facePhotoPath: face.value, fullBodyPhotoPath: full.value };
}

async function removeWorkerSaveFiles(files: WorkerSaveFile[]) {
  await Promise.all(files.map(async ({ bucket, filePath }) => {
    const storedPath = resolvePrivateFilePath(bucket, path.basename(filePath));
    if (storedPath) await fs.promises.unlink(storedPath).catch(() => {});
  }));
}

function isSupportedDocument(file: Express.Multer.File): boolean {
  const bytes = file.buffer;
  const signature = bytes.subarray(0, 4).toString();
  return (signature === '%PDF' && /\.pdf$/i.test(file.originalname))
    || (bytes.subarray(0, 3).toString('hex') === 'ffd8ff' && /\.jpe?g$/i.test(file.originalname))
    || (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && /\.png$/i.test(file.originalname))
    || (signature === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' && /\.webp$/i.test(file.originalname));
}

async function writeAudit(
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata?: Record<string, unknown>
): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      id: `aud_${crypto.randomUUID().slice(0, 12)}`,
      actorId,
      action,
      entityType,
      entityId,
      workerId: typeof metadata?.workerId === 'string' && metadata.workerId.length <= 64 ? metadata.workerId : null,
      metadata: metadata ?? null,
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

function queueAudit(
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata?: Record<string, unknown>
): void {
  void writeAudit(actorId, action, entityType, entityId, metadata);
}

async function deleteUserSafely(targetUserId: string, adminActorId: string): Promise<void> {
  await Promise.all([
    db
      .update(workers)
      .set({ registeredById: adminActorId })
      .where(eq(workers.registeredById, targetUserId)),
    db
      .update(workers)
      .set({ updatedById: null })
      .where(eq(workers.updatedById, targetUserId)),
    db
      .update(auditLogs)
      .set({ actorId: null })
      .where(eq(auditLogs.actorId, targetUserId)),
    db.delete(cvDownloadLogs).where(eq(cvDownloadLogs.agentId, targetUserId)),
  ]);
  await db.delete(users).where(eq(users.id, targetUserId));
  invalidateUserAuthCache(targetUserId);
}

async function generateNextWorkerCode(): Promise<string> {
  const year = new Date().getUTCFullYear();
  const prefix = `WKR-${year}-`;
  const [result] = await db
    .select({ maximum: sql<number>`COALESCE(MAX(CAST(SUBSTRING(${workers.workerCode}, ${prefix.length + 1}) AS SIGNED)), 0)`.mapWith(Number) })
    .from(workers)
    .where(like(workers.workerCode, `${prefix}%`));
  return `${prefix}${String(Math.max(0, result.maximum) + 1).padStart(4, '0')}`;
}

async function getCompanyWithTemplate(companyId: string) {
  const rows = await db
    .select({
      company: companies,
      template: companyCvTemplates,
    })
    .from(companies)
    .leftJoin(companyCvTemplates, eq(companies.id, companyCvTemplates.companyId))
    .where(eq(companies.id, companyId))
    .limit(1);

  if (rows.length === 0) {
    return { company: null, template: null };
  }
  return {
    company: rows[0].company,
    template: rows[0].template ?? null,
  };
}

async function getUserContextPayload(userOrId: string | AuthenticatedUser) {
  let userRow: Omit<AuthenticatedUser, 'tokenVersion'> | undefined;

  if (typeof userOrId === 'string') {
    const [row] = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        role: users.role,
        companyId: users.companyId,
        isActive: users.isActive,
        isSuperAdmin: users.isSuperAdmin,
        permissions: users.permissions,
      })
      .from(users)
      .where(eq(users.id, userOrId))
      .limit(1);
    userRow = row;
  } else {
    userRow = userOrId;
  }

  if (!userRow) return null;

  const { company, template } = userRow.companyId
    ? await getCompanyWithTemplate(userRow.companyId)
    : { company: null, template: null };

  return {
    user: {
      id: userRow.id,
      fullName: userRow.fullName,
      email: userRow.email,
      role: userRow.role,
      companyId: userRow.companyId,
      isActive: userRow.isActive,
      isSuperAdmin: userRow.isSuperAdmin,
      permissions: userRow.role === 'EMPLOYEE' ? resolveEmployeePermissions(userRow.permissions) : null,
    },
    company,
    template,
  };
}

function createApp() {
  validateSessionSecret(process.env.SESSION_SECRET);
  validateSuperAdminConfig(process.env);

  const app = express();
  app.set('trust proxy', 1);
  app.use(
    helmet({
      frameguard: false,
      hsts: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy: {
        useDefaults: true,
        reportOnly: true,
        directives: {
          'frame-ancestors': [
            "'self'",
            'https://aistudio.google.com',
            'https://*.google.com',
            'https://*.googleusercontent.com',
            'https://*.run.app',
          ],
          'img-src': ["'self'", 'data:', 'blob:', 'https:'],
          'script-src': ["'self'", "'unsafe-inline'"],
          'connect-src': ["'self'", 'https:', 'wss:'],
          'upgrade-insecure-requests': null,
        },
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );
  app.use((req, res, next) => {
    if (isHttpsRequest(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  app.use(compression());

  const jsonParser2mb = express.json({ limit: '2mb' });
  const jsonParser16mb = express.json({ limit: '16mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/whatsapp/send-cv') {
      jsonParser16mb(req, res, next);
    } else {
      jsonParser2mb(req, res, next);
    }
  });
  app.use(cookieParser());
  const adminOverviewCache = createAsyncCache<object>(15_000);
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.once('finish', () => { if (res.statusCode < 400) adminOverviewCache.clear(); });
    }
    next();
  });


  // CSRF defense for cookie-authenticated and browser cross-origin state-changing API requests
  app.use('/api', (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      next();
      return;
    }
    const authHeader = req.headers.authorization;
    const hasBearer = Boolean(authHeader && authHeader.startsWith('Bearer '));
    const hasCookie =
      typeof req.cookies?.maktab_session === 'string' && req.cookies.maktab_session.length > 0;
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer : undefined;
    const host = req.get('x-forwarded-host') || req.get('host');
    const requestOrigin = host
      ? `${isHttpsRequest(req) ? 'https' : req.protocol}://${host}`
      : undefined;

    if ((!hasBearer && hasCookie) || Boolean(originHeader)) {
      if (req.headers['x-requested-with'] !== 'portal') {
        res.status(403).json({ error: 'CSRF validation failed: missing required header' });
        return;
      }
      if (
        !isAllowedCsrfOrigin({
          originHeader,
          refererHeader,
          requestOrigin,
          appUrl: process.env.APP_URL,
        })
      ) {
        res.status(403).json({ error: 'CSRF validation failed: untrusted origin' });
        return;
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      databaseConfigured: isMysqlConfigured(process.env),
      timestamp: new Date().toISOString(),
    });
  });

  // Ensure MySQL/TiDB schema & seed data exist lazily on API traffic when configured
  app.use('/api', async (req, res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    if (!isMysqlConfigured(process.env)) {
      if (req.path === '/auth/me' && req.method === 'GET') {
        res.json({ user: null, company: null, template: null });
        return;
      }
      res.status(500).json({
        error:
          'TiDB / MySQL database is not configured yet. Add TIDB_HOST, TIDB_PORT, TIDB_USER, TIDB_PASSWORD, and TIDB_DATABASE (or MYSQL_* / DATABASE_URL) in AI Studio Secrets or .env.',
      });
      return;
    }
    try {
      await ensureDatabaseSeeded();
      next();
    } catch (err) {
      console.error('Database initialization failed:', err);
      res.status(500).json({ error: 'Unable to initialize TiDB/MySQL database. Check the server logs for the specific connection or migration error.' });
    }
  });

  // ── AUTHENTICATION & RATE LIMITING ──────────────────────────────────────────
  const authGlobalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication requests. Please try again later.' },
  });
  app.use('/api/auth', authGlobalLimiter);

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const ip = ipKeyGenerator(req.ip || '127.0.0.1');
      return `${ip}:${email}`;
    },
    message: { error: 'Too many login attempts. Please wait 15 minutes and try again.' },
  });

  app.post('/api/auth/login', loginLimiter, async (req, res) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');
      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required' });
        return;
      }

      const [userRow] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (!userRow) {
        await verifyPasswordAsync(password, DUMMY_PASSWORD_HASH);
        queueAudit(null, 'LOGIN_FAILED', 'User', null, { email, reason: 'invalid_credentials' });
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const validPassword = await verifyPasswordAsync(password, userRow.passwordHash);
      if (!validPassword) {
        queueAudit(userRow.id, 'LOGIN_FAILED', 'User', userRow.id, {
          email,
          reason: 'invalid_credentials',
        });
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }
      if (!userRow.isActive || userRow.credentialsPending) {
        queueAudit(userRow.id, 'LOGIN_FAILED', 'User', userRow.id, {
          email,
          reason: 'account_deactivated',
        });
        res.status(401).json({ error: 'This account has been deactivated by the Administrator' });
        return;
      }

      const authUser: AuthenticatedUser = {
        id: userRow.id,
        fullName: userRow.fullName,
        email: userRow.email,
        role: userRow.role,
        companyId: userRow.companyId,
        isActive: userRow.isActive,
        isSuperAdmin: userRow.isSuperAdmin,
        tokenVersion: userRow.tokenVersion,
        permissions: userRow.role === 'EMPLOYEE' ? resolveEmployeePermissions(userRow.permissions) : null,
      };

      const token = signSessionToken(userRow.id, userRow.role, userRow.tokenVersion);
      setSessionCookie(req, res, token);
      queueAudit(userRow.id, 'LOGIN_SUCCESS', 'User', userRow.id, {
        email,
        method: 'password',
      });
      const context = await getUserContextPayload(authUser);
      res.json({ token, ...context });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Authentication failed' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout-all', requireAuth, async (req: AuthRequest, res) => {
    try {
      const userId = req.currentUser!.id;
      await db
        .update(users)
        .set({
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
      invalidateUserAuthCache(userId);
      clearSessionCookie(req, res);
      queueAudit(userId, 'LOGOUT_ALL_SESSIONS', 'User', userId);
      res.json({ ok: true });
    } catch (err) {
      console.error('Logout all sessions error:', err);
      res.status(500).json({ error: 'Failed to revoke all sessions' });
    }
  });

  app.get('/api/auth/me', async (req: AuthRequest, res) => {
    try {
      const authHeader = req.headers.authorization;
      const bearerToken =
        authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      const cookieToken =
        typeof req.cookies?.maktab_session === 'string' ? req.cookies.maktab_session : null;
      if (!bearerToken && !cookieToken) {
        res.json({ user: null, company: null, template: null });
        return;
      }
      await requireAuth(req, res, async () => {
        const context = await getUserContextPayload(req.currentUser!);
        res.json(context);
      });
    } catch (err) {
      console.error('Auth me error:', err);
      res.status(500).json({ error: 'Failed to load profile' });
    }
  });

  installLocalAgentRoutes(app);
  installWorkerOperations(app);
  installWorkerVideo(app);
  installCompanyHeader(app);
  installLifecycleRoutes(app);
  installCashFlowRoutes(app);

  // ── SELF-SERVICE PROFILE (ADMIN, EMPLOYEE, COMPANY) ───────────────────────────
  app.get('/api/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const context = await getUserContextPayload(req.currentUser!);
      if (!context) {
        res.status(404).json({ error: 'Account not found' });
        return;
      }
      res.json(context);
    } catch (err) {
      console.error('Get profile error:', err);
      res.status(500).json({ error: 'Failed to load profile details' });
    }
  });

  app.put('/api/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (req.currentUser!.isSuperAdmin) {
        res.status(403).json({ error: 'The super admin account is managed through environment settings.' });
        return;
      }
      const userId = req.currentUser!.id;
      const parsed = selfProfileUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update' });
        return;
      }

      const normalizedEmail = parsed.data.email.trim().toLowerCase();
      const [dup] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (dup && dup.id !== userId) {
        res.status(409).json({ error: 'Another account already uses this email address' });
        return;
      }

      const passwordChanged = Boolean(parsed.data.password);
      const passwordHash = parsed.data.password
        ? await hashPasswordAsync(parsed.data.password)
        : undefined;

      await db
        .update(users)
        .set({
          fullName: parsed.data.fullName,
          email: normalizedEmail,
          updatedAt: new Date(),
          ...(passwordHash
            ? {
                passwordHash,
                tokenVersion: sql`${users.tokenVersion} + 1`,
              }
            : {}),
        })
        .where(eq(users.id, userId));
      invalidateUserAuthCache(userId);

      queueAudit(userId, 'PROFILE_UPDATED', 'User', userId, {
        email: normalizedEmail,
        passwordChanged,
      });

      let newToken: string | undefined;
      if (passwordChanged) {
        const [fresh] = await db
          .select({
            id: users.id,
            role: users.role,
            tokenVersion: users.tokenVersion,
          })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        if (fresh) {
          newToken = signSessionToken(fresh.id, fresh.role, fresh.tokenVersion);
          setSessionCookie(req, res, newToken);
        }
      }

      const context = await getUserContextPayload(userId);
      res.json({ ...context, ...(newToken ? { token: newToken } : {}) });
    } catch (err) {
      console.error('Update profile error:', err);
      res.status(500).json({ error: 'Failed to update profile' });
    }
  });

  // ── PROTECTED PRIVATE FILE STREAMING ─────────────────────────────────────────
  app.get('/api/files/:bucket/:filename', requireAuth, async (req: AuthRequest, res) => {
    try {
      const bucket = String(req.params.bucket) as PrivateFileBucket;
      const filename = String(req.params.filename);

      if (!['face', 'full', 'docs', 'logos', 'headers'].includes(bucket)) {
        res.status(404).json({ error: 'File not found' });
        return;
      }

      if (bucket === 'docs' && req.currentUser!.role === 'COMPANY') {
        res.status(403).json({ error: 'Agents are not permitted to download raw compliance files' });
        return;
      }

      const fullPath = resolvePrivateFilePath(bucket, filename);
      if (!fullPath) {
        res.status(404).json({ error: 'File not found' });
        return;
      }

      if (req.currentUser!.role === 'COMPANY') {
        const companyId = req.currentUser!.companyId;
        if (!companyId || !await companyCanReadFile(companyId, bucket, filename)) {
          res.status(403).json({ error: 'File unavailable.' });
          return;
        }
      }

      const owner = employeeWorkerOwner(req.currentUser);
      if (owner && (bucket === 'face' || bucket === 'full')) {
        const column = bucket === 'face' ? workers.facePhotoPath : workers.fullBodyPhotoPath;
        const [ownedPhoto] = await db.select({ id: workers.id }).from(workers)
          .where(and(eq(workers.registeredById, owner), eq(column, `/api/files/${bucket}/${filename}`))).limit(1);
        if (!ownedPhoto) { res.status(403).json({ error: 'File unavailable.' }); return; }
      }

      if (!await fs.promises.access(fullPath).then(() => true, () => false)) {
        res.status(404).json({ error: 'File not found' });
        return;
      }

      res.setHeader('Cache-Control', bucket === 'docs' ? 'private, no-store'
        : req.currentUser!.role !== 'ADMIN' ? 'private, no-cache' : 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(fullPath);
    } catch (err) {
      console.error('Private file stream error:', err);
      res.status(500).json({ error: 'Failed to serve file' });
    }
  });

  // ── ADMIN ENDPOINTS ──────────────────────────────────────────────────────────
  app.get('/api/admin/overview', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    try {
      const payload = await adminOverviewCache.get(async () => {
        const now = new Date();
        const expiryHorizon = new Date(now.getTime() + 181 * 86400000);
        const missingPhoto = sql`(COALESCE(${workers.facePhotoPath}, '')='' OR COALESCE(${workers.fullBodyPhotoPath}, '')='')`;
        const missingDocument = sql`NOT EXISTS (SELECT 1 FROM ${workerDocuments} WHERE ${workerDocuments.workerId}=${workers.id})`;
        const [
          workerStatusOccGroups,
          contractedByCompany,
          activeWorkersForAlerts,
          allCompanies,
          userGroups,
          downloadGroups,
          recentDownloads,
          recentAudits,
        ] = await Promise.all([
          db
            .select({
              occupationCode: workers.occupationCode,
              status: workers.status,
              count: count(),
            })
            .from(workers)
            .where(activeWorkerFilter)
            .groupBy(workers.occupationCode, workers.status),

          db
            .select({
              contractedCompanyId: workers.contractedCompanyId,
              count: count(),
            })
            .from(workers)
            .where(and(activeWorkerFilter, eq(workers.status, 'CONTRACTED')))
            .groupBy(workers.contractedCompanyId),

          db
            .select({
              id: workers.id,
              workerCode: workers.workerCode,
              fullNameEn: workers.fullNameEn,
              status: workers.status,
              occupationCode: workers.occupationCode,
              passportExpiryDate: workers.passportExpiryDate,
              facePhotoPath: workers.facePhotoPath,
              fullBodyPhotoPath: workers.fullBodyPhotoPath,
              contractedCompanyId: workers.contractedCompanyId,
              hasDocuments: sql<number>`NOT (${missingDocument})`.mapWith(Number),
            })
            .from(workers)
            .where(and(activeWorkerFilter, ne(workers.status, 'CONTRACTED'),
              or(sql`${workers.passportExpiryDate} < ${expiryHorizon}`, missingPhoto, missingDocument)))
            .orderBy(sql`CASE WHEN ${workers.passportExpiryDate} < ${now} OR ${missingPhoto} THEN 0 ELSE 1 END`, workers.workerCode)
            .limit(8),

          db
            .select({
              id: companies.id,
              nameEn: companies.nameEn,
              country: companies.country,
              isActive: companies.isActive,
            })
            .from(companies),

          db
            .select({
              role: users.role,
              companyId: users.companyId,
              isActive: users.isActive,
              count: count(),
            })
            .from(users)
            .groupBy(users.role, users.companyId, users.isActive),

          db
            .select({
              companyId: cvDownloadLogs.companyId,
              language: cvDownloadLogs.language,
              count: count(),
            })
            .from(cvDownloadLogs)
            .groupBy(cvDownloadLogs.companyId, cvDownloadLogs.language),

          db
            .select({
              id: cvDownloadLogs.id,
              language: cvDownloadLogs.language,
              format: cvDownloadLogs.format,
              downloadedAt: cvDownloadLogs.downloadedAt,
              workerCode: workers.workerCode,
              workerNameEn: workers.fullNameEn,
              agentName: users.fullName,
              companyNameEn: companies.nameEn,
            })
            .from(cvDownloadLogs)
            .innerJoin(workers, eq(cvDownloadLogs.workerId, workers.id))
            .innerJoin(users, eq(cvDownloadLogs.agentId, users.id))
            .innerJoin(companies, eq(cvDownloadLogs.companyId, companies.id))
            .orderBy(desc(cvDownloadLogs.downloadedAt))
            .limit(8),

          db
            .select({
              id: auditLogs.id,
              action: auditLogs.action,
              entityType: auditLogs.entityType,
              entityId: auditLogs.entityId,
              createdAt: auditLogs.createdAt,
              actorName: users.fullName,
              actorRole: users.role,
            })
            .from(auditLogs)
            .leftJoin(users, eq(auditLogs.actorId, users.id))
            .orderBy(desc(auditLogs.createdAt))
            .limit(8),
        ]);

        const statusCounts = {
          total: 0,
          DRAFT: 0,
          PUBLISHED: 0,
          UNPUBLISHED: 0,
          CONTRACTED: 0,
          REJECTED: 0,
        };
        const occMap = new Map<
          string,
          { occupationCode: string; total: number; published: number; contracted: number; draft: number }
        >();

        for (const row of workerStatusOccGroups) {
          const cnt = Number(row.count);
          statusCounts.total += cnt;
          statusCounts[row.status] += cnt;

          const existing = occMap.get(row.occupationCode || 'UNSPECIFIED') ?? {
            occupationCode: row.occupationCode || 'UNSPECIFIED',
            total: 0,
            published: 0,
            contracted: 0,
            draft: 0,
          };
          existing.total += cnt;
          if (row.status === 'PUBLISHED') existing.published += cnt;
          else if (row.status === 'CONTRACTED') existing.contracted += cnt;
          else if (row.status === 'DRAFT') existing.draft += cnt;
          occMap.set(row.occupationCode || 'UNSPECIFIED', existing);
        }

        const occupationBreakdown = Array.from(occMap.values()).sort((a, b) => b.total - a.total);

        let agentCount = 0;
        let employeeCount = 0;
        const activeAgentsByCompany = new Map<string, number>();
        for (const u of userGroups) {
          const cnt = Number(u.count);
          if (u.role === 'COMPANY') {
            agentCount += cnt;
            if (u.isActive && u.companyId) {
              activeAgentsByCompany.set(
                u.companyId,
                (activeAgentsByCompany.get(u.companyId) ?? 0) + cnt
              );
            }
          } else if (u.role === 'EMPLOYEE') {
            employeeCount += cnt;
          }
        }

        let totalDownloads = 0;
        const downloadsByCompany = new Map<string, { en: number; ar: number }>();
        for (const d of downloadGroups) {
          const cnt = Number(d.count);
          totalDownloads += cnt;
          const curr = downloadsByCompany.get(d.companyId) ?? { en: 0, ar: 0 };
          if (d.language === 'EN') curr.en += cnt;
          else if (d.language === 'AR') curr.ar += cnt;
          downloadsByCompany.set(d.companyId, curr);
        }

        const contractedMap = new Map<string, number>();
        for (const row of contractedByCompany) {
          if (row.contractedCompanyId) {
            contractedMap.set(row.contractedCompanyId, Number(row.count));
          }
        }

        const companyEngagement = allCompanies
          .map((c) => {
            const dl = downloadsByCompany.get(c.id) ?? { en: 0, ar: 0 };
            return {
              id: c.id,
              nameEn: c.nameEn,
              country: c.country,
              isActive: c.isActive,
              agentCount: activeAgentsByCompany.get(c.id) ?? 0,
              enExports: dl.en,
              arExports: dl.ar,
              totalExports: dl.en + dl.ar,
              contractedCount: contractedMap.get(c.id) ?? 0,
            };
          })
          .sort((a, b) => b.totalExports - a.totalExports || b.contractedCount - a.contractedCount);

        const docCountByWorker = new Map(activeWorkersForAlerts.map(worker => [worker.id, worker.hasDocuments]));
        const alerts = buildWorkerAlerts(activeWorkersForAlerts, docCountByWorker, now).slice(0, 8);

        return {
          statusCounts,
          companyCount: allCompanies.length,
          agentCount,
          employeeCount,
          totalDownloads,
          recentDownloads,
          recentAudits,
          alerts,
          occupationBreakdown,
          companyEngagement,
        };
      });
      res.json(payload);
    } catch (err) {
      console.error('Admin overview failed:', err);
      res.status(500).json({ error: 'Failed to load admin metrics' });
    }
  });

  app.get(
    '/api/admin/companies',
    requireAuth,
    requireRole('ADMIN', 'EMPLOYEE'),
    async (_req, res) => {
      try {
        const [companyRows, templateRows, agentCounts] = await Promise.all([
          db.select().from(companies).orderBy(companies.nameEn),
          db.select().from(companyCvTemplates),
          db
            .select({
              companyId: users.companyId,
              count: count(),
            })
            .from(users)
            .where(eq(users.role, 'COMPANY'))
            .groupBy(users.companyId),
        ]);
        const templateMap = new Map(templateRows.map((t) => [t.companyId, t]));
        const countMap = new Map(agentCounts.map((a) => [a.companyId, Number(a.count)]));

        res.json(
          companyRows.map((c) => ({
            ...c,
            template: templateMap.get(c.id) ?? null,
            agentCount: countMap.get(c.id) ?? 0,
          }))
        );
      } catch (err) {
        console.error('Fetch companies error:', err);
        res.status(500).json({ error: 'Failed to load companies' });
      }
    }
  );

  app.post(
    '/api/companies/translate-preview',
    requireAuth,
    requireRole('ADMIN'),
    async (req, res) => {
      try {
        const nameEn = String(req.body?.nameEn ?? '');
        const nameAr = await translateCompanyNameToArabic(nameEn);
        res.json({ nameAr });
      } catch (err) {
        console.error('Company Arabic translate error:', err);
        res.status(500).json({ error: 'Company name translation failed' });
      }
    }
  );

  app.post('/api/admin/companies', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    try {
      const parsed = companyCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid company payload' });
        return;
      }

      const resolvedNameAr =
        parsed.data.nameAr.trim() || (await translateCompanyNameToArabic(parsed.data.nameEn));

      const [duplicate] = await db.select({ id: users.id }).from(users).where(eq(users.email, parsed.data.email)).limit(1);
      if (duplicate) { res.status(409).json({ error: 'An account with this email already exists' }); return; }
      const passwordHash = await hashPasswordAsync(parsed.data.password);
      const result = await db.transaction(async tx => {
        const id = `comp_${crypto.randomUUID().slice(0, 10)}`;
        await tx.insert(companies).values({
          id,
          nameEn: parsed.data.nameEn,
          nameAr: resolvedNameAr,
          country: parsed.data.country,
          licenseNumber: parsed.data.licenseNumber || null,
          address: parsed.data.address || null,
          contactEmail: parsed.data.email,
          contactPhone: parsed.data.contactPhone || null,
          logoPath: null,
        });

        const tplId = `tpl_${crypto.randomUUID().slice(0, 10)}`;
        await tx.insert(companyCvTemplates).values({
          id: tplId,
          companyId: id,
          primaryColor: '#0F172A',
          secondaryColor: '#F1F5F9',
          accentColor: '#0284C7',
          headerTextEn: `${parsed.data.nameEn} — Candidate Recruitment Dossier`,
          headerTextAr: `${resolvedNameAr} — ملف السيرة الذاتية للمرشح`,
          footerTextEn: 'Verified by Dhaka Placement Office',
          footerTextAr: 'ملف موثق من مكتب الإرسال في دكا',
          visibleFields: {
            height: true,
            weight: true,
            children: true,
            notes: true,
            education: true,
            placeOfBirth: true,
          },
        });

        await tx.insert(users).values({ id: `usr_${crypto.randomUUID()}`, fullName: parsed.data.nameEn, email: parsed.data.email, passwordHash, role: 'COMPANY', companyId: id, isActive: true });
        const [[created], [tpl]] = await Promise.all([
          tx.select().from(companies).where(eq(companies.id, id)).limit(1),
          tx.select().from(companyCvTemplates).where(eq(companyCvTemplates.id, tplId)).limit(1),
        ]);

        return { ...created, template: tpl, agentCount: 1 };
      });
      queueAudit(req.currentUser!.id, 'COMPANY_CREATED', 'Company', result.id);
      res.status(201).json(result);
    } catch (err) {
      if ((err as any)?.code === 'ER_DUP_ENTRY' || (err as any)?.cause?.code === 'ER_DUP_ENTRY') { res.status(409).json({ error: 'An account with this email already exists' }); return; }
      console.error('Create company error:', err);
      res.status(500).json({ error: 'Failed to create company' });
    }
  });

  app.put('/api/admin/companies/:id', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const parsed = companyDetailsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid company payload' });
        return;
      }
      const resolvedNameAr =
        parsed.data.nameAr.trim() || (await translateCompanyNameToArabic(parsed.data.nameEn));
      await db
        .update(companies)
        .set({
          nameEn: parsed.data.nameEn,
          nameAr: resolvedNameAr,
          country: parsed.data.country,
          licenseNumber: parsed.data.licenseNumber || null,
          address: parsed.data.address || null,
          contactEmail: parsed.data.contactEmail || null,
          contactPhone: parsed.data.contactPhone || null,
          updatedAt: new Date(),
        })
        .where(eq(companies.id, id));

      const [updated] = await db.select().from(companies).where(eq(companies.id, id)).limit(1);
      if (!updated) {
        res.status(404).json({ error: 'Company not found' });
        return;
      }
      queueAudit(req.currentUser!.id, 'COMPANY_UPDATED', 'Company', id);
      res.json(updated);
    } catch (err) {
      console.error('Update company error:', err);
      res.status(500).json({ error: 'Failed to update company' });
    }
  });

  app.delete('/api/admin/companies/:id', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const [existing] = await db.select().from(companies).where(eq(companies.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Company not found' });
        return;
      }

      await db
        .update(workers)
        .set({ contractedCompanyId: null })
        .where(eq(workers.contractedCompanyId, id));
      await db.delete(cvDownloadLogs).where(eq(cvDownloadLogs.companyId, id));

      const companyAgents = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.companyId, id));
      for (const agent of companyAgents) {
        await deleteUserSafely(agent.id, req.currentUser!.id);
      }

      await db.delete(companies).where(eq(companies.id, id));
      queueAudit(req.currentUser!.id, 'COMPANY_DELETED', 'Company', id, {
        nameEn: existing.nameEn,
        deletedAgentCount: companyAgents.length,
      });
      res.json({ ok: true, id });
    } catch (err) {
      console.error('Delete company error:', err);
      res.status(500).json({ error: 'Failed to delete company' });
    }
  });

  app.post(
    '/api/admin/companies/:id/logo',
    requireAuth,
    requireRole('ADMIN'),
    upload.single('logo'),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        if (!req.file) {
          res.status(400).json({ error: 'Logo image file is required' });
          return;
        }
        const [existing] = await db.select().from(companies).where(eq(companies.id, id)).limit(1);
        if (!existing) {
          res.status(404).json({ error: 'Company not found' });
          return;
        }
        const logoPath = await saveOptimizedPhoto(req.file.buffer, 'logos', `logo_${id}`);
        await db
          .update(companies)
          .set({ logoPath, updatedAt: new Date() })
          .where(eq(companies.id, id));

        res.json({ logoPath });
      } catch (err) {
        console.error('Logo upload error:', err);
        res.status(500).json({ error: 'Failed to process company logo' });
      }
    }
  );

  app.put(
    '/api/admin/companies/:id/template',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthRequest, res) => {
      try {
        const companyId = String(req.params.id);
        const parsed = cvTemplateUpdateSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid template data' });
          return;
        }

        await db
          .update(companyCvTemplates)
          .set({
            primaryColor: parsed.data.primaryColor,
            secondaryColor: parsed.data.secondaryColor,
            accentColor: parsed.data.accentColor,
            headerTextEn: parsed.data.headerTextEn ?? null,
            headerTextAr: parsed.data.headerTextAr ?? null,
            footerTextEn: parsed.data.footerTextEn ?? null,
            footerTextAr: parsed.data.footerTextAr ?? null,
            showPassportNumber: parsed.data.showPassportNumber,
            showSalary: parsed.data.showSalary,
            showBorderAndIqama: parsed.data.showBorderAndIqama,
            visibleFields: parsed.data.visibleFields,
            updatedAt: new Date(),
          })
          .where(eq(companyCvTemplates.companyId, companyId));

        const [updated] = await db
          .select()
          .from(companyCvTemplates)
          .where(eq(companyCvTemplates.companyId, companyId))
          .limit(1);

        if (!updated) {
          res.status(404).json({ error: 'CV template not found for this company' });
          return;
        }
        queueAudit(req.currentUser!.id, 'CV_TEMPLATE_UPDATED', 'CompanyCvTemplate', updated.id, {
          companyId,
        });
        res.json(updated);
      } catch (err) {
        console.error('Template update error:', err);
        res.status(500).json({ error: 'Failed to update CV template' });
      }
    }
  );

  app.get('/api/admin/agents', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          email: users.email,
          role: users.role,
          companyId: users.companyId,
          isActive: users.isActive,
          credentialsPending: users.credentialsPending,
          createdAt: users.createdAt,
          companyNameEn: companies.nameEn,
          companyNameAr: companies.nameAr,
        })
        .from(users)
        .leftJoin(companies, eq(users.companyId, companies.id))
        .where(eq(users.role, 'COMPANY'))
        .orderBy(desc(users.createdAt));

      res.json(rows);
    } catch (err) {
      console.error('Fetch agents error:', err);
      res.status(500).json({ error: 'Failed to load agents' });
    }
  });

  app.post('/api/admin/agents', requireAuth, requireRole('ADMIN'), (_req, res) => {
    res.status(410).json({ error: 'Create and manage the login from Companies.' });
  });

  class CompanyAccountError extends Error {
    constructor(message: string, public status = 400) { super(message); }
  }

  app.put('/api/admin/companies/:id/account', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    const parsed = companyAccountSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const companyId = String(req.params.id);
    try {
      const passwordHash = await hashPasswordAsync(parsed.data.password);
      const accountId = await db.transaction(async tx => {
        const [company] = await tx.select().from(companies).where(eq(companies.id, companyId)).for('update');
        if (!company) throw new CompanyAccountError('Company not found', 404);
        const accounts = await tx.select().from(users).where(and(eq(users.companyId, companyId), eq(users.role, 'COMPANY')));
        const chosen = parsed.data.accountId ? accounts.find(a => a.id === parsed.data.accountId) : undefined;
        if (accounts.length && !chosen) throw new CompanyAccountError('Select the company login account to keep');
        const policyError = getPasswordPolicyError(parsed.data.password, { email: parsed.data.email, fullName: company.nameEn });
        if (policyError) throw new CompanyAccountError(policyError);
        await tx.update(users).set({ isActive: false, tokenVersion: sql`${users.tokenVersion} + 1` }).where(and(eq(users.companyId, companyId), eq(users.role, 'COMPANY')));
        const id = chosen?.id ?? `usr_${crypto.randomUUID()}`;
        const values = { fullName: company.nameEn, email: parsed.data.email, passwordHash, credentialsPending: false, isActive: true };
        if (chosen) await tx.update(users).set(values).where(eq(users.id, id));
        else await tx.insert(users).values({ ...values, id, role: 'COMPANY', companyId });
        await tx.update(companies).set({ contactEmail: parsed.data.email }).where(eq(companies.id, companyId));
        return id;
      });
      invalidateUserAuthCache();
      queueAudit(req.currentUser!.id, 'COMPANY_CREDENTIALS_CONFIGURED', 'Company', companyId, { accountId });
      res.json({ id: accountId });
    } catch (err) {
      if ((err as any)?.code === 'ER_DUP_ENTRY' || (err as any)?.cause?.code === 'ER_DUP_ENTRY') { res.status(409).json({ error: 'An account with this email already exists' }); return; }
      if (err instanceof CompanyAccountError) { res.status(err.status).json({ error: err.message }); return; }
      console.error('Configure company login failed:', err);
      res.status(500).json({ error: 'Failed to configure company login' });
    }
  });

  app.get('/api/admin/employees', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          email: users.email,
          role: users.role,
          isActive: users.isActive,
          createdAt: users.createdAt,
          permissions: users.permissions,
        })
        .from(users)
        .where(eq(users.role, 'EMPLOYEE'))
        .orderBy(desc(users.createdAt));

      res.json(rows.map(row => ({ ...row, permissions: resolveEmployeePermissions(row.permissions) })));
    } catch (err) {
      console.error('Fetch employees error:', err);
      res.status(500).json({ error: 'Failed to load employees' });
    }
  });

  app.post('/api/admin/employees', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    try {
      const parsed = createEmployeeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid employee data' });
        return;
      }

      const normalizedEmail = parsed.data.email.toLowerCase();
      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (existing.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }

      const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
      const passwordHash = await hashPasswordAsync(parsed.data.password);
      await db.insert(users).values({
        id,
        fullName: parsed.data.fullName,
        email: normalizedEmail,
        passwordHash,
        role: 'EMPLOYEE',
        permissions: parsed.data.permissions === undefined ? null : resolveEmployeePermissions(parsed.data.permissions),
        companyId: null,
        isActive: true,
        tokenVersion: 0,
      });

      const [created] = await db.select().from(users).where(eq(users.id, id)).limit(1);

      queueAudit(req.currentUser!.id, 'EMPLOYEE_CREATED', 'User', id, {
        email: normalizedEmail,
      });

      res.status(201).json({
        id: created.id,
        fullName: created.fullName,
        email: created.email,
        role: created.role,
        permissions: resolveEmployeePermissions(created.permissions),
        isActive: created.isActive,
        createdAt: created.createdAt,
      });
    } catch (err) {
      console.error('Create employee error:', err);
      res.status(500).json({ error: 'Failed to create employee account' });
    }
  });

  const updateEmployeePermissionsSchema = z.strictObject({ permissions: employeePermissionArraySchema });
  app.put('/api/admin/employees/:id/permissions', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    const parsed = updateEmployeePermissionsSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid permissions payload' }); return; }
    const permissions = resolveEmployeePermissions(parsed.data.permissions);
    try {
      const [result] = await db.update(users).set({ permissions, updatedAt: new Date() })
        .where(and(eq(users.id, id), eq(users.role, 'EMPLOYEE')));
      if (result.affectedRows === 0) { res.status(404).json({ error: 'Employee account not found' }); return; }
      invalidateUserAuthCache(id);
      queueAudit(req.currentUser!.id, 'EMPLOYEE_PERMISSIONS_UPDATED', 'User', id, { permissions });
      res.json({ id, permissions });
    } catch (error) {
      console.error('Update employee permissions error:', error);
      res.status(500).json({ error: 'Failed to update employee permissions' });
    }
  });

  // ── SUPER ADMIN ONLY: MANAGE ADMIN ACCOUNTS ──────────────────────────────────
  app.get(
    '/api/admin/admins',
    requireAuth,
    requireRole('ADMIN'),
    requireSuperAdmin(),
    async (_req, res) => {
      try {
        const rows = await db
          .select({
            id: users.id,
            fullName: users.fullName,
            email: users.email,
            isActive: users.isActive,
            isSuperAdmin: users.isSuperAdmin,
            createdAt: users.createdAt,
          })
          .from(users)
          .where(eq(users.role, 'ADMIN'))
          .orderBy(desc(users.isSuperAdmin), desc(users.createdAt));

        res.json(rows);
      } catch (err) {
        console.error('Fetch admins error:', err);
        res.status(500).json({ error: 'Failed to load admin accounts' });
      }
    }
  );

  app.post(
    '/api/admin/admins',
    requireAuth,
    requireRole('ADMIN'),
    requireSuperAdmin(),
    async (req: AuthRequest, res) => {
      try {
        const parsed = createAdminSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid admin data' });
          return;
        }

        const normalizedEmail = parsed.data.email.toLowerCase();
        const existing = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, normalizedEmail))
          .limit(1);
        if (existing.length > 0) {
          res.status(409).json({ error: 'An account with this email already exists' });
          return;
        }

        const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
        const passwordHash = await hashPasswordAsync(parsed.data.password);
        await db.insert(users).values({
          id,
          fullName: parsed.data.fullName,
          email: normalizedEmail,
          passwordHash,
          role: 'ADMIN',
          companyId: null,
          isActive: true,
          isSuperAdmin: false,
          tokenVersion: 0,
        });

        const [created] = await db
          .select({
            id: users.id,
            fullName: users.fullName,
            email: users.email,
            isActive: users.isActive,
            isSuperAdmin: users.isSuperAdmin,
            createdAt: users.createdAt,
          })
          .from(users)
          .where(eq(users.id, id))
          .limit(1);

        queueAudit(req.currentUser!.id, 'ADMIN_CREATED', 'User', id, {
          email: normalizedEmail,
        });

        res.status(201).json(created);
      } catch (err) {
        console.error('Create admin error:', err);
        res.status(500).json({ error: 'Failed to create admin account' });
      }
    }
  );

  app.post(
    '/api/admin/admins/:id/reset-password',
    requireAuth,
    requireRole('ADMIN'),
    requireSuperAdmin(),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        const [existing] = await db
          .select({
            id: users.id,
            fullName: users.fullName,
            email: users.email,
            role: users.role,
            isSuperAdmin: users.isSuperAdmin,
          })
          .from(users)
          .where(eq(users.id, id))
          .limit(1);
        if (!existing || existing.role !== 'ADMIN') {
          res.status(404).json({ error: 'Admin account not found' });
          return;
        }
        if (existing.isSuperAdmin || existing.id === req.currentUser!.id) {
          res.status(403).json({
            error: 'The super admin account is managed through environment settings.',
          });
          return;
        }

        const parsed = adminPasswordResetSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0].message });
          return;
        }
        const policyError = getPasswordPolicyError(parsed.data.password, existing);
        if (policyError) {
          res.status(400).json({ error: policyError });
          return;
        }
        const passwordHash = await hashPasswordAsync(parsed.data.password);

        await db
          .update(users)
          .set({
            passwordHash,
            tokenVersion: sql`${users.tokenVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(users.id, id));
        invalidateUserAuthCache(id);

        queueAudit(req.currentUser!.id, 'ADMIN_PASSWORD_RESET', 'User', id, {
          email: existing.email,
        });

        res.status(204).end();
      } catch (err) {
        console.error('Reset admin password error:', err);
        res.status(500).json({ error: 'Failed to reset admin password' });
      }
    }
  );

  app.patch(
    '/api/admin/admins/:id/toggle',
    requireAuth,
    requireRole('ADMIN'),
    requireSuperAdmin(),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        const [existing] = await db
          .select({
            id: users.id,
            email: users.email,
            role: users.role,
            isActive: users.isActive,
            isSuperAdmin: users.isSuperAdmin,
          })
          .from(users)
          .where(eq(users.id, id))
          .limit(1);
        if (!existing || existing.role !== 'ADMIN') {
          res.status(404).json({ error: 'Admin account not found' });
          return;
        }
        if (existing.isSuperAdmin || existing.id === req.currentUser!.id) {
          res.status(403).json({
            error: 'The super admin account is managed through environment settings.',
          });
          return;
        }

        const nextActive = !existing.isActive;
        await db
          .update(users)
          .set({
            isActive: nextActive,
            tokenVersion: sql`${users.tokenVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(users.id, id));
        invalidateUserAuthCache(id);

        queueAudit(req.currentUser!.id, 'ADMIN_STATUS_TOGGLED', 'User', id, {
          email: existing.email,
          isActive: nextActive,
        });

        res.json({ id: existing.id, isActive: nextActive });
      } catch (err) {
        console.error('Toggle admin error:', err);
        res.status(500).json({ error: 'Failed to update admin status' });
      }
    }
  );

  app.delete(
    '/api/admin/admins/:id',
    requireAuth,
    requireRole('ADMIN'),
    requireSuperAdmin(),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        const [existing] = await db
          .select({
            id: users.id,
            fullName: users.fullName,
            email: users.email,
            role: users.role,
            isSuperAdmin: users.isSuperAdmin,
          })
          .from(users)
          .where(eq(users.id, id))
          .limit(1);
        if (!existing || existing.role !== 'ADMIN') {
          res.status(404).json({ error: 'Admin account not found' });
          return;
        }
        if (existing.isSuperAdmin || existing.id === req.currentUser!.id) {
          res.status(403).json({
            error: 'The super admin account is managed through environment settings.',
          });
          return;
        }

        await deleteUserSafely(id, req.currentUser!.id);
        queueAudit(req.currentUser!.id, 'ADMIN_DELETED', 'User', id, {
          fullName: existing.fullName,
          email: existing.email,
        });
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete admin error:', err);
        res.status(500).json({ error: 'Failed to delete admin account' });
      }
    }
  );

  app.put('/api/admin/users/:id', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'User account not found' });
        return;
      }
      if (existing.role === 'ADMIN') {
        res.status(403).json({
          error:
            existing.isSuperAdmin && req.currentUser!.isSuperAdmin
              ? 'The super admin account is managed through environment settings.'
              : 'Only the super admin can manage admin accounts',
        });
        return;
      }

      const parsed = adminUpdateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user update' });
        return;
      }

      const normalizedEmail = parsed.data.email.trim().toLowerCase();
      const [dup] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);
      if (dup && dup.id !== id) {
        res.status(409).json({ error: 'Another account already uses this email address' });
        return;
      }

      let nextCompanyId = existing.companyId;
      let companyNameEn: string | null = null;
      let companyNameAr: string | null = null;

      if (existing.role === 'COMPANY') {
        if (parsed.data.companyId && parsed.data.companyId !== existing.companyId) { res.status(400).json({ error: 'Company login accounts cannot be reassigned' }); return; }
        const targetCompanyId = existing.companyId;
        if (!targetCompanyId) {
          res.status(400).json({ error: 'Agent accounts must remain assigned to a company' });
          return;
        }
        const [comp] = await db
          .select()
          .from(companies)
          .where(eq(companies.id, targetCompanyId))
          .limit(1);
        if (!comp) {
          res.status(400).json({ error: 'Selected international company does not exist' });
          return;
        }
        nextCompanyId = comp.id;
        companyNameEn = comp.nameEn;
        companyNameAr = comp.nameAr;
      }

      const passwordChanged = Boolean(parsed.data.password);
      const companyChanged = nextCompanyId !== existing.companyId;
      const shouldRevokeTokens = passwordChanged || companyChanged;
      const passwordHash = parsed.data.password
        ? await hashPasswordAsync(parsed.data.password)
        : undefined;

      await db
        .update(users)
        .set({
          fullName: parsed.data.fullName,
          email: normalizedEmail,
          companyId: nextCompanyId,
          updatedAt: new Date(),
          ...(passwordHash ? { passwordHash } : {}),
          ...(shouldRevokeTokens ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}),
        })
        .where(eq(users.id, id));
      invalidateUserAuthCache(id);
      const [updated] = await db.select().from(users).where(eq(users.id, id)).limit(1);

      queueAudit(req.currentUser!.id, 'USER_UPDATED_BY_ADMIN', 'User', id, {
        email: normalizedEmail,
        passwordChanged,
        companyChanged,
        role: existing.role,
      });

      res.json({
        id: updated.id,
        fullName: updated.fullName,
        email: updated.email,
        role: updated.role,
        companyId: updated.companyId,
        companyNameEn,
        companyNameAr,
        isActive: updated.isActive,
        createdAt: updated.createdAt,
      });
    } catch (err) {
      console.error('Admin update user error:', err);
      res.status(500).json({ error: 'Failed to update user account' });
    }
  });

  app.post(
    '/api/admin/users/:id/reset-password',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
        if (!existing) {
          res.status(404).json({ error: 'User account not found' });
          return;
        }
        if (existing.role === 'ADMIN') {
          res.status(403).json({
            error:
              existing.isSuperAdmin && req.currentUser!.isSuperAdmin
                ? 'The super admin account is managed through environment settings.'
                : 'Only the super admin can manage admin accounts',
          });
          return;
        }

        const parsed = adminPasswordResetSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0].message });
          return;
        }
        const policyError = getPasswordPolicyError(parsed.data.password, existing);
        if (policyError) {
          res.status(400).json({ error: policyError });
          return;
        }
        const passwordHash = await hashPasswordAsync(parsed.data.password);

        await db
          .update(users)
          .set({
            passwordHash,
            tokenVersion: sql`${users.tokenVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(users.id, id));
        invalidateUserAuthCache(id);

        queueAudit(req.currentUser!.id, 'PASSWORD_RESET_BY_ADMIN', 'User', id, {
          email: existing.email,
          role: existing.role,
        });

        res.status(204).end();
      } catch (err) {
        console.error('Admin reset password error:', err);
        res.status(500).json({ error: 'Failed to reset user password' });
      }
    }
  );

  app.delete('/api/admin/users/:id', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'User account not found' });
        return;
      }
      if (existing.role === 'ADMIN') {
        res.status(403).json({
          error:
            existing.isSuperAdmin && req.currentUser!.isSuperAdmin
              ? 'The super admin account is managed through environment settings.'
              : 'Only the super admin can manage admin accounts',
        });
        return;
      }
      if (id === req.currentUser!.id) {
        res.status(400).json({ error: 'You cannot delete your own active account' });
        return;
      }
      await deleteUserSafely(id, req.currentUser!.id);
      queueAudit(req.currentUser!.id, 'USER_DELETED', 'User', id, {
        fullName: existing.fullName,
        email: existing.email,
        role: existing.role,
      });
      res.json({ ok: true, id });
    } catch (err) {
      console.error('Delete user error:', err);
      res.status(500).json({ error: 'Failed to delete user account' });
    }
  });

  app.patch('/api/admin/users/:id/toggle', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      if (existing.role === 'ADMIN') {
        res.status(403).json({
          error:
            existing.isSuperAdmin && req.currentUser!.isSuperAdmin
              ? 'The super admin account is managed through environment settings.'
              : 'Only the super admin can manage admin accounts',
        });
        return;
      }
      if (id === req.currentUser!.id) {
        res.status(400).json({ error: 'You cannot deactivate your own active account' });
        return;
      }
      if (existing.role === 'COMPANY' && (!existing.companyId || existing.credentialsPending)) {
        res.status(409).json({ error: 'Configure company credentials from Companies before enabling access' }); return;
      }
      const nextActive = !existing.isActive;
      await db
        .update(users)
        .set({
          isActive: nextActive,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, id));
      invalidateUserAuthCache(id);
      queueAudit(req.currentUser!.id, 'USER_STATUS_TOGGLED', 'User', id, {
        isActive: nextActive,
      });
      res.json({ id: existing.id, isActive: nextActive });
    } catch (err) {
      if ((err as any)?.code === 'ER_DUP_ENTRY' || (err as any)?.cause?.code === 'ER_DUP_ENTRY') { res.status(409).json({ error: 'This company already has an enabled login' }); return; }
      console.error('Toggle user error:', err);
      res.status(500).json({ error: 'Failed to update user status' });
    }
  });

  app.get('/api/admin/logs', requireAuth, requireRole('ADMIN'), async (_req, res) => {
    try {
      const [downloads, audits] = await Promise.all([
        db
          .select({
            id: cvDownloadLogs.id,
            language: cvDownloadLogs.language,
            format: cvDownloadLogs.format,
            downloadedAt: cvDownloadLogs.downloadedAt,
            workerCode: workers.workerCode,
            workerNameEn: workers.fullNameEn,
            agentName: users.fullName,
            companyNameEn: companies.nameEn,
          })
          .from(cvDownloadLogs)
          .innerJoin(workers, eq(cvDownloadLogs.workerId, workers.id))
          .innerJoin(users, eq(cvDownloadLogs.agentId, users.id))
          .innerJoin(companies, eq(cvDownloadLogs.companyId, companies.id))
          .orderBy(desc(cvDownloadLogs.downloadedAt))
          .limit(100),

        db
          .select({
            id: auditLogs.id,
            action: auditLogs.action,
            entityType: auditLogs.entityType,
            entityId: auditLogs.entityId,
            metadata: auditLogs.metadata,
            createdAt: auditLogs.createdAt,
            actorName: users.fullName,
            actorRole: users.role,
          })
          .from(auditLogs)
          .leftJoin(users, eq(auditLogs.actorId, users.id))
          .orderBy(desc(auditLogs.createdAt))
          .limit(100),
      ]);

      res.json({ downloads, audits });
    } catch (err) {
      console.error('Fetch logs error:', err);
      res.status(500).json({ error: 'Failed to load system logs' });
    }
  });

  // ── EMPLOYEE & ADMIN SHARED WORKER DIRECTORY ────────────────────────────────
  app.get(
    '/api/employee/overview',
    requireAuth,
    requireRole('ADMIN', 'EMPLOYEE'),
    async (req: AuthRequest, res) => {
      try {
        const owner = employeeWorkerOwner(req.currentUser);
        const scope = owner || req.query.scope === 'mine' ? 'mine' : 'all';
        const userId = req.currentUser!.id;
        const scopeWhere = scope === 'mine' ? eq(workers.registeredById, userId) : undefined;

        const [
          scopedWorkerRows,
          allDraftRows,
          recentAuditRows,
          lastLoginRows,
        ] = await Promise.all([
          db
            .select({
              id: workers.id,
              workerCode: workers.workerCode,
              status: workers.status,
              fullNameEn: workers.fullNameEn,
              fullNameAr: workers.fullNameAr,
              dateOfBirth: workers.dateOfBirth,
              gender: workers.gender,
              nationality: workers.nationality,
              religion: workers.religion,
              maritalStatus: workers.maritalStatus,
              placeOfBirthEn: workers.placeOfBirthEn,
              heightCm: workers.heightCm,
              weightKg: workers.weightKg,
              phoneNumber: workers.phoneNumber,
              passportNumber: workers.passportNumber,
              passportIssueDate: workers.passportIssueDate,
              passportExpiryDate: workers.passportExpiryDate,
              occupationCode: workers.occupationCode,
              expectedSalarySar: workers.expectedSalarySar,
              educationCode: workers.educationCode,
              facePhotoPath: workers.facePhotoPath,
              fullBodyPhotoPath: workers.fullBodyPhotoPath,
              registeredById: workers.registeredById,
              updatedAt: workers.updatedAt,
              documentCount: sql<number>`(SELECT COUNT(*) FROM ${workerDocuments} WHERE ${workerDocuments.workerId}=${workers.id})`.mapWith(Number),
            })
            .from(workers)
            .where(and(activeWorkerFilter, scopeWhere))
            .orderBy(desc(workers.updatedAt)),

          db
            .select({ count: count() })
            .from(workers)
            .where(and(activeWorkerFilter, eq(workers.status, 'DRAFT'), owner ? scopeWhere : undefined)),

          db
            .select({
              id: auditLogs.id,
              action: auditLogs.action,
              entityType: auditLogs.entityType,
              entityId: auditLogs.entityId,
              metadata: auditLogs.metadata,
              createdAt: auditLogs.createdAt,
              actorName: users.fullName,
            })
            .from(auditLogs)
            .leftJoin(users, eq(auditLogs.actorId, users.id))
            .where(
              inArray(auditLogs.action, [
                'WORKER_PUBLISHED',
                'WORKER_CONTRACTED',
                'WORKER_CREATED',
                'WORKER_UPDATED',
                'WORKER_DOCUMENT_UPLOADED',
              ])
            )
            .orderBy(desc(auditLogs.createdAt))
            .limit(12),

          db
            .select({ createdAt: auditLogs.createdAt })
            .from(auditLogs)
            .where(
              and(
                eq(auditLogs.actorId, userId),
                inArray(auditLogs.action, ['LOGIN_SUCCESS', 'USER_LOGIN'])
              )
            )
            .orderBy(desc(auditLogs.createdAt))
            .limit(2),
        ]);

        const counts = {
          total: 0,
          DRAFT: 0,
          PUBLISHED: 0,
          UNPUBLISHED: 0,
          CONTRACTED: 0,
          REJECTED: 0,
          recentlyUpdated7d: 0,
        };
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

        const enrichedForCompletion = scopedWorkerRows.map((w) => {
          counts.total += 1;
          counts[w.status] += 1;

          if (w.updatedAt && new Date(w.updatedAt).getTime() >= sevenDaysAgo) {
            counts.recentlyUpdated7d += 1;
          }

          return w;
        });

        const completion = computeFleetCompletionSummary(enrichedForCompletion);
        const scopedWorkerIds = new Set(enrichedForCompletion.map(({ id }) => id));
        const notifications = buildEmployeeNotifications({
          workers: enrichedForCompletion,
          recentAudits: scope === 'mine'
            ? recentAuditRows.filter(({ entityId }) => entityId && scopedWorkerIds.has(entityId))
            : recentAuditRows,
        });

        const recentWorkers = enrichedForCompletion.slice(0, 8).map((w) => {
          const evalRes = evaluateWorkerCompletion(w);
          return {
            id: w.id,
            workerCode: w.workerCode,
            fullNameEn: w.fullNameEn,
            fullNameAr: w.fullNameAr,
            nationality: w.nationality || 'Bangladeshi',
            educationCode: w.educationCode,
            occupationCode: w.occupationCode,
            status: w.status,
            readyToPublish: evalRes.readyToPublish,
            completionPercent: evalRes.percent,
            documentCount: w.documentCount,
            facePhotoPath: w.facePhotoPath,
            updatedAt: w.updatedAt,
          };
        });

        // Pick previous login timestamp if available, otherwise latest login
        const lastLoginAt =
          (lastLoginRows[1]?.createdAt ?? lastLoginRows[0]?.createdAt)?.toISOString() ?? null;

        res.json({
          scope,
          counts,
          sidebarDraftCount: Number(allDraftRows[0]?.count ?? 0),
          completion,
          recentWorkers,
          notifications,
          lastLoginAt,
        });
      } catch (err) {
        console.error('Employee overview error:', err);
        res.status(500).json({ error: 'Failed to load worker summary' });
      }
    }
  );

  app.get(
    '/api/employee/documents',
    requireAuth,
    requireStaffPermission('documents.manage'),
    async (req: AuthRequest, res) => {
      try {
        const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
        const workerSearch = search ? sql`(
          LOCATE(${search},LOWER(${workers.fullNameEn}))>0 OR LOCATE(${search},LOWER(${workers.workerCode}))>0
          OR LOCATE(${search},LOWER(COALESCE(${workers.passportNumber},'')))>0
        )` : undefined;
        const missingDocs = sql`NOT EXISTS (SELECT 1 FROM ${workerDocuments} WHERE ${workerDocuments.workerId}=${workers.id})`;
        const expiringPassport = lte(workers.passportExpiryDate, new Date(Date.now() + 180 * 86400000));
        const owner = employeeWorkerOwner(req.currentUser);
        const ownerWhere = owner ? eq(workers.registeredById, owner) : undefined;
        const activeCompliance = and(activeWorkerFilter, ne(workers.status, 'CONTRACTED'), ownerWhere);
        const complianceWorkers = () => db
          .select({
              id: workers.id,
              workerCode: workers.workerCode,
              fullNameEn: workers.fullNameEn,
              fullNameAr: workers.fullNameAr,
              status: workers.status,
              passportNumber: workers.passportNumber,
              passportExpiryDate: workers.passportExpiryDate,
              facePhotoPath: workers.facePhotoPath,
              occupationCode: workers.occupationCode,
              updatedAt: workers.updatedAt,
            }).from(workers);
        const [documents, missingDocWorkers, expiringPassportWorkers, workersCatalog, [counts], [files]] = await Promise.all([
          db
            .select({
              id: workerDocuments.id,
              workerId: workerDocuments.workerId,
              docType: workerDocuments.docType,
              fileName: workerDocuments.fileName,
              filePath: workerDocuments.filePath,
              expiryDate: workerDocuments.expiryDate,
              createdAt: workerDocuments.createdAt,
              workerCode: workers.workerCode,
              workerNameEn: workers.fullNameEn,
              workerNameAr: workers.fullNameAr,
              workerStatus: workers.status,
              workerFacePhoto: workers.facePhotoPath,
            })
            .from(workerDocuments)
            .innerJoin(workers, eq(workerDocuments.workerId, workers.id))
            .where(and(ownerWhere, search ? sql`(
              LOCATE(${search},LOWER(${workers.fullNameEn}))>0 OR LOCATE(${search},LOWER(${workers.workerCode}))>0
              OR LOCATE(${search},LOWER(${workerDocuments.fileName}))>0 OR LOCATE(${search},LOWER(${workerDocuments.docType}))>0
            )` : undefined))
            .orderBy(desc(workerDocuments.createdAt)),
          complianceWorkers().where(and(activeCompliance, missingDocs, workerSearch)).orderBy(desc(workers.updatedAt)),
          complianceWorkers().where(and(activeCompliance, expiringPassport, workerSearch)).orderBy(desc(workers.updatedAt)),
          db.select({ id: workers.id, workerCode: workers.workerCode, fullNameEn: workers.fullNameEn, status: workers.status })
            .from(workers).where(and(activeWorkerFilter, ownerWhere)).orderBy(desc(workers.updatedAt)),
          db.select({
            missingDocsCount: sql<number>`COALESCE(SUM(CASE WHEN ${missingDocs} THEN 1 ELSE 0 END),0)`.mapWith(Number),
            expiringPassportsCount: sql<number>`COALESCE(SUM(CASE WHEN ${expiringPassport} THEN 1 ELSE 0 END),0)`.mapWith(Number),
          }).from(workers).where(activeCompliance),
          db.select({ totalFiles: count() }).from(workerDocuments).innerJoin(workers, eq(workerDocuments.workerId, workers.id)).where(ownerWhere),
        ]);

        res.json({ summary: { ...counts, ...files }, documents, missingDocWorkers, expiringPassportWorkers, workersCatalog });
      } catch (err) {
        console.error('Employee documents list error:', err);
        res.status(500).json({ error: 'Failed to load compliance documents vault' });
      }
    }
  );

  app.get(
    '/api/employee/activities',
    requireAuth,
    requireRole('ADMIN', 'EMPLOYEE'),
    async (req: AuthRequest, res) => {
      try {
        const scope = !employeeWorkerOwner(req.currentUser) && req.query.scope === 'all' ? 'all' : 'mine';
        const actionFilter = typeof req.query.action === 'string' ? req.query.action.trim() : '';

        const conditions = [];
        if (scope === 'mine') {
          conditions.push(eq(auditLogs.actorId, req.currentUser!.id));
        }
        if (actionFilter && actionFilter !== 'ALL') {
          conditions.push(eq(auditLogs.action, actionFilter));
        }

        const rows = await db
          .select({
            id: auditLogs.id,
            action: auditLogs.action,
            entityType: auditLogs.entityType,
            entityId: auditLogs.entityId,
            metadata: auditLogs.metadata,
            createdAt: auditLogs.createdAt,
            actorName: users.fullName,
            actorRole: users.role,
          })
          .from(auditLogs)
          .leftJoin(users, eq(auditLogs.actorId, users.id))
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(desc(auditLogs.createdAt))
          .limit(60);

        res.json({ scope, activities: rows });
      } catch (err) {
        console.error('Employee activities error:', err);
        res.status(500).json({ error: 'Failed to load activity history' });
      }
    }
  );

  app.post(
    '/api/workers/translate-preview',
    requireAuth,
    requireStaffPermission('workers.edit'),
    async (req, res) => {
      try {
        const fullNameEn = String(req.body?.fullNameEn ?? '');
        const placeOfBirthEn = String(req.body?.placeOfBirthEn ?? '');
        const notesEn = String(req.body?.notesEn ?? '');
        const result = await translateWorkerFieldsToArabic({
          fullNameEn,
          placeOfBirthEn,
          notesEn,
        });
        res.json(result);
      } catch (err) {
        console.error('Translate preview error:', err);
        res.status(500).json({ error: 'Translation failed' });
      }
    }
  );

  app.get('/api/workers', requireAuth, requireRole('ADMIN', 'EMPLOYEE'), async (req: AuthRequest, res) => {
    try {
      const status = workerStatusSchema.safeParse(req.query.status);
      const occupation = typeof req.query.occupation === 'string' ? req.query.occupation : '';
      const scope = employeeWorkerOwner(req.currentUser) || req.query.scope === 'mine' ? 'mine' : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

      const stage = typeof req.query.lifecycle === 'string' ? req.query.lifecycle : '';
      const sort = typeof req.query.sort === 'string' ? req.query.sort : 'updated';
      const direction = typeof req.query.direction === 'string' ? req.query.direction : sort === 'updated' ? 'desc' : 'asc';
      if ((stage && !LIFECYCLE_STATUSES.includes(stage as any)) || !['updated', 'contact', 'deadline'].includes(sort) || !['asc', 'desc'].includes(direction)) {
        res.status(400).json({ error: 'Invalid worker lifecycle filters or sorting.' }); return;
      }
      await checkWorkerContractClock();
      const conditions = [activeWorkerFilter];
      if (scope === 'mine') {
        conditions.push(eq(workers.registeredById, req.currentUser!.id));
      }
      if (status.success) {
        conditions.push(eq(workers.status, status.data));
      }
      if (occupation) {
        conditions.push(eq(workers.occupationCode, occupation));
      }
      if (search) {
        const pattern = `%${search}%`;
        conditions.push(
          or(
            like(workers.fullNameEn, pattern),
            like(workers.fullNameAr, pattern),
            like(workers.workerCode, pattern),
            like(workers.passportNumber, pattern),
            like(workers.nationality, pattern)
          )!
        );
      }

      const [rows, docCounts] = await Promise.all([
        db
          .select({
            lifecycle: workerLifecycle,
            id: workers.id,
            workerCode: workers.workerCode,
            status: workers.status,
            fullNameEn: workers.fullNameEn,
            fullNameAr: workers.fullNameAr,
            dateOfBirth: workers.dateOfBirth,
            gender: workers.gender,
            nationality: workers.nationality,
            religion: workers.religion,
            maritalStatus: workers.maritalStatus,
            passportNumber: workers.passportNumber,
            occupationCode: workers.occupationCode,
            educationCode: workers.educationCode,
            expectedSalarySar: workers.expectedSalarySar,
            experienceYears: workers.experienceYears,
            previousCountries: workers.previousCountries,
            facePhotoPath: workers.facePhotoPath,
            fullBodyPhotoPath: workers.fullBodyPhotoPath,
            contractedCompanyId: workers.contractedCompanyId,
            contractedAt: workers.contractedAt,
            updatedAt: workers.updatedAt,
            contractedCompanyName: companies.nameEn,
          })
          .from(workers)
          .leftJoin(workerLifecycle, eq(workerLifecycle.workerId, workers.id))
          .leftJoin(companies, eq(workers.contractedCompanyId, companies.id))
          .where(and(...conditions))
          .orderBy(desc(workers.updatedAt)),

        db
          .select({
            workerId: workerDocuments.workerId,
            count: count(),
          })
          .from(workerDocuments)
          .groupBy(workerDocuments.workerId),
      ]);
      const docCountMap = new Map(docCounts.map((d) => [d.workerId, Number(d.count)]));

      const mapped = rows.map(r => ({
        ...r,
        lifecycle: r.lifecycle ? {
          status: r.lifecycle.status as typeof LIFECYCLE_STATUSES[number],
          contactedAt: r.lifecycle.contactedAt?.toISOString() || null,
          countdownDeadline: r.lifecycle.countdownDeadline?.toISOString() || null,
          stoppedAt: r.lifecycle.stoppedAt?.toISOString() || null,
          completedAt: r.lifecycle.completedAt?.toISOString() || null,
          finalDecisionAt: r.lifecycle.finalDecisionAt?.toISOString() || null,
          version: r.lifecycle.version,
        } : emptyLifecycle(),
        age: calculateAge(r.dateOfBirth),
        documentCount: docCountMap.get(r.id) ?? 0,
      }));
      const result = directoryLifecycleResults(mapped, stage, sort, direction);
      res.json(req.query.includeLifecycleCounts === '1' ? result : result.workers);
    } catch (err) {
      console.error('List workers error:', err);
      res.status(500).json({ error: 'Failed to load worker directory' });
    }
  });

  app.get('/api/workers/:id', requireAuth, requireRole('ADMIN', 'EMPLOYEE'), async (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const [workerRows, documents] = await Promise.all([
        db
          .select({
            worker: workers,
            contractedCompany: companies,
          })
          .from(workers)
          .leftJoin(companies, eq(workers.contractedCompanyId, companies.id))
          .where(eq(workers.id, id))
          .limit(1),

        hasEmployeePermission(req.currentUser, 'documents.manage') ? db
          .select()
          .from(workerDocuments)
          .where(eq(workerDocuments.workerId, id))
          .orderBy(desc(workerDocuments.createdAt)) : [],
      ]);

      if (workerRows.length === 0) {
        res.status(404).json({ error: 'Worker not found' });
        return;
      }

      res.json({
        worker: workerRows[0].worker,
        documents,
        contractedCompany: workerRows[0].contractedCompany ?? null,
      });
    } catch (err) {
      console.error('Fetch worker detail error:', err);
      res.status(500).json({ error: 'Failed to load worker details' });
    }
  });

  app.post('/api/workers', requireAuth, requireStaffPermission('workers.edit'), (req, res, next) => {
    workerRegistrationUpload(req, res, error => {
      if (!error) {
        next();
        return;
      }
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? 'Each image must be 12 MB or smaller.' : 'Could not read the worker registration uploads.',
      });
    });
  }, async (req: AuthRequest, res) => {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const passportImage = files?.passportImage?.[0];
    if (!passportImage) {
      res.status(400).json({ error: 'Upload an image of the passport information page.' });
      return;
    }

    const registrationId = req.body?.registrationId;
    if (registrationId !== undefined && (typeof registrationId !== 'string' ||
        !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(registrationId))) {
      res.status(400).json({ error: 'Invalid worker registration identifier.' });
      return;
    }
    const id = `wkr_${registrationId ?? crypto.randomUUID().slice(0, 10)}`;
    const actorId = req.currentUser!.id;
    const savedFiles: WorkerSaveFile[] = [];
    const findOwnRegistration = async () => {
      const [worker] = await db.select().from(workers)
        .where(and(eq(workers.id, id), eq(workers.registeredById, actorId))).limit(1);
      return worker;
    };

    try {
      let profile: unknown;
      try {
        profile = JSON.parse(req.body.profile);
      } catch {
        res.status(400).json({ error: 'Invalid worker registration details.' });
        return;
      }
      const parsed = workerInputSchema.safeParse({ ...(profile as object), status: 'DRAFT' });
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid worker payload' });
        return;
      }

      const data = parsed.data;
      if (registrationId) {
        const existing = await findOwnRegistration();
        if (existing) {
          res.json(existing);
          return;
        }
      }

      const passportNorm = data.passportNumber?.toUpperCase() || null;
      const passport = sharp(passportImage.buffer, { limitInputPixels: 25_000_000 });
      const [metadata, existingPassport] = await Promise.all([
        passport.metadata().catch(() => null),
        db.select({ id: workers.id }).from(workers).where(eq(workers.passportNumber, passportNorm || '')).limit(1),
      ]);
      if (!metadata?.format || !['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) > 1) {
        res.status(400).json({ error: 'Choose a valid JPG, PNG, or WebP image of the passport information page.' });
        return;
      }
      if (existingPassport.length > 0) {
        res.status(409).json({ error: `Passport number ${passportNorm} is already registered` });
        return;
      }

      const autoAr = localWorkerArabic(data);
      const passportName = path.parse(passportImage.originalname).name.slice(0, 240) || 'passport';
      const savePassport = async () => {
        const buffer = await passport.rotate().resize(2000, 2000, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 88 }).toBuffer().catch(() => {
            throw new LifecycleError('Choose a valid JPG, PNG, or WebP image of the passport information page.', 400);
          });
        const saved = await savePrivateDocumentFile(buffer, passportName + '.webp');
        savedFiles.push({ bucket: 'docs', filePath: saved.filePath });
        return saved;
      };
      const [passportResult, code, photos] = await Promise.allSettled([
        savePassport(), generateNextWorkerCode(), saveWorkerProfilePhotos(files, id, savedFiles),
      ]);
      if (passportResult.status === 'rejected') throw passportResult.reason;
      if (code.status === 'rejected') throw code.reason;
      if (photos.status === 'rejected') throw photos.reason;
      const savedPassport = passportResult.value;
      const workerCode = code.value;
      const worker: typeof workers.$inferInsert = {
        id,
        workerCode,
        status: data.status,
        fullNameEn: data.fullNameEn,
        fullNameAr: data.fullNameAr?.trim() || autoAr.fullNameAr,
        dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
        gender: data.gender,
        nationality: data.nationality,
        religion: data.religion,
        maritalStatus: data.maritalStatus,
        childrenCount: data.childrenCount,
        placeOfBirthEn: data.placeOfBirthEn || null,
        placeOfBirthAr: data.placeOfBirthAr?.trim() || autoAr.placeOfBirthAr || null,
        heightCm: data.heightCm ?? null,
        weightKg: data.weightKg ?? null,
        phoneNumber: data.phoneNumber || null,
        addressEn: data.addressEn || null,
        passportNumber: passportNorm,
        passportIssueDate: data.passportIssueDate ? new Date(data.passportIssueDate) : null,
        passportExpiryDate: data.passportExpiryDate ? new Date(data.passportExpiryDate) : null,
        borderNumber: data.borderNumber || null,
        iqamaNumber: data.iqamaNumber || null,
        agencyCode: data.agencyCode,
        occupationCode: data.occupationCode,
        expectedSalarySar: data.expectedSalarySar ?? null,
        educationCode: data.educationCode || null,
        experienceYears: data.experienceYears,
        previousCountries: data.previousCountries,
        arabicLevel: data.arabicLevel,
        englishLevel: data.englishLevel,
        skillsMatrix: data.skillsMatrix,
        notesEn: data.notesEn || null,
        notesAr: data.notesAr?.trim() || autoAr.notesAr || null,
        facePhotoPath: photos.value.facePhotoPath ?? null,
        fullBodyPhotoPath: photos.value.fullBodyPhotoPath ?? null,
        registeredById: actorId,
        updatedById: actorId,
      };

      const created = await db.transaction(async tx => {
        await tx.insert(workers).values(worker);
        await tx.insert(workerOperations).values({ workerId: id, updatedAt: new Date() });
        await tx.insert(workerDocuments).values({
          id: `doc_${crypto.randomUUID().slice(0, 10)}`,
          workerId: id,
          docType: 'PASSPORT_SCAN',
          fileName: savedPassport.safeOriginalName,
          filePath: savedPassport.filePath,
          expiryDate: worker.passportExpiryDate,
          uploadedById: actorId,
        });
        const [record] = await tx.select().from(workers).where(eq(workers.id, id)).limit(1);
        return record;
      });
      savedFiles.length = 0;

      queueAudit(actorId, 'WORKER_CREATED', 'Worker', id, {
        workerCode,
        status: created.status,
      });

      res.status(201).json(created);
    } catch (err) {
      await removeWorkerSaveFiles(savedFiles);
      if (registrationId) {
        const existing = await findOwnRegistration().catch(() => undefined);
        if (existing) {
          res.json(existing);
          return;
        }
      }
      if (err instanceof LifecycleError) { res.status(err.statusCode).json({ error: err.message }); return; }
      console.error('Create worker error:', err);
      res.status(500).json({ error: 'Failed to register worker' });
    }
  });

  app.put('/api/workers/:id', requireAuth, requireStaffPermission('workers.edit'), (req, res, next) => {
    if (!req.is('multipart/form-data')) { next(); return; }
    upload.fields([{ name: 'facePhoto', maxCount: 1 }, { name: 'fullBodyPhoto', maxCount: 1 }])(req, res, error => {
      if (error) res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Could not upload the worker photos.' });
      else next();
    });
  }, async (req: AuthRequest, res) => {
    const savedFiles: WorkerSaveFile[] = [];
    try {
      const id = String(req.params.id);
      const actorId = req.currentUser!.id;
      const [existing] = await db.select({
        fullNameEn: workers.fullNameEn, fullNameAr: workers.fullNameAr, passportNumber: workers.passportNumber,
        status: workers.status, archived: workerOperations.archived,
      }).from(workers).leftJoin(workerOperations, eq(workerOperations.workerId, workers.id)).where(eq(workers.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Worker not found' });
        return;
      }
      if (existing.archived) throw new LifecycleError('Archived workers are read-only.');

      let profile = req.body;
      if (req.is('multipart/form-data')) {
        try { profile = JSON.parse(req.body.profile); }
        catch { res.status(400).json({ error: 'Invalid worker details.' }); return; }
      }
      const parsed = workerInputSchema.safeParse({ ...profile, status: existing.status });
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid worker payload' });
        return;
      }
      const data = parsed.data;
      const passportNorm = data.passportNumber?.toUpperCase() || null;

      if (passportNorm !== existing.passportNumber) {
        const dup = await db
          .select({ id: workers.id })
          .from(workers)
          .where(and(eq(workers.passportNumber, passportNorm || ''), ne(workers.id, id)))
          .limit(1);
        if (dup.length > 0) {
          res.status(409).json({ error: `Passport number ${passportNorm} belongs to another worker` });
          return;
        }
      }

      let fullNameAr = data.fullNameAr?.trim() || '';
      let placeOfBirthAr = data.placeOfBirthAr?.trim() || '';
      let notesAr = data.notesAr?.trim() || '';

      const needsAutoTranslate =
        !fullNameAr ||
        Boolean(data.placeOfBirthEn?.trim() && !placeOfBirthAr) ||
        Boolean(data.notesEn?.trim() && !notesAr) ||
        (data.fullNameEn !== existing.fullNameEn && fullNameAr === (existing.fullNameAr ?? '').trim());

      if (needsAutoTranslate) {
        const autoAr = localWorkerArabic(data);
        if (!fullNameAr || (data.fullNameEn !== existing.fullNameEn && fullNameAr === (existing.fullNameAr ?? '').trim())) {
          fullNameAr = autoAr.fullNameAr;
        }
        if (!placeOfBirthAr) placeOfBirthAr = autoAr.placeOfBirthAr;
        if (!notesAr) notesAr = autoAr.notesAr;
      }

      const photos = await saveWorkerProfilePhotos(req.files as Record<string, Express.Multer.File[]> | undefined, id, savedFiles);
      const updated = await workerTransaction(async conn => {
        const { worker, operations } = await initializeWorker(conn, id);
        if (operations.archived) throw new LifecycleError('Archived workers are read-only.');
        const workerDb = drizzle(conn, { mode: 'default' });
        await workerDb.update(workers).set({
          ...photos,
          fullNameEn: data.fullNameEn,
          fullNameAr: fullNameAr || null,
          dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
          gender: data.gender,
          nationality: data.nationality,
          religion: data.religion,
          maritalStatus: data.maritalStatus,
          childrenCount: data.childrenCount,
          placeOfBirthEn: data.placeOfBirthEn || null,
          placeOfBirthAr: placeOfBirthAr || null,
          heightCm: data.heightCm ?? null,
          weightKg: data.weightKg ?? null,
          phoneNumber: data.phoneNumber || null,
          addressEn: data.addressEn || null,
          passportNumber: passportNorm,
          passportIssueDate: data.passportIssueDate ? new Date(data.passportIssueDate) : null,
          passportExpiryDate: data.passportExpiryDate ? new Date(data.passportExpiryDate) : null,
          borderNumber: data.borderNumber || null,
          iqamaNumber: data.iqamaNumber || null,
          agencyCode: data.agencyCode,
          occupationCode: data.occupationCode,
          expectedSalarySar: data.expectedSalarySar ?? null,
          educationCode: data.educationCode || null,
          experienceYears: data.experienceYears,
          previousCountries: data.previousCountries,
          arabicLevel: data.arabicLevel,
          englishLevel: data.englishLevel,
          skillsMatrix: data.skillsMatrix,
          notesEn: data.notesEn || null,
          notesAr: notesAr || null,
          updatedById: actorId,
          updatedAt: new Date(),
        }).where(eq(workers.id, id));
        const [record] = await workerDb.select().from(workers).where(eq(workers.id, id)).limit(1);
        const profile = workerProfile(record);
        let publishedSnapshot: string | null = null;
        if (operations.published && !operations.current_placement_id && !workerCoreMissing(profile).length) {
          const previous = decode(operations.approved_profile);
          const revision = await currentVideoRevision(id);
          const publishedProfile = { ...profile, status: 'PUBLISHED' };
          const refreshed = !revision || (previous?.videoRevision === revision && previous.videoSnapshot)
            ? { ...publishedProfile, videoRevision: revision, videoSnapshot: revision ? previous.videoSnapshot : null }
            : await snapshotVideo(publishedProfile, id);
          publishedSnapshot = JSON.stringify(refreshed);
        }
        await conn.query(
          'UPDATE worker_operations SET version=version+1,updated_at=UTC_TIMESTAMP(3),approved_profile=COALESCE(?,approved_profile) WHERE worker_id=?',
          [publishedSnapshot, id],
        );
        await recordWorkerEvent(conn, id, actorId, 'WORKER_CHANGE_STARTED', {
          method: req.method, path: '/', reason: req.body?.reason || null, before: workerProfile(worker),
        });
        return record;
      });
      savedFiles.length = 0;
      queueAudit(actorId, 'WORKER_UPDATED', 'Worker', id, {
        workerCode: updated.workerCode,
        status: updated.status,
      });

      res.json(updated);
    } catch (err) {
      await removeWorkerSaveFiles(savedFiles);
      if (err instanceof LifecycleError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('Update worker error:', err);
      res.status(500).json({ error: 'Failed to update worker' });
    }
  });

  app.post(
    '/api/workers/:id/photos',
    requireAuth,
    requireStaffPermission('workers.edit'),
    upload.fields([
      { name: 'facePhoto', maxCount: 1 },
      { name: 'fullBodyPhoto', maxCount: 1 },
    ]),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        const [existing] = await db.select().from(workers).where(eq(workers.id, id)).limit(1);
        if (!existing) {
          res.status(404).json({ error: 'Worker not found' });
          return;
        }

        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const [facePhotoPath, fullBodyPhotoPath] = await Promise.all([
          files?.facePhoto?.[0]
            ? saveOptimizedPhoto(files.facePhoto[0].buffer, 'face', id)
            : Promise.resolve(existing.facePhotoPath),
          files?.fullBodyPhoto?.[0]
            ? saveOptimizedPhoto(files.fullBodyPhoto[0].buffer, 'full', id)
            : Promise.resolve(existing.fullBodyPhotoPath),
        ]);

        await db
          .update(workers)
          .set({
            facePhotoPath,
            fullBodyPhotoPath,
            updatedById: req.currentUser!.id,
            updatedAt: new Date(),
          })
          .where(eq(workers.id, id));

        res.json({
          facePhotoPath,
          fullBodyPhotoPath,
        });
      } catch (err) {
        console.error('Worker photo upload error:', err);
        res.status(500).json({ error: 'Failed to optimize and save photographs' });
      }
    }
  );

  app.put('/api/worker-workspace/:id/passport-scan', requireAuth, requireStaffPermission('documents.manage'), requireWorkerAccess(), upload.single('file'),
    async (req: AuthRequest, res) => {
      const file = req.file;
      if (!file || !isSupportedDocument(file)) {
        res.status(400).json({ error: 'Upload a PDF, PNG, JPEG, or WebP passport scan (maximum 12 MB).' });
        return;
      }
      const workerId = String(req.params.id);
      const actorId = req.currentUser!.id;
      let savedPath: string | undefined;
      try {
        await workerTransaction(async conn => {
          const { operations } = await initializeWorker(conn, workerId);
          if (operations.archived) throw new LifecycleError('Archived workers are read-only.');
          const saved = await savePrivateDocumentFile(file.buffer, file.originalname);
          savedPath = saved.filePath;
          const [previous] = await conn.query<RowDataPacket[]>(
            "SELECT * FROM worker_documents WHERE worker_id=? AND doc_type='PASSPORT_SCAN' FOR UPDATE", [workerId],
          );
          for (const document of previous) {
            await conn.query('INSERT INTO worker_document_versions VALUES (?,?,?,?,UTC_TIMESTAMP(3))',
              [crypto.randomUUID(), workerId, JSON.stringify(document), actorId]);
          }
          if (previous.length) {
            await conn.query("DELETE FROM worker_documents WHERE worker_id=? AND doc_type='PASSPORT_SCAN'", [workerId]);
          }
          const documentId = crypto.randomUUID();
          await conn.query(
            "INSERT INTO worker_documents (id,worker_id,doc_type,file_name,file_path,uploaded_by_id) VALUES (?,?,'PASSPORT_SCAN',?,?,?)",
            [documentId, workerId, saved.safeOriginalName, saved.filePath, actorId],
          );
          await conn.query('UPDATE worker_operations SET version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE worker_id=?', [workerId]);
          await recordWorkerEvent(conn, workerId, actorId, 'PASSPORT_SCAN_SAVED', { documentId });
        });
        res.status(204).end();
      } catch (error) {
        if (savedPath) {
          // Keep files referenced by a commit whose acknowledgement was lost.
          try {
            const [[reference]] = await pool.query<RowDataPacket[]>(`
              SELECT EXISTS (SELECT 1 FROM worker_documents WHERE file_path=?) OR EXISTS
                (SELECT 1 FROM worker_document_versions WHERE worker_id=?
                  AND JSON_UNQUOTE(JSON_EXTRACT(document,'$.file_path'))=?) AS in_use`,
              [savedPath, workerId, savedPath],
            );
            const storedFile = resolvePrivateFilePath('docs', path.basename(savedPath));
            if (!reference.in_use && storedFile) await fs.promises.rm(storedFile, { force: true });
          } catch (cleanupError) {
            console.error('Failed to check passport scan storage after upload failure:', cleanupError);
          }
        }
        if (error instanceof LifecycleError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Passport scan upload error:', error);
        res.status(500).json({ error: 'Failed to save the passport scan.' });
      }
    },
  );

  app.post(
    '/api/workers/:id/documents',
    requireAuth,
    requireStaffPermission('documents.manage'),
    upload.single('file'),
    async (req: AuthRequest, res) => {
      try {
        const workerId = String(req.params.id);
        if (!req.file) {
          res.status(400).json({ error: 'Document file is required' });
          return;
        }
        const docType = String(req.body?.docType || 'OTHER');
        const expiryDateStr = req.body?.expiryDate ? String(req.body.expiryDate) : null;
        if (!['PASSPORT_SCAN','GAMCA_MEDICAL','POLICE_CLEARANCE','NID','BMET_CARD','OTHER'].includes(docType)) { res.status(400).json({error:'Select a supported document type.'});return; }
        if (expiryDateStr && !Number.isFinite(Date.parse(expiryDateStr))) { res.status(400).json({error:'Enter a valid document expiry date.'});return; }
        if(!isSupportedDocument(req.file)){res.status(400).json({error:'Upload a PDF, PNG, JPEG, or WebP document (maximum 12 MB).'});return;}


        const saved = await savePrivateDocumentFile(req.file.buffer, req.file.originalname);
        const docId = `doc_${crypto.randomUUID().slice(0, 10)}`;
        await db.insert(workerDocuments).values({
          id: docId,
          workerId,
          docType,
          fileName: saved.safeOriginalName,
          filePath: saved.filePath,
          expiryDate: expiryDateStr ? new Date(expiryDateStr) : null,
          uploadedById: req.currentUser!.id,
        });

        const [doc] = await db
          .select()
          .from(workerDocuments)
          .where(eq(workerDocuments.id, docId))
          .limit(1);

        queueAudit(req.currentUser!.id, 'DOCUMENT_UPLOADED', 'WorkerDocument', doc.id, {
          workerId,
          docType,
        });

        res.status(201).json(doc);
      } catch (err) {
        console.error('Document upload error:', err);
        res.status(500).json({ error: 'Failed to store compliance document' });
      }
    }
  );

  app.delete(
    '/api/workers/:id/documents/:docId',
    requireAuth,
    requireStaffPermission('documents.manage'),
    async (req: AuthRequest, res) => {
      try {
        const workerId = String(req.params.id);
        const docId = String(req.params.docId);
        await db
          .delete(workerDocuments)
          .where(and(eq(workerDocuments.id, docId), eq(workerDocuments.workerId, workerId)));
        res.json({ ok: true });
      } catch (err) {
        console.error('Delete document error:', err);
        res.status(500).json({ error: 'Failed to remove document' });
      }
    }
  );

  app.post(
    '/api/workers/:id/status',
    requireAuth,
    requireRole('ADMIN', 'EMPLOYEE'),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        const status = workerStatusChangeSchema.safeParse(req.body?.status);
        if (!status.success) {
          res.status(400).json({ error: 'Invalid target status' });
          return;
        }
        const nextStatus = status.data;
        const [existing] = await db.select().from(workers).where(eq(workers.id, id)).limit(1);
        if (!existing) {
          res.status(404).json({ error: 'Worker not found' });
          return;
        }
        if (nextStatus === 'PUBLISHED' && (!existing.facePhotoPath || !existing.fullBodyPhotoPath)) {
          res.status(400).json({
            error: 'Both Face Photo and Full-Body Photo are mandatory before publishing to agents',
          });
          return;
        }

        await db
          .update(workers)
          .set({
            status: nextStatus,
            updatedById: req.currentUser!.id,
            updatedAt: new Date(),
          })
          .where(eq(workers.id, id));

        const [updated] = await db.select().from(workers).where(eq(workers.id, id)).limit(1);

        queueAudit(req.currentUser!.id, `WORKER_${nextStatus}`, 'Worker', id, {
          workerCode: updated.workerCode,
        });

        res.json(updated);
      } catch (err) {
        console.error('Status update error:', err);
        res.status(500).json({ error: 'Failed to update worker status' });
      }
    }
  );

  app.post(
    '/api/workers/:id/contract',
    requireAuth,
    requireRole('ADMIN', 'EMPLOYEE'),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        const parsed = contractWorkerSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid contract payload' });
          return;
        }

        const [existing] = await db.select().from(workers).where(eq(workers.id, id)).limit(1);
        if (!existing) {
          res.status(404).json({ error: 'Worker not found' });
          return;
        }

        const [company] = await db
          .select()
          .from(companies)
          .where(eq(companies.id, parsed.data.contractedCompanyId))
          .limit(1);
        if (!company) {
          res.status(400).json({ error: 'Selected hiring company not found' });
          return;
        }

        await db
          .update(workers)
          .set({
            status: 'CONTRACTED',
            contractedCompanyId: company.id,
            contractedAt: new Date(parsed.data.contractedAt),
            contractedNotes: parsed.data.contractedNotes || null,
            updatedById: req.currentUser!.id,
            updatedAt: new Date(),
          })
          .where(eq(workers.id, id));

        const [updated] = await db.select().from(workers).where(eq(workers.id, id)).limit(1);

        queueAudit(req.currentUser!.id, 'WORKER_CONTRACTED', 'Worker', id, {
          workerCode: updated.workerCode,
          contractedCompanyId: company.id,
        });

        res.json(updated);
      } catch (err) {
        console.error('Contract worker error:', err);
        res.status(500).json({ error: 'Failed to mark worker as contracted' });
      }
    }
  );

  // ── COMPANY CANDIDATE PORTAL & CV ENGINE ─────────────────────────────────────
  app.get('/api/agent/overview', requireAuth, requireRole('COMPANY'), async (req: AuthRequest, res) => {
    try {
      const agentId = req.currentUser!.id;
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const [publishedByOcc, recentDownloads, customerGroups, shareCountRows, downloadCountRows, recentlyAddedRows] = await Promise.all([
        db
          .select({
            occupationCode: workers.occupationCode,
            count: count(),
          })
          .from(workers)
          .where(eq(workers.status, 'PUBLISHED'))
          .groupBy(workers.occupationCode),

        db
          .select({
            id: cvDownloadLogs.id,
            language: cvDownloadLogs.language,
            format: cvDownloadLogs.format,
            downloadedAt: cvDownloadLogs.downloadedAt,
            workerId: workers.id,
            workerCode: workers.workerCode,
            fullNameEn: workers.fullNameEn,
            occupationCode: workers.occupationCode,
          })
          .from(cvDownloadLogs)
          .innerJoin(workers, eq(cvDownloadLogs.workerId, workers.id))
          .where(eq(cvDownloadLogs.agentId, agentId))
          .orderBy(desc(cvDownloadLogs.downloadedAt))
          .limit(8),

        db
          .select({
            whatsappStatus: agentCustomers.whatsappStatus,
            count: count(),
          })
          .from(agentCustomers)
          .where(eq(agentCustomers.agentId, agentId))
          .groupBy(agentCustomers.whatsappStatus),

        db
          .select({ value: count() })
          .from(cvShareLogs)
          .where(and(eq(cvShareLogs.agentId, agentId), eq(cvShareLogs.status, 'SENT'))),
        db.select({ value: count() })
          .from(cvDownloadLogs)
          .where(eq(cvDownloadLogs.agentId, agentId)),
        db.select({ value: count() })
          .from(workers)
          .where(and(eq(workers.status, 'PUBLISHED'), gte(workers.createdAt, sevenDaysAgo))),
      ]);

      let publishedCount = 0;
      const byOccupation: Record<string, number> = {};
      for (const row of publishedByOcc) {
        const cnt = Number(row.count);
        publishedCount += cnt;
        byOccupation[row.occupationCode || 'UNSPECIFIED'] = cnt;
      }

      let customerCount = 0;
      let verifiedCustomerCount = 0;
      for (const row of customerGroups) {
        const cnt = Number(row.count);
        customerCount += cnt;
        if (row.whatsappStatus === 'VERIFIED') {
          verifiedCustomerCount += cnt;
        }
      }

      res.json({
        publishedCount,
        totalDownloads: Number(downloadCountRows[0]?.value ?? 0),
        recentlyAddedCount: Number(recentlyAddedRows[0]?.value ?? 0),
        byOccupation,
        recentDownloads,
        customerCount,
        verifiedCustomerCount,
        whatsappSentCount: Number(shareCountRows[0]?.value ?? 0),
      });
    } catch (err) {
      console.error('Agent overview error:', err);
      res.status(500).json({ error: 'Failed to load agent dashboard' });
    }
  });

  app.get(
    '/api/candidates',
    requireAuth,
    requireStaffPermission('cv.export_send'),
    async (req: AuthRequest, res) => {
      try {
        const searchRaw = String(req.query.search || '').trim();
        const search = searchRaw.toLowerCase();
        const occupation = String(req.query.occupation || '').trim();
        const nationality = String(req.query.nationality || '').trim();
        const education = String(req.query.education || '').trim();
        const religion = String(req.query.religion || '').trim();
        const maritalStatus = String(req.query.maritalStatus || '').trim();
        const gender = String(req.query.gender || '').trim();
        const arabicLevel = String(req.query.arabicLevel || '').trim();
        const englishLevel = String(req.query.englishLevel || '').trim();
        const skill = String(req.query.skill || '').trim();
        const minAge = req.query.minAge ? Number(req.query.minAge) : null;
        const maxAge = req.query.maxAge ? Number(req.query.maxAge) : null;
        const minExp = req.query.minExp ? Number(req.query.minExp) : null;

        // The candidate list contains available profiles. Staff can still open a direct CV.
        const conditions: ReturnType<typeof eq>[] = [activeWorkerFilter, eq(workers.status, 'PUBLISHED')];
        const owner = employeeWorkerOwner(req.currentUser);
        if (owner) conditions.push(eq(workers.registeredById, owner));
        if (occupation) conditions.push(eq(workers.occupationCode, occupation));
        if (nationality) conditions.push(like(workers.nationality, '%' + nationality + '%'));
        if (education) conditions.push(eq(workers.educationCode, education));
        if (religion) conditions.push(eq(workers.religion, religion));
        if (maritalStatus) conditions.push(eq(workers.maritalStatus, maritalStatus));
        if (gender) conditions.push(eq(workers.gender, gender));
        if (arabicLevel) conditions.push(eq(workers.arabicLevel, arabicLevel));
        if (englishLevel) conditions.push(eq(workers.englishLevel, englishLevel));
        if (minExp !== null && !Number.isNaN(minExp) && minExp > 0) {
          conditions.push(gte(workers.experienceYears, minExp));
        }
        if (searchRaw) {
          const pattern = `%${searchRaw}%`;
          conditions.push(
            or(like(workers.fullNameEn, pattern), like(workers.workerCode, pattern))!
          );
        }

        const now = new Date();
        if (minAge !== null && !Number.isNaN(minAge) && minAge > 0) {
          const maxDob = new Date(Date.UTC(now.getUTCFullYear() - minAge, now.getUTCMonth(), now.getUTCDate() + 1));
          conditions.push(lte(workers.dateOfBirth, maxDob));
        }
        if (maxAge !== null && !Number.isNaN(maxAge) && maxAge > 0) {
          const minDob = new Date(
            Date.UTC(now.getUTCFullYear() - maxAge - 1, now.getUTCMonth(), now.getUTCDate() - 1)
          );
          conditions.push(gte(workers.dateOfBirth, minDob));
        }

        const page = req.query.page === undefined ? null : Math.max(1, Math.min(100000, Number.parseInt(String(req.query.page), 10) || 1));
        const pageSize = 25;
        if (page && minAge && minAge > 0) conditions.push(sql`TIMESTAMPDIFF(YEAR,${workers.dateOfBirth},UTC_DATE())>=${minAge}`);
        if (page && maxAge && maxAge > 0) conditions.push(sql`TIMESTAMPDIFF(YEAR,${workers.dateOfBirth},UTC_DATE())<=${maxAge}`);
        if (page && skill) conditions.push(sql`JSON_UNQUOTE(JSON_EXTRACT(${workers.skillsMatrix}, ${'$.' + JSON.stringify(skill)}))='YES'`);
        const list = db
          .select({
            id: workers.id,
            workerCode: workers.workerCode,
            status: workers.status,
            fullNameEn: workers.fullNameEn,
            fullNameAr: workers.fullNameAr,
            dateOfBirth: workers.dateOfBirth,
            gender: workers.gender,
            nationality: workers.nationality,
            religion: workers.religion,
            maritalStatus: workers.maritalStatus,
            childrenCount: workers.childrenCount,
            placeOfBirthEn: workers.placeOfBirthEn,
            placeOfBirthAr: workers.placeOfBirthAr,
            heightCm: workers.heightCm,
            weightKg: workers.weightKg,
            occupationCode: workers.occupationCode,
            expectedSalarySar: workers.expectedSalarySar,
            educationCode: workers.educationCode,
            experienceYears: workers.experienceYears,
            previousCountries: workers.previousCountries,
            arabicLevel: workers.arabicLevel,
            englishLevel: workers.englishLevel,
            skillsMatrix: workers.skillsMatrix,
            facePhotoPath: workers.facePhotoPath,
            fullBodyPhotoPath: workers.fullBodyPhotoPath,
            updatedAt: workers.updatedAt,
          })
          .from(workers)
          .where(and(...conditions))
          .orderBy(desc(workers.updatedAt), workers.id);
        const [rows, counts] = await Promise.all([
          page ? list.limit(pageSize).offset((page - 1) * pageSize) : list,
          page ? db.select({ total: count() }).from(workers).where(and(...conditions)) : [],
        ]);

        const enriched = rows
          .map((r) => ({ ...r, age: calculateAge(r.dateOfBirth) }))
          .filter((r) => {
            if (
              search &&
              !r.fullNameEn.toLowerCase().includes(search) &&
              !r.workerCode.toLowerCase().includes(search)
            ) {
              return false;
            }
            if (minAge !== null && !Number.isNaN(minAge) && r.age < minAge) return false;
            if (maxAge !== null && !Number.isNaN(maxAge) && r.age > maxAge) return false;
            if (skill && r.skillsMatrix[skill as keyof typeof r.skillsMatrix] !== 'YES') {
              return false;
            }
            return true;
          });

        res.json(page ? { candidates: enriched, total: Number(counts[0].total), page, pageSize } : enriched);
      } catch (err) {
        console.error('Candidates list error:', err);
        res.status(500).json({ error: 'Failed to load published candidates' });
      }
    }
  );

  app.get(
    '/api/candidates/:id',
    requireAuth,
    requireStaffPermission('cv.export_send'),
    requireWorkerAccess(),
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id);
        const requestedComp =
          req.currentUser!.role !== 'COMPANY' && typeof req.query.companyId === 'string'
            ? req.query.companyId
            : null;
        const knownCompanyId =
          req.currentUser!.role === 'COMPANY' ? req.currentUser!.companyId : requestedComp;

        const staffView = req.currentUser!.role !== 'COMPANY';
        const [workerRows, companyBundle, passportCopies] = await Promise.all([
          db.select().from(workers).where(eq(workers.id, id)).limit(1),
          knownCompanyId
            ? getCompanyWithTemplate(knownCompanyId)
            : db
                .select({
                  company: companies,
                  template: companyCvTemplates,
                })
                .from(companies)
                .leftJoin(companyCvTemplates, eq(companies.id, companyCvTemplates.companyId))
                .limit(1)
                .then((rows) => ({
                  company: rows[0]?.company ?? null,
                  template: rows[0]?.template ?? null,
                })),
          staffView && hasEmployeePermission(req.currentUser, 'documents.manage')
            ? db.select({ path: workerDocuments.filePath }).from(workerDocuments)
                .where(and(eq(workerDocuments.workerId, id), eq(workerDocuments.docType, 'PASSPORT_SCAN')))
                .orderBy(desc(workerDocuments.createdAt), desc(workerDocuments.id))
            : Promise.resolve([]),
        ]);

        const worker = workerRows[0];
        if (!worker) {
          res.status(404).json({ error: 'Candidate not found' });
          return;
        }


        const { company, template } = companyBundle;

        const [hiringCompany] = worker.contractedCompanyId
          ? await db.select({ name: companies.nameEn }).from(companies).where(eq(companies.id, worker.contractedCompanyId)).limit(1)
          : [];
        // Strip internal-only phone/address from COMPANY responses
        const safeWorker = {
          contractedCompanyId: worker.contractedCompanyId,
          contractedCompanyName: hiringCompany?.name || null,
          id: worker.id,
          workerCode: worker.workerCode,
          status: worker.status,
          fullNameEn: worker.fullNameEn,
          fullNameAr: worker.fullNameAr,
          dateOfBirth: worker.dateOfBirth,
          age: calculateAge(worker.dateOfBirth),
          gender: worker.gender,
          nationality: worker.nationality,
          religion: worker.religion,
          maritalStatus: worker.maritalStatus,
          childrenCount: worker.childrenCount,
          placeOfBirthEn: worker.placeOfBirthEn,
          placeOfBirthAr: worker.placeOfBirthAr,
          heightCm: worker.heightCm,
          weightKg: worker.weightKg,
          passportNumber: worker.passportNumber,
          passportIssueDate: worker.passportIssueDate,
          passportExpiryDate: worker.passportExpiryDate,
          borderNumber: worker.borderNumber,
          iqamaNumber: worker.iqamaNumber,
          agencyCode: worker.agencyCode,
          occupationCode: worker.occupationCode,
          expectedSalarySar: worker.expectedSalarySar,
          educationCode: worker.educationCode,
          experienceYears: worker.experienceYears,
          previousCountries: worker.previousCountries,
          arabicLevel: worker.arabicLevel,
          englishLevel: worker.englishLevel,
          skillsMatrix: worker.skillsMatrix,
          notesEn: worker.notesEn,
          notesAr: worker.notesAr,
          facePhotoPath: worker.facePhotoPath,
          fullBodyPhotoPath: worker.fullBodyPhotoPath,
          ...(staffView && {
            passportCopyPath: passportCopies.find(copy => /\.(?:jpe?g|png|webp)$/i.test(copy.path))?.path ?? null,
          }),
        };

        if (staffView) res.setHeader('Cache-Control', 'private, no-store');
        res.json({ candidate: safeWorker, company, template });
      } catch (err) {
        console.error('Candidate detail error:', err);
        res.status(500).json({ error: 'Failed to load candidate profile' });
      }
    }
  );

  app.post(
    '/api/cv/log',
    requireAuth,
    requireRole('COMPANY', 'ADMIN', 'EMPLOYEE'),
    requirePermissionForEmployee('cv.export_send'),
    requireWorkerAccess(req => req.body?.workerId),
    async (req: AuthRequest, res) => {
      try {
        const parsed = cvLogSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid CV log payload' });
          return;
        }
        const companyId =
          req.currentUser!.companyId ||
          parsed.data.companyId ||
          (await db.select({ id: companies.id }).from(companies).limit(1))[0]?.id;
        if (!companyId) {
          res.status(400).json({ error: 'Company context required for CV log' });
          return;
        }

        const logId = `cvlog_${crypto.randomUUID().slice(0, 10)}`;
        await db.insert(cvDownloadLogs).values({
          id: logId,
          workerId: parsed.data.workerId,
          agentId: req.currentUser!.id,
          companyId,
          language: parsed.data.language,
          format: parsed.data.format,
        });

        const [log] = await db
          .select()
          .from(cvDownloadLogs)
          .where(eq(cvDownloadLogs.id, logId))
          .limit(1);

        queueAudit(req.currentUser!.id, 'CV_DOWNLOADED', 'Worker', parsed.data.workerId, {
          language: parsed.data.language,
          format: parsed.data.format,
          companyId,
        });

        res.status(201).json(log);
      } catch (err) {
        console.error('CV log error:', err);
        res.status(500).json({ error: 'Failed to record CV download' });
      }
    }
  );

  // ── PRIVATE COMPANY & SHARED STAFF CUSTOMER DIRECTORY + WHATSAPP CV SHARING ─
  const getWhatsappScopeAgentIds = (user: AuthenticatedUser) =>
    resolveWhatsappCustomerAgentIds(user, async () => {
      const rows = await db
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.role, ['ADMIN', 'EMPLOYEE']));
      return rows.map((r) => r.id);
    });

  app.get('/api/whatsapp/status', requireAuth, requireRole('COMPANY', 'ADMIN', 'EMPLOYEE'), (_req, res) => {
    res.json(getCentralGatewayStatus());
  });

  app.get('/api/whatsapp/recipients', requireAuth, requireStaffPermission('cv.export_send'), async (req: AuthRequest, res) => {
    try {
      const allowedAgentIds = await getWhatsappScopeAgentIds(req.currentUser!);
      const recipients = await db.select({
        id: agentCustomers.id, fullName: agentCustomers.fullName, countryCode: agentCustomers.countryCode,
        phoneNumber: agentCustomers.phoneNumber, whatsappStatus: agentCustomers.whatsappStatus,
      }).from(agentCustomers).where(inArray(agentCustomers.agentId, allowedAgentIds)).orderBy(desc(agentCustomers.updatedAt));
      res.json({ gateway: getCentralGatewayStatus(), customers: recipients });
    } catch (error) {
      console.error('List WhatsApp recipients error:', error);
      res.status(500).json({ error: 'Failed to load eligible recipients' });
    }
  });

  app.get(
    '/api/whatsapp/customers',
    requireAuth,
    requireRole('COMPANY', 'ADMIN', 'EMPLOYEE'),
    requirePermissionForEmployee('customers.manage'),
    async (req: AuthRequest, res) => {
      try {
        const allowedAgentIds = await getWhatsappScopeAgentIds(req.currentUser!);
        const owner = employeeWorkerOwner(req.currentUser);
        const [customers, logs] = await Promise.all([
          db
            .select()
            .from(agentCustomers)
            .where(inArray(agentCustomers.agentId, allowedAgentIds))
            .orderBy(desc(agentCustomers.updatedAt)),

          db
            .select({
              id: cvShareLogs.id,
              agentId: cvShareLogs.agentId,
              customerId: cvShareLogs.customerId,
              workerId: cvShareLogs.workerId,
              language: cvShareLogs.language,
              format: cvShareLogs.format,
              status: cvShareLogs.status,
              errorMsg: cvShareLogs.errorMsg,
              sentAt: cvShareLogs.sentAt,
              workerCode: workers.workerCode,
              workerNameEn: workers.fullNameEn,
              workerNameAr: workers.fullNameAr,
              occupationCode: workers.occupationCode,
            })
            .from(cvShareLogs)
            .innerJoin(workers, eq(cvShareLogs.workerId, workers.id))
            .where(and(inArray(cvShareLogs.agentId, allowedAgentIds), owner ? eq(workers.registeredById, owner) : undefined))
            .orderBy(desc(cvShareLogs.sentAt)),
        ]);

        const logsByCustomer = new Map<string, typeof logs>();
        for (const row of logs) {
          const arr = logsByCustomer.get(row.customerId) ?? [];
          arr.push(row);
          logsByCustomer.set(row.customerId, arr);
        }

        res.json({
          gateway: getCentralGatewayStatus(),
          customers: customers.map((c) => ({
            ...c,
            shareLogs: logsByCustomer.get(c.id) ?? [],
          })),
        });
      } catch (err) {
        console.error('List WhatsApp customers error:', err);
        res.status(500).json({ error: 'Failed to load householder directory' });
      }
    }
  );

  app.post(
    '/api/whatsapp/customers',
    requireAuth,
    requireRole('COMPANY', 'ADMIN', 'EMPLOYEE'),
    requirePermissionForEmployee('customers.manage'),
    async (req: AuthRequest, res) => {
      try {
        const agentId = req.currentUser!.id;
        const allowedAgentIds = await getWhatsappScopeAgentIds(req.currentUser!);
        const parsed = createAgentCustomerSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: parsed.error.issues[0]?.message || 'Invalid customer details',
          });
          return;
        }

        let normalizedPhone: string;
        try {
          normalizedPhone = normalizeWhatsAppPhone(
            parsed.data.countryCode,
            parsed.data.phoneNumber
          );
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : 'Invalid phone number',
          });
          return;
        }

        const existing = await db
          .select({ id: agentCustomers.id })
          .from(agentCustomers)
          .where(
            and(
              inArray(agentCustomers.agentId, allowedAgentIds),
              eq(agentCustomers.phoneNumber, normalizedPhone)
            )
          )
          .limit(1);

        if (existing.length > 0) {
          res.status(409).json({
            error: `Phone number +${normalizedPhone} is already saved in ${
              isStaffRole(req.currentUser!.role) ? 'the staff' : 'your'
            } customer directory`,
          });
          return;
        }

        let whatsappStatus: WhatsAppVerificationStatus = 'UNVERIFIED';
        let whatsappJid: string | null = null;
        let gatewayWarning: string | null = null;

        try {
          const gateway = getCentralGatewayStatus();
          if (gateway.provider !== 'cloud' || gateway.canVerifyNumbers) {
            const check = await verifyNumberOnCentralWhatsApp(normalizedPhone);
            whatsappStatus = check.isRegistered ? 'VERIFIED' : 'NOT_REGISTERED';
            whatsappJid = check.isRegistered ? check.jid : null;
          }
        } catch (err) {
          whatsappStatus = 'UNVERIFIED';
          whatsappJid = null;
          gatewayWarning =
            err instanceof GatewayNotConfiguredError
              ? err.message
              : err instanceof Error
                ? `WhatsApp check deferred (${err.message}). You can click Re-verify once the gateway is online.`
                : 'Central WhatsApp gateway could not be reached right now.';
        }

        const id = `cust_${crypto.randomUUID().slice(0, 12)}`;
        await db.insert(agentCustomers).values({
          id,
          agentId,
          fullName: parsed.data.fullName,
          countryCode: parsed.data.countryCode,
          phoneNumber: normalizedPhone,
          whatsappJid,
          whatsappStatus,
          notes: parsed.data.notes || null,
        });

        const [created] = await db
          .select()
          .from(agentCustomers)
          .where(eq(agentCustomers.id, id))
          .limit(1);

        queueAudit(agentId, 'COMPANY_CUSTOMER_CREATED', 'AgentCustomer', id, {
          phoneNumber: normalizedPhone,
          whatsappStatus,
        });

        res.status(201).json({
          customer: {
            ...created,
            shareLogs: [],
          },
          whatsappStatus,
          gatewayWarning,
        });
      } catch (err) {
        console.error('Create WhatsApp customer error:', err);
        res.status(500).json({ error: 'Failed to save customer' });
      }
    }
  );

  app.post(
    '/api/whatsapp/customers/:id/verify',
    requireAuth,
    requireRole('COMPANY', 'ADMIN', 'EMPLOYEE'),
    requirePermissionForEmployee('customers.manage'),
    async (req: AuthRequest, res) => {
      try {
        const agentId = req.currentUser!.id;
        const allowedAgentIds = await getWhatsappScopeAgentIds(req.currentUser!);
        const id = String(req.params.id);

        const [customer] = await db
          .select()
          .from(agentCustomers)
          .where(and(eq(agentCustomers.id, id), inArray(agentCustomers.agentId, allowedAgentIds)))
          .limit(1);

        if (!customer) {
          res.status(404).json({ error: 'Customer not found in your directory' });
          return;
        }

        const gateway = getCentralGatewayStatus();
        if (gateway.provider === 'cloud' && !gateway.canVerifyNumbers) {
          res.status(409).json({ error: 'Meta Cloud API does not provide a recipient number lookup.' });
          return;
        }

        let check: { isRegistered: boolean; jid: string | null };
        try {
          check = await verifyNumberOnCentralWhatsApp(customer.phoneNumber);
        } catch (err) {
          if (err instanceof GatewayNotConfiguredError) {
            res.status(500).json({ error: err.message });
            return;
          }
          res.status(502).json({
            error:
              err instanceof Error
                ? `WhatsApp gateway verification failed: ${err.message}`
                : 'Unable to reach central WhatsApp gateway',
          });
          return;
        }

        const nextStatus: WhatsAppVerificationStatus = check.isRegistered
          ? 'VERIFIED'
          : 'NOT_REGISTERED';
        const nextJid = check.isRegistered ? check.jid : null;

        await db
          .update(agentCustomers)
          .set({
            whatsappStatus: nextStatus,
            whatsappJid: nextJid,
            updatedAt: new Date(),
          })
          .where(eq(agentCustomers.id, id));

        const [updated] = await db
          .select()
          .from(agentCustomers)
          .where(eq(agentCustomers.id, id))
          .limit(1);

        queueAudit(agentId, 'COMPANY_CUSTOMER_VERIFIED', 'AgentCustomer', id, {
          whatsappStatus: nextStatus,
        });

        res.json({ customer: updated });
      } catch (err) {
        console.error('Re-verify WhatsApp customer error:', err);
        res.status(500).json({ error: 'Failed to re-verify WhatsApp number' });
      }
    }
  );

  app.delete(
    '/api/whatsapp/customers/:id',
    requireAuth,
    requireRole('COMPANY', 'ADMIN', 'EMPLOYEE'),
    requirePermissionForEmployee('customers.manage'),
    async (req: AuthRequest, res) => {
      try {
        const agentId = req.currentUser!.id;
        const allowedAgentIds = await getWhatsappScopeAgentIds(req.currentUser!);
        const id = String(req.params.id);

        const [existing] = await db
          .select({ id: agentCustomers.id })
          .from(agentCustomers)
          .where(and(eq(agentCustomers.id, id), inArray(agentCustomers.agentId, allowedAgentIds)))
          .limit(1);

        if (!existing) {
          res.status(404).json({ error: 'Customer not found in your directory' });
          return;
        }

        await db
          .delete(agentCustomers)
          .where(eq(agentCustomers.id, id));

        queueAudit(agentId, 'COMPANY_CUSTOMER_DELETED', 'AgentCustomer', id);
        res.json({ ok: true });
      } catch (err) {
        console.error('Delete WhatsApp customer error:', err);
        res.status(500).json({ error: 'Failed to delete customer' });
      }
    }
  );

  app.post(
    '/api/whatsapp/send-cv',
    requireAuth,
    requireRole('COMPANY', 'ADMIN', 'EMPLOYEE'),
    requirePermissionForEmployee('cv.export_send'),
    requireWorkerAccess(req => req.body?.workerId),
    async (req: AuthRequest, res) => {
      try {
        const agentId = req.currentUser!.id;
        const allowedAgentIds = await getWhatsappScopeAgentIds(req.currentUser!);
        const gateway = getCentralGatewayStatus();
        if (!gateway.configured) {
          res.status(503).json({
            error:
              'Central automated WhatsApp gateway is not connected yet. Use Direct WhatsApp Share to download the CV and open WhatsApp.',
          });
          return;
        }

        const parsed = sendCvWhatsAppSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({
            error: parsed.error.issues[0]?.message || 'Invalid WhatsApp CV dispatch payload',
          });
          return;
        }

        const data = parsed.data;
        if (!gateway.automatedFormats.includes(data.format)) {
          res.status(400).json({ error: `Automated ${data.format} delivery is unavailable. Use Direct WhatsApp Share for this format.` });
          return;
        }
        if (gateway.provider === 'cloud' && !data.recipientOptInConfirmed) {
          res.status(400).json({ error: 'Confirm that the selected recipients agreed to receive WhatsApp messages.' });
          return;
        }
        const uniqueCustomerIds = Array.from(new Set(data.customerIds));
        const targetCompanyId = isStaffRole(req.currentUser!.role)
          ? data.companyId || null
          : req.currentUser!.companyId;

        const [workerRows, recipients, compRows] = await Promise.all([
          db
            .select({
              id: workers.id,
              workerCode: workers.workerCode,
              fullNameEn: workers.fullNameEn,
              fullNameAr: workers.fullNameAr,
              status: workers.status,
            })
            .from(workers)
            .where(eq(workers.id, data.workerId))
            .limit(1),

          db
            .select()
            .from(agentCustomers)
            .where(
              and(
                inArray(agentCustomers.agentId, allowedAgentIds),
                inArray(agentCustomers.id, uniqueCustomerIds)
              )
            ),

          targetCompanyId
            ? db
                .select({ nameEn: companies.nameEn })
                .from(companies)
                .where(eq(companies.id, targetCompanyId))
                .limit(1)
            : isStaffRole(req.currentUser!.role)
              ? db.select({ nameEn: companies.nameEn }).from(companies).where(eq(companies.isActive, true)).limit(1)
              : Promise.resolve([]),
        ]);

        const worker = workerRows[0];
        if (!worker || worker.status !== 'PUBLISHED') {
          res.status(404).json({ error: 'Published candidate not found' });
          return;
        }

        if (recipients.length !== uniqueCustomerIds.length) {
          res.status(403).json({
            error: 'One or more selected recipients do not belong to your customer directory',
          });
          return;
        }

        const requiresVerification = gateway.provider === 'gateway';
        const blockedRecipients = recipients.filter(r => !canReceiveWhatsAppCv(r.whatsappStatus, requiresVerification));
        if (blockedRecipients.length > 0) {
          res.status(400).json({
            error: (requiresVerification ? 'Only WhatsApp-verified householders can receive CVs. Unverified: '
              : 'These saved numbers are marked as unavailable on WhatsApp: ')
              + blockedRecipients.map(recipient => recipient.fullName).join(', '),
          });
          return;
        }

        const captionContext = {
          agentName: req.currentUser!.fullName,
          companyName: compRows[0]?.nameEn || 'Partner Agency',
          workerCode: worker.workerCode,
          workerName: data.language === 'AR' ? worker.fullNameAr || worker.fullNameEn : worker.fullNameEn,
          language: data.language,
        };
        const signedCaption = buildWhatsAppCvCaption({ ...captionContext, customCaption: data.caption });
        const note = buildWhatsAppCvCaption({
          ...captionContext,
          customCaption: data.caption || (data.language === 'AR' ? 'يرجى مراجعة السيرة الذاتية وإفادتنا برأيكم.' : 'Please review the attached CV and let us know what you think.'),
        });

        let send: Awaited<ReturnType<typeof prepareCentralWhatsAppCv>>;
        try {
          send = await prepareCentralWhatsAppCv({
            ...data,
            caption: signedCaption,
            worker: `${captionContext.workerName} (${worker.workerCode})`,
            note,
          });
        } catch (error) {
          res.status(502).json({ error: error instanceof Error ? error.message : 'CV upload failed.' });
          return;
        }

        const results: Array<{
          customerId: string;
          customerName: string;
          phoneNumber: string;
          status: 'SENT' | 'FAILED';
          errorMsg: string | null;
          logId: string;
        }> = [];
        const logsToInsert: Array<{
          id: string;
          agentId: string;
          customerId: string;
          workerId: string;
          language: 'EN' | 'AR';
          format: 'PDF' | 'PNG';
          status: 'SENT' | 'FAILED';
          errorMsg: string | null;
        }> = [];

        const CONCURRENCY = 4;
        for (let i = 0; i < recipients.length; i += CONCURRENCY) {
          const batch = recipients.slice(i, i + CONCURRENCY);
          const batchResults = await Promise.all(
            batch.map(async (recipient) => {
              const dispatch = await send(recipient);
              const status: 'SENT' | 'FAILED' = dispatch.ok ? 'SENT' : 'FAILED';
              const errorMsg = dispatch.ok ? null : dispatch.errorMsg || 'Dispatch failed';
              const logId = `shlog_${crypto.randomUUID().slice(0, 12)}`;
              return { recipient, status, errorMsg, logId };
            })
          );

          for (const item of batchResults) {
            logsToInsert.push({
              id: item.logId,
              agentId,
              customerId: item.recipient.id,
              workerId: worker.id,
              language: data.language,
              format: data.format,
              status: item.status,
              errorMsg: item.errorMsg,
            });
            results.push({
              customerId: item.recipient.id,
              customerName: item.recipient.fullName,
              phoneNumber: item.recipient.phoneNumber,
              status: item.status,
              errorMsg: item.errorMsg,
              logId: item.logId,
            });
          }
        }

        if (logsToInsert.length > 0) {
          await db.insert(cvShareLogs).values(logsToInsert);
        }

        const sentCount = results.filter((r) => r.status === 'SENT').length;
        const failedCount = results.length - sentCount;

        queueAudit(agentId, 'CV_SENT_WHATSAPP', 'Worker', worker.id, {
          workerCode: worker.workerCode,
          language: data.language,
          format: data.format,
          sentCount,
          failedCount,
        });

        res.json({
          sentCount,
          failedCount,
          signedCaption,
          results,
        });
      } catch (err) {
        if (err instanceof GatewayNotConfiguredError) {
          res.status(500).json({ error: err.message });
          return;
        }
        console.error('Send CV via WhatsApp error:', err);
        res.status(500).json({ error: 'Failed to dispatch CV via central WhatsApp gateway' });
      }
    }
  );

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  return app;
}

export const app = createApp();

async function startStandaloneServer() {
  // ── VITE / STATIC FRONTEND SERVING ─────────────────────────────────────────
  const isCompiledBundle = import.meta.url.endsWith('.mjs') || import.meta.url.endsWith('.js');
  const serveStatic =
    process.env.NODE_ENV === 'production' ||
    process.env.SERVE_STATIC === 'true' ||
    isCompiledBundle;

  if (!serveStatic) {
    let viteMiddleware: express.RequestHandler | null = null;
    let viteInitError: unknown = null;
    const viteReady = import('vite')
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: { middlewareMode: true },
          appType: 'spa',
        })
      )
      .then((vite) => {
        viteMiddleware = vite.middlewares;
        return vite.middlewares;
      })
      .catch((err) => {
        viteInitError = err;
        console.error('Failed to initialize Vite dev middleware:', err);
        throw err;
      });

    app.use((req, res, next) => {
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
        return;
      }
      if (viteInitError) {
        next(viteInitError);
        return;
      }
      viteReady.then((middlewares) => middlewares(req, res, next)).catch(next);
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const assetsDir = path.join(distDir, 'assets');
    app.use(
      '/assets',
      express.static(assetsDir, {
        maxAge: '1y',
        immutable: true,
        index: false,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Maktab Placement server listening on http://localhost:${PORT}`);
    // Pre-warm DB connection pool & schema readiness check in background so first API request is instant
    if (isMysqlConfigured(process.env)) {
      void ensureDatabaseSeeded().then(() => startWorkerContractClock()).catch((err) => {
        console.error('Background database warm-up failed:', err);
      });
    }
  });
}

// Run persistent HTTP listener everywhere except Vercel Serverless Functions
if (!process.env.VERCEL) {
  startStandaloneServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}

export default app;
