import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { MIN_PASSWORD_LENGTH } from '../../lib/validation';
import type { Company } from '../../types/portal';

type Account = { id: string; email: string; isActive: boolean; credentialsPending: boolean; companyId: string | null };
export function CompanyAccountSettings({ company }: { company: Company }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState('');
  const [email, setEmail] = useState(company.contactEmail || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  async function load() {
    const rows = (await apiFetch<Account[]>('/api/admin/agents')).filter(a => a.companyId === company.id);
    setAccounts(rows);
    const selected = rows.find(a => a.isActive) || rows.find(a => a.id === accountId) || (rows.length === 1 ? rows[0] : undefined);
    setAccountId(selected?.id || '');
    if (selected) setEmail(selected.email);
    setLoaded(true);
  }
  useEffect(() => { void load().catch(e => setError(e.message)); }, [company.id]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !loaded) return;
    setBusy(true); setError(''); setFeedback('');
    try {
      await apiFetch(`/api/admin/companies/${company.id}/account`, { method: 'PUT', body: JSON.stringify({ accountId: accountId || undefined, email, password }) });
      setPassword(''); await load(); setFeedback('Company credentials saved. The selected login is enabled; other linked accounts are disabled.');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function toggle() {
    if (!accountId) return;
    setBusy(true); setError(''); setFeedback('');
    try { await apiFetch(`/api/admin/users/${accountId}/toggle`, { method: 'PATCH' }); await load(); setFeedback('Company access updated.'); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const selected = accounts.find(a => a.id === accountId);
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
    <h2 className="font-semibold text-slate-900">Company login</h2>
    <p className="text-sm text-slate-600">One company email and password provide access to the company portal.</p>
    {accounts.some(a => a.credentialsPending) && <p className="text-sm text-amber-800">New company credentials must be configured before migrated accounts can sign in.</p>}
    <form onSubmit={e => void save(e)} className="space-y-3">
      {accounts.length > 0 && <label className="block text-sm">Login account to keep
        <select required value={accountId} onChange={e => { setAccountId(e.target.value); const a = accounts.find(a => a.id === e.target.value); if (a) setEmail(a.email); }} className="mt-1 block w-full rounded border p-2">
          <option value="">Select an account</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.email} — {a.isActive ? 'Enabled' : 'Disabled'}{a.credentialsPending ? ' (credentials required)' : ''}</option>)}
        </select>
      </label>}
      <label className="block text-sm">Company email<input type="email" required value={email} onChange={e => setEmail(e.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
      <label className="block text-sm">New company password<input type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} value={password} onChange={e => setPassword(e.target.value)} className="mt-1 block w-full rounded border p-2" /></label>
      <button type="submit" disabled={busy || !loaded} className="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">
        {busy ? 'Saving…' : selected && !selected.credentialsPending ? 'Reset password & enable login' : 'Save credentials & enable login'}
      </button>
    </form>
    {selected && !selected.credentialsPending && <button type="button" disabled={busy} onClick={() => void toggle()} className="rounded border px-4 py-2 text-sm">{selected.isActive ? 'Disable company login' : 'Enable company login'}</button>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {feedback && <p role="status" className="text-sm text-emerald-700">{feedback}</p>}
  </section>;
}
