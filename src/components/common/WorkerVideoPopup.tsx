import { useSearchParams } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { getAuthToken } from '../../lib/api';
import { useCompanyLocale } from '../../context/CompanyLocaleContext';

export function WorkerVideoPopup({ workerId }: { workerId: string }) {
  const { t } = useCompanyLocale();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); requestAnimationFrame(() => triggerRef.current?.focus()); };
  return <><button ref={triggerRef} type="button" onClick={() => setOpen(true)} className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white"><Play size={17} aria-hidden="true" />{t('Watch video')}</button>{open && <VideoDialog key={workerId} workerId={workerId} onClose={close} />}</>;
}
function VideoDialog({ workerId, onClose }: { workerId: string; onClose: () => void }) {
  const { t, isAr } = useCompanyLocale();
  const [params] = useSearchParams();
  const placement = params.get('placement');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const close = () => { const video = videoRef.current; if (video) { video.pause(); video.removeAttribute('src'); video.load(); } onClose(); };
  useEffect(() => {
    const dialog = dialogRef.current!; dialog.showModal();
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { dialog.close(); document.body.style.overflow = overflow; };
  }, []);
  useEffect(() => {
    const controller = new AbortController(); let active = true; let objectUrl = '';
    const video = videoRef.current;
    setSource(''); setError('');
    const token = getAuthToken();
    void fetch(`/api/workers/${encodeURIComponent(workerId)}/video${placement ? `?placement=${encodeURIComponent(placement)}` : ''}`, { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 404 ? 'No video uploaded' : [401,403].includes(response.status) ? 'You do not have access to this video.' : 'The video could not be played.');
        const blob = await response.blob(); if (!active) return;
        objectUrl = URL.createObjectURL(blob); setSource(objectUrl);
      }).catch(error => { if (active) setError(error.message === 'No video uploaded' || error.message === 'You do not have access to this video.' ? error.message : 'The video could not be played.'); });
    return () => {
      active = false; controller.abort();
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [workerId, revision]);
  return <dialog ref={dialogRef} dir={isAr ? 'rtl' : 'ltr'} aria-labelledby="worker-video-title" onCancel={event => { event.preventDefault(); close(); }} onClick={event => {
    if (event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  }} className="m-auto max-h-[95dvh] w-[94vw] max-w-3xl overflow-auto rounded-xl border border-slate-300 bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-950/75">
    <header className="mb-3 flex items-center justify-between gap-3"><h2 id="worker-video-title" className="text-lg font-semibold">{t('Worker video')}</h2><button type="button" autoFocus onClick={close} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">{t('Close video')}</button></header>
    {error ? <div className="grid min-h-48 place-content-center gap-3 p-6 text-center"><p role="alert">{t(error)}</p><button type="button" onClick={() => setRevision(value => value + 1)} className="rounded-lg border border-slate-300 px-3 py-2">{t('Try again')}</button></div> : <>{!source && <p role="status" className="p-6">{t('Loading video…')}</p>}<video ref={videoRef} src={source || undefined} controls playsInline preload="metadata" aria-label={t('Worker video')} onError={() => { if (source) setError('The video could not be played.'); }} className={source ? 'mx-auto max-h-[75dvh] max-w-full bg-slate-950 object-contain' : 'hidden'} /></>}
  </dialog>;
}
