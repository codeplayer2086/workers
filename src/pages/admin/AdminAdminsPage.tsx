import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LayoutGrid,
  List,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { apiFetch } from '../../lib/api';
import { getPasswordPolicyError, MIN_PASSWORD_LENGTH } from '../../lib/validation';
import type { AdminAdminRow, AdminPasswordResetResult } from '../../types/portal';

type ViewMode = 'GRID' | 'LIST';

export function AdminAdminsPage() {
  const [admins, setAdmins] = useState<AdminAdminRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    try {
      return (localStorage.getItem('maktab_admin_admins_view') as ViewMode) || 'GRID';
    } catch {
      return 'GRID';
    }
  });
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<AdminAdminRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [tempResetResult, setTempResetResult] = useState<AdminPasswordResetResult | null>(null);
  const [copiedTempPwd, setCopiedTempPwd] = useState(false);

  const handleCopyTempPassword = async (tempPwd: string) => {
    try {
      await navigator.clipboard.writeText(tempPwd);
      setCopiedTempPwd(true);
      setTimeout(() => setCopiedTempPwd(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  useEffect(() => {
    apiFetch<AdminAdminRow[]>('/api/admin/admins')
      .then(setAdmins)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load admin accounts'))
      .finally(() => setLoading(false));
  }, []);

  const handleViewModeChange = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem('maktab_admin_admins_view', mode);
    } catch {
      // Ignore storage error
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const policyError = getPasswordPolicyError(password, {
      email: email.trim(),
      fullName: fullName.trim(),
    });
    if (policyError) {
      setError(policyError);
      return;
    }
    setCreating(true);
    try {
      const created = await apiFetch<AdminAdminRow>('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({ fullName, email, password }),
      });
      setAdmins((prev) => {
        const superRows = prev.filter((a) => a.isSuperAdmin);
        const regularRows = prev.filter((a) => !a.isSuperAdmin);
        return [...superRows, created, ...regularRows];
      });
      setFullName('');
      setEmail('');
      setPassword('');
      setFeedback(`Created admin account for ${created.fullName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create admin account');
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (admin: AdminAdminRow) => {
    if (admin.isSuperAdmin) return;
    setTogglingId(admin.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{ id: string; isActive: boolean }>(
        `/api/admin/admins/${admin.id}/toggle`,
        { method: 'PATCH' }
      );
      setAdmins((prev) =>
        prev.map((a) => (a.id === admin.id ? { ...a, isActive: res.isActive } : a))
      );
      setFeedback(
        `${res.isActive ? 'Activated' : 'Deactivated'} admin account for ${admin.fullName}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirmTarget || deleteConfirmTarget.isSuperAdmin) return;
    setDeleting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/admins/${deleteConfirmTarget.id}`, { method: 'DELETE' });
      setAdmins((prev) => prev.filter((a) => a.id !== deleteConfirmTarget.id));
      setFeedback(`Deleted admin account for ${deleteConfirmTarget.fullName}.`);
      setDeleteConfirmTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete admin account');
    } finally {
      setDeleting(false);
    }
  };

  const handleResetPassword = async (admin: AdminAdminRow) => {
    if (admin.isSuperAdmin) return;
    setResettingId(admin.id);
    setError(null);
    setFeedback(null);
    setCopiedTempPwd(false);
    try {
      const res = await apiFetch<AdminPasswordResetResult>(
        `/api/admin/admins/${admin.id}/reset-password`,
        { method: 'POST' }
      );
      setTempResetResult(res);
      setFeedback(`Issued a one-time temporary password for ${admin.fullName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setResettingId(null);
    }
  };

  return (
    <DashboardShell title="Administrator Accounts" breadcrumb="Admin / Admins">
      <div className="space-y-6">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}
        {feedback && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {feedback}
          </div>
        )}

        <form onSubmit={handleCreate} className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Create Administrator Account
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Standard administrators manage workers, staff, companies, and agents. Only the environment-managed Super Admin can manage administrator accounts.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-4">
            <input
              type="text"
              required
              autoComplete="off"
              aria-label="Admin Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Admin Full Name"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="email"
              required
              autoComplete="off"
              aria-label="Admin Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@agency.com"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="relative">
              <input
                type={showCreatePassword ? 'text' : 'password'}
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                aria-label="Admin Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 10 chars)"
                className="w-full rounded-lg border border-slate-300 py-2 pl-3 pr-9 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowCreatePassword((v) => !v)}
                aria-label={showCreatePassword ? 'Hide new admin password' : 'Show new admin password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showCreatePassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" />
              <span>{creating ? 'Creating...' : 'Add Admin'}</span>
            </button>
          </div>
        </form>

        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              System Administrators ({admins.length})
            </h2>

            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => handleViewModeChange('GRID')}
                aria-label="Grid view"
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  viewMode === 'GRID'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Grid</span>
              </button>
              <button
                type="button"
                onClick={() => handleViewModeChange('LIST')}
                aria-label="List view"
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  viewMode === 'LIST'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>List</span>
              </button>
            </div>
          </div>

          {loading ? (
            <div className="p-6 text-sm text-slate-500">Loading administrator accounts...</div>
          ) : admins.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No administrator accounts found.
            </div>
          ) : viewMode === 'GRID' ? (
            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 xl:grid-cols-3">
              {admins.map((admin) => (
                <div
                  key={admin.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate font-display text-sm font-bold text-slate-900">
                            {admin.fullName}
                          </h3>
                          {admin.isSuperAdmin && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                              <ShieldCheck className="h-3 w-3" />
                              Super Admin
                            </span>
                          )}
                        </div>
                        <p className="mt-1 flex items-center gap-1 truncate font-mono-tabular text-xs text-slate-600">
                          <Mail className="h-3 w-3 shrink-0 text-slate-400" />
                          {admin.email}
                        </p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          admin.isActive
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-red-200 bg-red-50 text-red-700'
                        }`}
                      >
                        {admin.isActive ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" />
                        )}
                        {admin.isActive ? 'Active' : 'Suspended'}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      disabled={admin.isSuperAdmin || resettingId === admin.id}
                      onClick={() => handleResetPassword(admin)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                    >
                      <KeyRound className="h-3.5 w-3.5 text-sky-600" />
                      <span>{resettingId === admin.id ? 'Resetting...' : 'Reset password'}</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={admin.isSuperAdmin || togglingId === admin.id}
                        onClick={() => handleToggle(admin)}
                        className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {admin.isActive ? 'Suspend' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        disabled={admin.isSuperAdmin}
                        onClick={() => setDeleteConfirmTarget(admin)}
                        aria-label={`Delete ${admin.fullName}`}
                        className="rounded-md border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="px-6 py-3">Name</th>
                    <th className="px-6 py-3">Email</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {admins.map((admin) => (
                    <tr key={admin.id} className="hover:bg-slate-50/60">
                      <td className="px-6 py-3 font-medium text-slate-900">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{admin.fullName}</span>
                          {admin.isSuperAdmin && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                              <ShieldCheck className="h-3 w-3" />
                              Super Admin
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-3 font-mono-tabular text-xs text-slate-600">
                        {admin.email}
                      </td>
                      <td className="px-6 py-3 text-xs font-semibold">
                        <span className={admin.isActive ? 'text-emerald-700' : 'text-red-700'}>
                          {admin.isActive ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={admin.isSuperAdmin || resettingId === admin.id}
                            onClick={() => handleResetPassword(admin)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                          >
                            <KeyRound className="h-3 w-3 text-sky-600" />
                            <span>
                              {resettingId === admin.id ? 'Resetting...' : 'Reset password'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={admin.isSuperAdmin || togglingId === admin.id}
                            onClick={() => handleToggle(admin)}
                            className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {admin.isActive ? 'Suspend' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            disabled={admin.isSuperAdmin}
                            onClick={() => setDeleteConfirmTarget(admin)}
                            aria-label={`Delete ${admin.fullName}`}
                            className="rounded-md border border-red-200 bg-red-50 p-1 text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* One-Time Temporary Password Modal */}
      {tempResetResult && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="temp-admin-password-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3
              id="temp-admin-password-title"
              className="font-display text-base font-bold text-slate-900"
            >
              Temporary Password Issued
            </h3>
            <p className="mt-1.5 text-xs text-slate-600">
              Share this temporary password securely with{' '}
              <span className="font-semibold text-slate-900">{tempResetResult.fullName}</span> (
              {tempResetResult.email}).{' '}
              <span className="font-semibold text-amber-800">
                This password will not be shown again.
              </span>
            </p>
            <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <span className="font-mono-tabular text-sm font-bold text-slate-900 select-all">
                {tempResetResult.temporaryPassword}
              </span>
              <button
                type="button"
                onClick={() => handleCopyTempPassword(tempResetResult.temporaryPassword)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {copiedTempPwd ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setTempResetResult(null);
                  setCopiedTempPwd(false);
                }}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-admin-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3
              id="delete-admin-title"
              className="font-display text-base font-bold text-slate-900"
            >
              Delete Admin {deleteConfirmTarget.fullName}?
            </h3>
            <p className="mt-2 text-xs text-slate-600">
              This will permanently remove {deleteConfirmTarget.email} and revoke all active
              sessions. Any worker profiles they registered will remain preserved.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteConfirmTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete Admin'}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
