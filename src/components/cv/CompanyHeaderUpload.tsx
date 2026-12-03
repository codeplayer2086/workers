import { useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';
import type { Company } from '../../types/portal';
import { PrivateImage } from '../common/PrivateImage';
export function CompanyHeaderUpload({ company, onUploaded }: { company: Company; onUploaded?: (path: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [path, setPath] = useState(company.cvHeaderPath);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  async function upload(file: File) {
    setError(''); setSaved(false);
    if (file.size > 5 * 1024 * 1024) { setError('Maximum image size is 5 MB.'); return; }
    setBusy(true);
    try {
      const data = new FormData(); data.append('header', file);
      const result = await apiFetch<{cvHeaderPath: string}>(`/api/companies/${encodeURIComponent(company.id)}/cv-header`, { method: 'POST', body: data });
      setPath(result.cvHeaderPath); setSaved(true); onUploaded?.(result.cvHeaderPath);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <section className="space-y-3 rounded-xl border-2 border-slate-300 bg-white p-5">
    <h2 className="font-semibold text-slate-900">CV upper frame</h2>
    <p className="text-sm text-slate-600">Recommended: <b>2000 × 400 pixels (5:1 ratio)</b>. PNG or JPG, maximum 5 MB. Include your complete company frame, logo, name, map, and decorations in one image.</p>
    <div className="aspect-[5/1] w-full overflow-hidden rounded-lg border border-dashed border-slate-400 bg-slate-50">{path ? <PrivateImage src={path} alt="Company CV upper frame preview" className="h-full w-full object-contain" /> : <div className="flex h-full items-center justify-center text-sm text-slate-500">No upper frame uploaded</div>}</div>
    <input ref={input} className="hidden" type="file" accept="image/png,image/jpeg" aria-label="Choose CV upper frame" onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ''; }} />
    <button type="button" disabled={busy} onClick={() => input.current?.click()} className="rounded-lg border border-slate-900 bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Uploading…' : path ? 'Replace upper frame' : 'Upload upper frame'}</button>
    <p className="text-xs text-slate-500">Used across CV, CV3, and Bio Data, including PDF and PNG downloads. Images keep their proportions without cropping.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}{saved && <p role="status" className="text-sm text-emerald-700">Upper frame saved.</p>}
  </section>;
}
