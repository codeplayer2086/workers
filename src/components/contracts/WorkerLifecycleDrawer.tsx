import { useEffect, useRef, useState } from 'react';
import { ContractLifecyclePanel } from './ContractLifecyclePanel';

export function WorkerLifecycleDrawer({ worker, onClose, onChanged }: {
  worker: { id: string; fullNameEn: string; workerCode: string };
  onClose: () => void; onChanged: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current!; dialog.showModal();
    const oldOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { dialog.close(); document.body.style.overflow = oldOverflow; };
  }, []);
  return <dialog ref={ref} aria-labelledby="worker-lifecycle-drawer-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-xl overflow-y-auto border-l border-slate-200 bg-slate-50 p-4 text-slate-900 shadow-xl backdrop:bg-slate-900/40 sm:p-6">
    <header className="mb-5 flex items-start justify-between gap-3"><div><h2 id="worker-lifecycle-drawer-title" className="text-xl font-semibold">{worker.fullNameEn}</h2><p className="text-sm text-slate-600">{worker.workerCode} · Contract lifecycle</p></div><button type="button" autoFocus disabled={busy} onClick={onClose} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50">Close</button></header>
    <ContractLifecyclePanel workerId={worker.id} onChanged={onChanged} onBusyChange={setBusy} />
  </dialog>;
}
