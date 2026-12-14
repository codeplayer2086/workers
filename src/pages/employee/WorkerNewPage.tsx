import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardShell } from '../../components/layout/DashboardShell';
import {
  WorkerMultiStepForm,
  type WorkerFormPayload,
} from '../../components/forms/WorkerMultiStepForm';
import { apiFetch } from '../../lib/api';
import { createBrowserRequestId } from '../../lib/browser-request-id';

export function WorkerNewPage() {
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const registrationId = useRef<string | null>(null);
  const inFlight = useRef(false);

  const handleSubmit = async (
    payload: WorkerFormPayload,
    photos: { faceFile: File | null; fullBodyFile: File | null; passportImage?: File | null }
  ) => {
    if (inFlight.current || !photos.passportImage) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      registrationId.current ??= createBrowserRequestId();
      const body = new FormData();
      body.set('registrationId', registrationId.current);
      body.set('profile', JSON.stringify({
        ...payload,
        heightCm: payload.heightCm ? Number(payload.heightCm) : null,
        weightKg: payload.weightKg ? Number(payload.weightKg) : null,
        expectedSalarySar: payload.expectedSalarySar ? Number(payload.expectedSalarySar) : null,
      }));
      body.set('passportImage', photos.passportImage);
      if (photos.faceFile) body.set('facePhoto', photos.faceFile);
      if (photos.fullBodyFile) body.set('fullBodyPhoto', photos.fullBodyFile);

      const created = await apiFetch<{ id: string }>('/api/workers', {
        method: 'POST',
        body,
      });

      navigate(`/employee/workers/${created.id}?tab=profile`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create worker');
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  return (
    <DashboardShell title="Register New Worker" breadcrumb="Staff / Worker Directory / New">
      {error && (
        <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      <WorkerMultiStepForm saveOnly requirePassportImage saveLabel="Register worker" submitting={submitting} onSubmit={handleSubmit} />
    </DashboardShell>
  );
}
