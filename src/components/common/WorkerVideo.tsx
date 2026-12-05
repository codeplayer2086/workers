import { useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
export function WorkerVideo({ workerId, readOnly = false }: { workerId: string; readOnly?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);
  const { user } = useAuth();
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const manage = !readOnly && (user?.role === 'ADMIN' || user?.role === 'EMPLOYEE');
  const url = `/api/workers/${encodeURIComponent(workerId)}/video`;
  async function change(file?: File) {
    setBusy(true); setError('');
    try {
      const body = new FormData();
      if (file) body.append('video', file);
      await apiFetch(url, { method: file ? 'POST' : 'DELETE', body: file ? body : undefined });
      setMissing(!file);
      setVersion(v => v + 1);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <section className="overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-sm">
      <div className="border-b border-slate-200 px-6 py-4">
        <h2 className="text-lg font-semibold text-slate-900">Worker video</h2>
        <p className="mt-1 text-sm text-slate-500">Up to 30 seconds · MP4 or WebM · Maximum 50 MB</p>
      </div>
      <div className="flex flex-col items-center gap-5 p-6">
        <div className="relative aspect-[9/16] w-full max-w-[280px] overflow-hidden rounded-xl border-2 border-slate-300 bg-slate-950">
          {!missing && <video key={version} src={`${url}?v=${version}`} controls playsInline preload="metadata" onError={() => setMissing(true)} className="h-full w-full object-contain" />}
          {missing && <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-slate-300"><span className="text-base font-medium">No video uploaded</span><span className="text-sm">The worker’s video will appear here.</span></div>}
        </div>
        {manage && <div className="flex flex-wrap justify-center gap-3">
          <input ref={inputRef} className="hidden" aria-label="Choose worker video" type="file" accept="video/mp4,video/webm" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file) void change(file); e.target.value = ''; }} />
          <button type="button" disabled={busy} onClick={() => inputRef.current?.click()} className="rounded-lg border-2 border-slate-900 bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50">{busy ? 'Updating video…' : 'Upload video'}</button>
          {!missing && <button type="button" disabled={busy} onClick={() => void change()} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Remove video</button>}
        </div>}
        {error && <p role="alert" className="w-full rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      </div>
    </section>
  );
}
