import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  EMPLOYEE_PERMISSIONS,
  EMPLOYEE_PERMISSION_GROUPS,
  EMPLOYEE_PERMISSION_PRESETS,
  resolveEmployeePermissions,
  type EmployeePermission,
} from '../../lib/employee-permissions';
import type { AdminEmployeeRow } from '../../types/portal';

export function EmployeePermissionsDialog({ employee, onClose, onSaved }: {
  employee: AdminEmployeeRow;
  onClose: () => void;
  onSaved: (permissions: EmployeePermission[]) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(() => resolveEmployeePermissions(employee.permissions));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function save() {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await apiFetch<{ permissions: EmployeePermission[] }>(
        '/api/admin/employees/' + employee.id + '/permissions',
        {
          method: 'PUT',
          body: JSON.stringify({ permissions: EMPLOYEE_PERMISSIONS.filter(key => selected.includes(key)) }),
        },
      );
      onSaved(result.permissions);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save permissions.');
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="employee-permissions-title"
      onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
      className="fixed inset-0 m-auto h-[100dvh] max-h-none w-full max-w-none bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/50 sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-2xl"
    >
      <form onSubmit={event => { event.preventDefault(); void save(); }} className="flex h-full max-h-[inherit] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 p-4 sm:px-6">
          <div className="min-w-0 break-words">
            <h2 id="employee-permissions-title" className="text-lg font-semibold">Employee Permissions</h2>
            <p className="text-sm text-slate-600">{employee.fullName}</p>
          </div>
          <button type="button" aria-label="Close permissions" onClick={onClose} disabled={saving}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-50">
            <X size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:px-6">
          <fieldset disabled={saving} className="space-y-5">
            <div className="flex flex-wrap gap-2" aria-label="Permission presets">
              {Object.entries({ ...EMPLOYEE_PERMISSION_PRESETS, 'Clear All': [] }).map(([name, permissions]) => (
                <button key={name} type="button" onClick={() => setSelected(permissions)}
                  aria-pressed={selected.length === permissions.length && permissions.every(key => selected.includes(key))}
                  className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-medium hover:bg-slate-50 aria-pressed:border-sky-700 aria-pressed:bg-sky-50 aria-pressed:text-sky-800">
                  {name}
                </button>
              ))}
            </div>
            {EMPLOYEE_PERMISSION_GROUPS.map(({ group, items }) => (
              <fieldset key={group} className="space-y-1">
                <legend className="text-sm font-semibold">{group}</legend>
                {items.map(({ key, label, description }) => (
                  <label key={key} className="flex min-h-11 items-start gap-3 rounded-lg p-2 hover:bg-slate-50">
                    <input type="checkbox" checked={selected.includes(key)}
                      onChange={event => {
                        const checked = event.currentTarget.checked;
                        setSelected(previous => checked ? [...previous, key] : previous.filter(permission => permission !== key));
                      }}
                      className="mt-1 h-4 w-4 shrink-0 accent-sky-700" />
                    <span>
                      <span className="block text-sm font-medium">{label}</span>
                      <span className="block text-xs text-slate-600">{description}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            ))}
          </fieldset>
        </div>
        <footer className="shrink-0 border-t border-slate-200 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
          {error && <p role="alert" className="mb-2 text-sm text-rose-700">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span aria-live="polite" className="text-xs font-medium text-slate-600">{selected.length}/{EMPLOYEE_PERMISSIONS.length} selected</span>
            <button type="submit" disabled={saving} className="min-h-11 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50">
              {saving ? 'Saving…' : 'Save Permissions'}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
