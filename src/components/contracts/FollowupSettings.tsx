import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';

export function FollowupSettings({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [days, setDays] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const dialog = ref.current!; dialog.showModal(); let active = true;
    void apiFetch<{ durationDays: number }>('/api/contracts/settings', { cache: 'no-store' })
      .then(value => { if (active) setDays(String(value.durationDays)); })
      .catch(error => { if (active) setError(error.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; dialog.close(); };
  }, []);
  return <dialog ref={ref} aria-labelledby="followup-settings-title" onCancel={event => { event.preventDefault(); if (!saving) onClose(); }} style={{ width: 'calc(100% - 2rem)' }} className="m-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-900/40">
    <h2 id="followup-settings-title" className="text-lg font-semibold">Countdown settings</h2>
    <p className="my-3 text-sm text-slate-600">Applies when a worker is marked as Contacted. Existing dates and deadlines stay unchanged. When the countdown finishes, a contract becomes successful automatically unless a problem is unresolved.</p>
    <form onSubmit={async event => {
      event.preventDefault(); if (saving || loading) return; setSaving(true); setError('');
      try { await apiFetch('/api/contracts/settings', { method: 'PUT', body: JSON.stringify({ durationDays: Number(days) }) }); onClose(); }
      catch (error) { setError((error as Error).message); } finally { setSaving(false); }
    }}>
      <label className="block text-sm font-medium">Contract countdown (days)<input autoFocus required type="number" min={1} max={3650} value={days} disabled={loading || saving} onChange={event => setDays(event.target.value)} className="mt-2 block w-full rounded-lg border border-slate-300 p-3 text-base" /></label>
      {loading && <p role="status">Loading settings…</p>}{error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <div className="mt-5 flex gap-3"><button disabled={loading || saving || !days} className="rounded-lg bg-slate-900 px-4 py-2 text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save setting'}</button><button type="button" disabled={saving} onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2">Close</button></div>
    </form>
  </dialog>;
}
