import { CompanyAccountSettings } from '../../components/admin/CompanyAccountSettings';
import { MIN_PASSWORD_LENGTH } from '../../lib/validation';
import { CompanyHeaderUpload } from '../../components/cv/CompanyHeaderUpload';
import React, { useEffect, useState } from 'react';
import { Building2, Palette, Plus, Sparkles, Trash2 } from 'lucide-react';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { apiFetch } from '../../lib/api';
import { transliterateCompanyNameToArabicFallback } from '../../lib/cv-dictionary';
import type { Company, CompanyCvTemplate } from '../../types/portal';

export function AdminCompaniesPage() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // New Company Form State
  const [newNameEn, setNewNameEn] = useState('');
  const [newNameAr, setNewNameAr] = useState('');
  const [arabicManuallyEdited, setArabicManuallyEdited] = useState(false);
  const [translatingAr, setTranslatingAr] = useState(false);
  const [newCountry, setNewCountry] = useState('Saudi Arabia');
  const [newLicense, setNewLicense] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');

  // Template Editor & Delete Modal State
  const [tpl, setTpl] = useState<CompanyCvTemplate | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Company | null>(null);
  const [deletingCompany, setDeletingCompany] = useState(false);

  const loadCompanies = async () => {
    setLoading(true);
    try {
      const list = await apiFetch<Company[]>('/api/admin/companies');
      setCompanies(list);
      if (list.length > 0 && !selectedId) {
        setSelectedId(list[0].id);
        setTpl(list[0].template ?? null);
      } else if (selectedId) {
        const match = list.find((c) => c.id === selectedId);
        if (match) setTpl(match.template ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load companies');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCompanies();
  }, []);

  // Debounced server-side Arabic refinement (Gemini if configured, else deterministic dictionary)
  useEffect(() => {
    if (!showCreateForm || arabicManuallyEdited) return;
    const trimmed = newNameEn.trim();
    if (!trimmed) {
      setNewNameAr('');
      return;
    }
    const timer = setTimeout(async () => {
      setTranslatingAr(true);
      try {
        const res = await apiFetch<{ nameAr: string }>('/api/companies/translate-preview', {
          method: 'POST',
          body: JSON.stringify({ nameEn: trimmed }),
        });
        if (!arabicManuallyEdited && res.nameAr) {
          setNewNameAr(res.nameAr);
        }
      } catch {
        // Fallback already applied live
      } finally {
        setTranslatingAr(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [newNameEn, showCreateForm, arabicManuallyEdited]);

  const selectedCompany = companies.find((c) => c.id === selectedId) ?? null;

  const handleSelectCompany = (comp: Company) => {
    setSelectedId(comp.id);
    setTpl(comp.template ?? null);
    setFeedback(null);
  };

  const handleEnglishNameChange = (value: string) => {
    setNewNameEn(value);
    if (!arabicManuallyEdited) {
      setNewNameAr(transliterateCompanyNameToArabicFallback(value));
    }
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    setFeedback(null);
    try {
      const created = await apiFetch<Company>('/api/admin/companies', {
        method: 'POST',
        body: JSON.stringify({
          nameEn: newNameEn,
          nameAr: newNameAr,
          country: newCountry,
          licenseNumber: newLicense || null,
          email: newEmail,
          password: newPassword,
          contactPhone: newPhone || null,
          address: newAddress || null,
        }),
      });
      setCompanies((prev) => [...prev, created]);
      setSelectedId(created.id);
      setTpl(created.template ?? null);
      setShowCreateForm(false);
      setNewNameEn('');
      setNewNameAr('');
      setArabicManuallyEdited(false);
      setNewLicense('');
      setNewEmail('');
      setNewPassword('');
      setNewPhone('');
      setNewAddress('');
      setFeedback(`Registered ${created.nameEn} (${created.nameAr}) with its company login. You can upload a CV upper frame below.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create company');
    } finally { setCreating(false); }
  };

  const handleConfirmDeleteCompany = async () => {
    if (!deleteTarget) return;
    setDeletingCompany(true);
    setError(null);
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/companies/${deleteTarget.id}`, { method: 'DELETE' });
      const remaining = companies.filter((c) => c.id !== deleteTarget.id);
      setCompanies(remaining);
      if (selectedId === deleteTarget.id) {
        const nextComp = remaining[0] ?? null;
        setSelectedId(nextComp?.id ?? null);
        setTpl(nextComp?.template ?? null);
      }
      setFeedback(`Deleted ${deleteTarget.nameEn} and its associated partner portal data.`);
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete company');
    } finally {
      setDeletingCompany(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCompany || !tpl) return;
    setSavingTpl(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await apiFetch<CompanyCvTemplate>(
        `/api/admin/companies/${selectedCompany.id}/template`,
        {
          method: 'PUT',
          body: JSON.stringify({
            primaryColor: tpl.primaryColor,
            secondaryColor: tpl.secondaryColor,
            accentColor: tpl.accentColor,
            footerTextEn: tpl.footerTextEn,
            footerTextAr: tpl.footerTextAr,
            showPassportNumber: tpl.showPassportNumber,
            showSalary: tpl.showSalary,
            showBorderAndIqama: tpl.showBorderAndIqama,
            visibleFields: tpl.visibleFields,
          }),
        }
      );
      setCompanies((prev) =>
        prev.map((c) => (c.id === selectedCompany.id ? { ...c, template: updated } : c))
      );
      setTpl(updated);
      setFeedback(`Saved fixed CV template for ${selectedCompany.nameEn}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save CV template');
    } finally {
      setSavingTpl(false);
    }
  };

  return (
    <DashboardShell
      title="International Companies & CV Templates"
      breadcrumb="Admin / Companies"
      primaryAction={
        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>{showCreateForm ? 'Cancel' : 'Register Company'}</span>
        </button>
      }
    >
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

        {showCreateForm && (
          <form
            onSubmit={handleCreateCompany}
            className="rounded-xl border border-slate-200 bg-white p-6"
          >
            <h2 className="font-display text-base font-semibold text-slate-900">
              Register Saudi / GCC Hiring Agency
            </h2>
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Company Name (English) *
                </label>
                <input
                  type="text"
                  required
                  value={newNameEn}
                  onChange={(e) => handleEnglishNameChange(e.target.value)}
                  placeholder="e.g., Al-Watan Manpower Co."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-700">
                    Company Name (Arabic — Auto-generated)
                  </label>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700">
                    <Sparkles className="h-3 w-3" />
                    {translatingAr ? 'Refining Arabic...' : 'Auto Arabic'}
                  </span>
                </div>
                <input
                  type="text"
                  dir="rtl"
                  value={newNameAr}
                  onChange={(e) => {
                    setArabicManuallyEdited(e.target.value.trim().length > 0);
                    setNewNameAr(e.target.value);
                  }}
                  placeholder="تظهر الترجمة العربية تلقائياً أثناء الكتابة"
                  className="font-arabic mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Country</label>
                <input
                  type="text"
                  value={newCountry}
                  onChange={(e) => setNewCountry(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">License Number</label>
                <input
                  type="text"
                  value={newLicense}
                  onChange={(e) => setNewLicense(e.target.value)}
                  placeholder="KSA-MOMRA-..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Company Email *</label>
                <input
                  type="email"
                  required
                  autoComplete="off"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="company-password">Company Password *</label>
                <input id="company-password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" value={newPassword} onChange={e => setNewPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <p className="mt-1 text-xs text-slate-500">At least {MIN_PASSWORD_LENGTH} characters. Used with the company email to sign in.</p>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Contact Phone</label>
                <input
                  type="text"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="+966 ..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700">Office Address</label>
                <input
                  type="text"
                  value={newAddress}
                  onChange={(e) => setNewAddress(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                {creating ? 'Creating…' : 'Create Company & Login'}
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Company List (4 cols) */}
          <div className="space-y-3 lg:col-span-4">
            {loading ? (
              <div className="h-48 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ) : (
              companies.map((comp) => (
                <button
                  key={comp.id}
                  type="button"
                  onClick={() => handleSelectCompany(comp)}
                  className={`flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-colors ${
                    selectedId === comp.id
                      ? 'border-sky-600 bg-sky-50/50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white p-1">
                    {comp.logoPath ? (
                      <img
                        src={comp.logoPath}
                        alt={comp.nameEn}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <Building2 className="h-5 w-5 text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-sm font-semibold text-slate-900">
                      {comp.nameEn}
                    </p>
                    <p dir="rtl" className="font-arabic truncate text-xs text-slate-600">
                      {comp.nameAr}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {comp.country}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Fixed Company CV Template Editor (8 cols) */}
          <div className="lg:col-span-8">
            {selectedCompany ? (
              <div className="space-y-6 rounded-xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                  <div className="flex items-center gap-3">
                    {selectedCompany.logoPath && (
                      <img
                        src={selectedCompany.logoPath}
                        alt={selectedCompany.nameEn}
                        referrerPolicy="no-referrer"
                        className="h-12 w-12 rounded-lg border border-slate-200 object-contain p-1"
                      />
                    )}
                    <div>
                      <h2 className="font-display text-base font-bold text-slate-900">
                        {selectedCompany.nameEn}
                      </h2>
                      <p dir="rtl" className="font-arabic text-xs text-slate-600">
                        {selectedCompany.nameAr}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Fixed Company-Branded CV Template Configuration
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(selectedCompany)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete Company</span>
                    </button>
                  </div>
                </div>

                <CompanyAccountSettings key={`account-${selectedCompany.id}`} company={selectedCompany} />
                <CompanyHeaderUpload key={selectedCompany.id} company={selectedCompany} onUploaded={cvHeaderPath => setCompanies(prev => prev.map(c => c.id === selectedCompany.id ? { ...c, cvHeaderPath } : c))} />

                {tpl ? <form onSubmit={handleSaveTemplate} className="space-y-6">
                {/* Color Palette */}
                <div>
                  <h3 className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <Palette className="h-4 w-4 text-sky-600" />
                    <span>Brand Colors</span>
                  </h3>
                  <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <label className="block rounded-lg border border-slate-200 p-3">
                      <span className="block text-xs font-medium text-slate-600">Primary Color</span>
                      <div className="mt-2 flex items-center gap-2">
                        <input
                          type="color"
                          value={tpl.primaryColor}
                          onChange={(e) => setTpl({ ...tpl, primaryColor: e.target.value })}
                          className="h-8 w-10 cursor-pointer rounded border border-slate-300"
                        />
                        <span className="font-mono-tabular text-xs text-slate-700">
                          {tpl.primaryColor}
                        </span>
                      </div>
                    </label>
                    <label className="block rounded-lg border border-slate-200 p-3">
                      <span className="block text-xs font-medium text-slate-600">
                        Secondary Banner
                      </span>
                      <div className="mt-2 flex items-center gap-2">
                        <input
                          type="color"
                          value={tpl.secondaryColor}
                          onChange={(e) => setTpl({ ...tpl, secondaryColor: e.target.value })}
                          className="h-8 w-10 cursor-pointer rounded border border-slate-300"
                        />
                        <span className="font-mono-tabular text-xs text-slate-700">
                          {tpl.secondaryColor}
                        </span>
                      </div>
                    </label>
                    <label className="block rounded-lg border border-slate-200 p-3">
                      <span className="block text-xs font-medium text-slate-600">Accent Stripe</span>
                      <div className="mt-2 flex items-center gap-2">
                        <input
                          type="color"
                          value={tpl.accentColor}
                          onChange={(e) => setTpl({ ...tpl, accentColor: e.target.value })}
                          className="h-8 w-10 cursor-pointer rounded border border-slate-300"
                        />
                        <span className="font-mono-tabular text-xs text-slate-700">
                          {tpl.accentColor}
                        </span>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Footer settings */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      CV Footer Text (English)
                    </label>
                    <input
                      type="text"
                      value={tpl.footerTextEn || ''}
                      onChange={(e) => setTpl({ ...tpl, footerTextEn: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      CV Footer Text (Arabic)
                    </label>
                    <input
                      type="text"
                      dir="rtl"
                      value={tpl.footerTextAr || ''}
                      onChange={(e) => setTpl({ ...tpl, footerTextAr: e.target.value })}
                      className="font-arabic mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                {/* Visible Fields Checkboxes */}
                <div>
                  <h3 className="text-xs font-semibold text-slate-700">
                    Fields Shown on Company CVs
                  </h3>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={tpl.showPassportNumber}
                        onChange={(e) => setTpl({ ...tpl, showPassportNumber: e.target.checked })}
                      />
                      <span>Passport Number</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={tpl.showSalary}
                        onChange={(e) => setTpl({ ...tpl, showSalary: e.target.checked })}
                      />
                      <span>Expected Salary</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={tpl.showBorderAndIqama}
                        onChange={(e) => setTpl({ ...tpl, showBorderAndIqama: e.target.checked })}
                      />
                      <span>Border & Iqama No.</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={tpl.visibleFields.height}
                        onChange={(e) =>
                          setTpl({
                            ...tpl,
                            visibleFields: { ...tpl.visibleFields, height: e.target.checked },
                          })
                        }
                      />
                      <span>Height (cm)</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={tpl.visibleFields.weight}
                        onChange={(e) =>
                          setTpl({
                            ...tpl,
                            visibleFields: { ...tpl.visibleFields, weight: e.target.checked },
                          })
                        }
                      />
                      <span>Weight (kg)</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={tpl.visibleFields.notes}
                        onChange={(e) =>
                          setTpl({
                            ...tpl,
                            visibleFields: { ...tpl.visibleFields, notes: e.target.checked },
                          })
                        }
                      />
                      <span>Evaluator Notes</span>
                    </label>
                  </div>
                </div>

                <div className="flex justify-end border-t border-slate-200 pt-4">
                  <button
                    type="submit"
                    disabled={savingTpl}
                    className="rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {savingTpl ? 'Saving Template...' : 'Save Company CV Template'}
                  </button>
                </div>
                </form> : <p className="text-sm text-slate-500">No CV template is configured for this company.</p>}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                Select an international company to customize its CV template.
              </div>
            )}
          </div>
        </div>
      </div>

      {deleteTarget && (
        <div
          className="portal-sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-company-dialog-title"
        >
          <div className="portal-sheet-panel w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3
              id="delete-company-dialog-title"
              className="portal-sheet-heading font-display text-base font-bold text-slate-900"
            >
              Delete {deleteTarget.nameEn}?
            </h3>
            <p className="portal-sheet-body text-xs leading-relaxed text-slate-600 sm:mt-2">
              This permanently removes this partner company and its CV branding template.{' '}
              {(deleteTarget.agentCount ?? 0) > 0
                ? `${deleteTarget.agentCount} linked company account(s) will also be removed. `
                : ''}
              Registered workers will stay safely in the central directory.
            </p>
            <div className="portal-sheet-footer flex flex-wrap justify-end gap-3 sm:mt-5">
              <button
                type="button"
                disabled={deletingCompany}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingCompany}
                onClick={handleConfirmDeleteCompany}
                className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              >
                {deletingCompany ? 'Deleting...' : 'Delete Company'}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
