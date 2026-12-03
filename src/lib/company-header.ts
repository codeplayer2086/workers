import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import multer from 'multer';
import sharp from 'sharp';
import type { Express } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { companies } from '../db/schema.ts';
import { requireAuth, requireRole, type AuthRequest } from './server-auth.ts';
import { ensurePrivateStorageDirs, resolvePrivateFilePath } from './image-storage.ts';

export function installCompanyHeader(app: Express) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
  app.post('/api/companies/:id/cv-header', requireAuth, requireRole('ADMIN', 'COMPANY_REPRESENTATIVE'), (req: AuthRequest, res) => {
    const id = String(req.params.id);
    if (req.currentUser!.role !== 'ADMIN' && req.currentUser!.companyId !== id) {
      res.status(403).json({ error: 'You can only update your own company header' }); return;
    }
    upload.single('header')(req, res, async error => {
      let saved: string | null = null;
      try {
        if (error || !req.file) { res.status(400).json({ error: 'Choose a PNG or JPG image, maximum 5 MB' }); return; }
        const [company] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, id)).limit(1);
        if (!company) { res.status(404).json({ error: 'Company not found' }); return; }
        const image = sharp(req.file.buffer, { limitInputPixels: 40_000_000 }).rotate();
        const metadata = await image.metadata();
        if (!['png', 'jpeg'].includes(metadata.format || '') || (metadata.pages || 1) > 1) {
          res.status(400).json({ error: 'Only still PNG and JPG images are supported' }); return;
        }
        ensurePrivateStorageDirs();
        const filename = `header_${crypto.randomUUID()}.png`;
        saved = resolvePrivateFilePath('headers', filename)!;
        await image.resize(2000, 400, { fit: 'contain', background: '#ffffff' }).png().toFile(saved);
        const cvHeaderPath = `/api/files/headers/${filename}`;
        await db.update(companies).set({ cvHeaderPath, updatedAt: new Date() }).where(eq(companies.id, id));
        saved = null;
        res.json({ cvHeaderPath });
      } catch (err) {
        console.error('CV header upload failed:', (err as Error).message);
        res.status(400).json({ error: 'Unable to save this image. Upload a valid PNG or JPG.' });
      } finally { if (saved) await fs.unlink(saved).catch(() => undefined); }
    });
  });
}
