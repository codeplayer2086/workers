import { unlink } from 'node:fs/promises';
import { basename } from 'node:path';
import { asc, count, eq, or, sql } from 'drizzle-orm';
import type { Express, RequestHandler } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { localAgents } from '../db/schema.ts';
import { resolvePrivateFilePath, saveOptimizedPhoto } from './image-storage.ts';
import { requireAuth, requireRole, requireStaffPermission } from './server-auth.ts';
import { buildXlsxWorkbook } from './xlsx-export.ts';

const PORTRAIT_BUCKET = 'local-agent-portraits';
const PORTRAITS = '/api/files/' + PORTRAIT_BUCKET;
const AGENTS = '/api/local-agents';
const PAGE_SIZE = 25;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 5 * 1024 * 1024, fields: 5, fieldSize: 4096 },
}).single('portrait');

const readUpload: RequestHandler = (req, res, next) => {
  upload(req, res, (error) => {
    if (error) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? 'Choose a portrait no larger than 5 MB.' : 'Could not read the agent form or portrait.',
      });
      return;
    }
    next();
  });
};

const agentId = z.string().uuid();
const agentInput = z.object({
  fullName: z.string().trim().min(1, 'Enter the agent’s full name.').max(255),
  phoneNumber: z.string().trim().max(64).refine(
    (value) => /[\p{Nd}]/u.test(value) && /^[+\p{Nd}(). -]+$/u.test(value),
    'Enter a valid phone number.',
  ),
  address: z.string().trim().max(1000).optional().transform((value) => value || null),
  nidNumber: z.string().trim().max(64).optional().transform((value) => value || null),
});
const listQuery = z.object({
  search: z.string().trim().max(150).default(''),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
const exportQuery = z.object({
  search: z.string().trim().max(150).default(''),
});
const listFields = {
  id: localAgents.id,
  fullName: localAgents.fullName,
  phoneNumber: localAgents.phoneNumber,
  address: localAgents.address,
  nidNumber: localAgents.nidNumber,
  portraitPath: localAgents.portraitPath,
};

function buildAgentSearchMatch(search: string) {
  return search ? or(
    sql<boolean>`LOCATE(${search}, ${localAgents.fullName}) > 0`,
    sql<boolean>`LOCATE(${search}, ${localAgents.phoneNumber}) > 0`,
    sql<boolean>`LOCATE(${search}, ${localAgents.nidNumber}) > 0`,
  ) : undefined;
}

async function removePortrait(portrait: string | null | undefined) {
  if (!portrait?.startsWith(PORTRAITS + '/')) return;
  const path = resolvePrivateFilePath(PORTRAIT_BUCKET, basename(portrait));
  if (path) await unlink(path).catch(() => {});
}

export function installLocalAgentRoutes(app: Express, database = db) {
  const staff = requireStaffPermission('local_agents.manage');
  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  };
  app.use([AGENTS, PORTRAITS], noStore, requireAuth, staff);

  app.get(AGENTS, async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Check the search or page number.' });
      return;
    }

    const { search, page } = parsed.data;
    const match = buildAgentSearchMatch(search);
    try {
      const [agents, [total]] = await Promise.all([
        database.select(listFields).from(localAgents).where(match)
          .orderBy(asc(localAgents.fullName), asc(localAgents.id))
          .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
        database.select({ count: count() }).from(localAgents).where(match),
      ]);
      res.json({ agents, total: total.count, pageSize: PAGE_SIZE });
    } catch {
      res.status(500).json({ error: 'Could not load the agent list.' });
    }
  });

  app.get(AGENTS + '/export', requireRole('ADMIN'), async (req, res) => {
    const parsed = exportQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Check the search query.' });
      return;
    }

    const match = buildAgentSearchMatch(parsed.data.search);
    try {
      const agents = await database.select({
        fullName: localAgents.fullName,
        phoneNumber: localAgents.phoneNumber,
        nidNumber: localAgents.nidNumber,
        address: localAgents.address,
      })
        .from(localAgents)
        .where(match)
        .orderBy(asc(localAgents.fullName), asc(localAgents.id));

      const buffer = buildXlsxWorkbook({
        sheetName: 'Agents',
        columns: [
          { header: '#', width: 8 },
          { header: 'Full Name', width: 28 },
          { header: 'Phone Number', width: 20 },
          { header: 'NID Number', width: 24 },
          { header: 'Address', width: 46 },
        ],
        rows: agents.map((agent, index) => [
          index + 1,
          agent.fullName,
          agent.phoneNumber,
          agent.nidNumber ?? '',
          agent.address ?? '',
        ]),
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="agent-list-${dateTag}.xlsx"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'Could not export the agent list.' });
    }
  });

  app.get(AGENTS + '/:id', async (req, res) => {
    const id = agentId.safeParse(req.params.id);
    if (!id.success) {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
    try {
      const [agent] = await database.select().from(localAgents).where(eq(localAgents.id, id.data)).limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }
      res.json(agent);
    } catch {
      res.status(500).json({ error: 'Could not load the agent.' });
    }
  });

  const saveAgent: RequestHandler = async (req, res) => {
    const editing = req.method === 'PUT';
    const id = agentId.safeParse(editing ? req.params.id : req.body?.id);
    const input = agentInput.safeParse(req.body);
    if (!id.success || !input.success) {
      res.status(400).json({ error: input.success ? 'Invalid agent ID.' : input.error.issues[0].message });
      return;
    }

    const values = input.data;
    let portraitPath: string | null = null;
    if (req.file) {
      const metadata = await sharp(req.file.buffer, { limitInputPixels: 25_000_000 }).metadata().catch(() => null);
      if (!metadata?.format || !['jpeg', 'png', 'webp'].includes(metadata.format) ||
          metadata.width * metadata.height > 25_000_000 || (metadata.pages ?? 1) > 1) {
        res.status(400).json({ error: 'Choose a valid JPG, PNG, or WebP portrait.' });
        return;
      }
      try {
        portraitPath = await saveOptimizedPhoto(req.file.buffer, PORTRAIT_BUCKET, 'agent');
      } catch (error) {
        const storageError = Boolean((error as NodeJS.ErrnoException).code);
        res.status(storageError ? 500 : 400).json({
          error: storageError ? 'Could not store the portrait.' : 'Could not read the portrait. Choose another image.',
        });
        return;
      }
    }

    try {
      if (editing) {
        const changed = await database.transaction(async (tx) => {
          const [previous] = await tx.select({ portraitPath: localAgents.portraitPath }).from(localAgents)
            .where(eq(localAgents.id, id.data)).for('update');
          if (!previous) return null;
          await tx.update(localAgents).set({ ...values, ...(portraitPath ? { portraitPath } : {}) })
            .where(eq(localAgents.id, id.data));
          return previous;
        });
        if (!changed) {
          await removePortrait(portraitPath);
          res.status(404).json({ error: 'Agent not found.' });
          return;
        }
        if (portraitPath) await removePortrait(changed.portraitPath);
      } else {
        await database.insert(localAgents).values({ id: id.data, ...values, portraitPath });
      }
      res.status(editing ? 200 : 201).json({ id: id.data });
    } catch (error) {
      await removePortrait(portraitPath);
      const { code, cause } = error as { code?: string; cause?: { code?: string } };
      if (!editing && (code === 'ER_DUP_ENTRY' || cause?.code === 'ER_DUP_ENTRY')) {
        try {
          const [saved] = await database.select().from(localAgents)
            .where(eq(localAgents.id, id.data)).limit(1);
          if (saved) {
            const sameFields = saved.fullName === values.fullName && saved.phoneNumber === values.phoneNumber &&
              saved.address === values.address && saved.nidNumber === values.nidNumber;
            if (sameFields && Boolean(saved.portraitPath) === Boolean(portraitPath)) res.json({ id: saved.id });
            else res.status(409).json({ error: 'This agent was already saved. Open the record to edit it.' });
            return;
          }
        } catch { /* Return the same generic storage error. */ }
      }
      res.status(500).json({ error: 'Could not save the agent. Try again.' });
    }
  };

  app.post(AGENTS, readUpload, saveAgent);
  app.put(AGENTS + '/:id', readUpload, saveAgent);

  app.delete(AGENTS + '/:id', requireRole('ADMIN'), async (req, res) => {
    const id = agentId.safeParse(req.params.id);
    if (!id.success) {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
    try {
      const portrait = await database.transaction(async (tx) => {
        const [agent] = await tx.select({ portraitPath: localAgents.portraitPath }).from(localAgents)
          .where(eq(localAgents.id, id.data)).for('update');
        if (!agent) return null;
        await tx.delete(localAgents).where(eq(localAgents.id, id.data));
        return agent.portraitPath;
      });
      await removePortrait(portrait);
      res.status(204).end();
    } catch {
      res.status(500).json({ error: 'Could not delete the agent. Try again.' });
    }
  });

  app.get(PORTRAITS + '/:filename', async (req, res, next) => {
    const filename = req.params.filename;
    if (!/^agent_\d+_[a-f0-9]{8}\.webp$/.test(filename)) {
      res.sendStatus(404);
      return;
    }
    try {
      const [agent] = await database.select({ id: localAgents.id }).from(localAgents)
        .where(eq(localAgents.portraitPath, PORTRAITS + '/' + filename)).limit(1);
      const path = agent && resolvePrivateFilePath(PORTRAIT_BUCKET, filename);
      if (!path) {
        res.sendStatus(404);
        return;
      }
      res.type('image/webp').sendFile(path, { cacheControl: false }, (error) => {
        if (!error) return;
        if (res.headersSent) next(error);
        else res.sendStatus(404);
      });
    } catch {
      res.status(500).json({ error: 'Could not load the portrait.' });
    }
  });
}
