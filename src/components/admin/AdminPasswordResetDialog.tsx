import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { apiFetch } from '../../lib/api';
import { getPasswordPolicyError, MIN_PASSWORD_LENGTH } from '../../lib/validation';

export function AdminPasswordResetDialog({ account, resetUrl, onClose, onSaved }: {
  account: { fullName: string; email: string };
  resetUrl: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const policyError = getPasswordPolicyError(password, account);
    if (policyError || password !== confirmation) {
      setError(policyError ?? 'Passwords must match.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await apiFetch<void>(resetUrl, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      dialog.current?.close();
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password');
      setSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) {
          dialog.current?.close();
          onClose();
        }
      }}
      className="m-auto w-11/12 max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl backdrop:bg-slate-900/50"
    >
      <h3 id={titleId} className="font-display text-base font-bold text-slate-900">Set password</h3>
      <p className="mt-1.5 text-sm text-slate-600">
        {account.fullName} ({account.email})
      </p>
      <form onSubmit={handleSubmit} className="mt-4 space-y-3">
        <label className="block text-sm font-medium text-slate-700">
          New password
          <input
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
            required
            disabled={submitting}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          Confirm new password
          <input
            type="password"
            autoComplete="new-password"
            required
            disabled={submitting}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              dialog.current?.close();
              onClose();
            }}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {submitting ? 'Saving…' : 'Set password'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
