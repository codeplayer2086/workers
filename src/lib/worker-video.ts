import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import multer from 'multer';
import type { Express } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { workers } from '../db/schema.ts';
import { requireAuth, requireRole } from './server-auth.ts';
import { resolveUploadRoot } from './runtime-config.ts';
const run = promisify(execFile);
export function installWorkerVideo(app: Express) {
  const root = path.join(resolveUploadRoot(process.env), 'worker-videos');
  fs.mkdirSync(root, { recursive: true });
  const upload = multer({ dest: root, limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
  const locate = async (id: string) => {
    const [worker] = await db.select({ id: workers.id }).from(workers).where(eq(workers.id, id)).limit(1);
    return worker ? path.join(root, crypto.createHash('sha256').update(id).digest('hex') + '.mp4') : null;
  };
  app.get('/api/workers/:id/video', requireAuth, requireRole('ADMIN', 'EMPLOYEE', 'COMPANY_REPRESENTATIVE'), async (req, res, next) => {
    try {
      const file = await locate(String(req.params.id));
      if (!file || !fs.existsSync(file)) { res.sendStatus(404); return; }
      res.setHeader('Cache-Control', 'private, no-store');
      const handle = fs.openSync(file, 'r');
      const magic = Buffer.alloc(4);
      try { fs.readSync(handle, magic, 0, 4, 0); } finally { fs.closeSync(handle); }
      res.type(magic.toString('hex') === '1a45dfa3' ? 'video/webm' : 'video/mp4');
      res.sendFile(file, err => { if (err) next(err); });
    } catch (err) { next(err); }
  });
  app.post('/api/workers/:id/video', requireAuth, requireRole('ADMIN', 'EMPLOYEE'), (req, res, next) => {
    upload.single('video')(req, res, async error => {
      const temporary = req.file?.path;
      try {
        if (error) { res.status(400).json({ error: 'Video must be at most 50 MB' }); return; }
        if (!temporary) { res.status(400).json({ error: 'Select a video' }); return; }
        const target = await locate(String(req.params.id));
        if (!target) { res.sendStatus(404); return; }
        const { stdout } = await run('ffprobe', ['-v','error','-show_format','-show_streams','-of','json',temporary], { timeout: 15000, maxBuffer: 1024 * 1024 });
        const probe = JSON.parse(stdout);
        const duration = Number(probe.format?.duration);
        const format = String(probe.format?.format_name || '');
        if (!Number.isFinite(duration) || duration <= 0 || duration > 30 || !probe.streams?.some((s: {codec_type:string}) => s.codec_type === 'video') || !/(mp4|webm)/.test(format)) {
          res.status(400).json({ error: 'Upload a valid MP4 or WebM video of at most 30 seconds' }); return;
        }
        // Preserve the old file until the replacement has passed validation.
        fs.renameSync(temporary, target);
        res.json({ success: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') res.status(503).json({ error: 'Video validation requires ffprobe on the server' });
        else res.status(400).json({ error: 'Unable to validate video' });
      } finally { if (temporary && fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    });
  });
  app.delete('/api/workers/:id/video', requireAuth, requireRole('ADMIN', 'EMPLOYEE'), async (req, res, next) => {
    try {
      const file = await locate(String(req.params.id));
      if (!file) { res.sendStatus(404); return; }
      if (fs.existsSync(file)) fs.unlinkSync(file);
      res.sendStatus(204);
    } catch (err) { next(err); }
  });
}
