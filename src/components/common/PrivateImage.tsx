import React, { useEffect, useRef, useState } from 'react';
import { getAuthToken } from '../../lib/api';
import {
  fetchAuthenticatedDataUrl,
  getCachedAuthenticatedDataUrl,
} from '../../lib/private-file';

interface PrivateImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
}

// Remember if cookie-based <img> requests failed (e.g. cross-site iframe) so later images
// use the cached Bearer path immediately instead of triggering repeated 401 round-trips.
let preferBearerForPrivateFiles = false;

export function PrivateImage({ src, onError, decoding = 'async', loading = 'lazy', ...props }: PrivateImageProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const isPrivateApiFile = src.startsWith('/api/files/');
  const syncCached = isPrivateApiFile ? getCachedAuthenticatedDataUrl(src) : null;
  const shouldStartWithBearer =
    preferBearerForPrivateFiles && isPrivateApiFile && Boolean(getAuthToken());

  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(
    syncCached ?? (shouldStartWithBearer ? undefined : src)
  );
  const [triedBearerFallback, setTriedBearerFallback] = useState<boolean>(
    Boolean(syncCached) || shouldStartWithBearer
  );

  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    const cachedNow = isPrivateApiFile ? getCachedAuthenticatedDataUrl(src) : null;
    if (cachedNow) {
      setResolvedSrc(cachedNow);
      setTriedBearerFallback(true);
      return;
    }

    if (preferBearerForPrivateFiles && isPrivateApiFile && getAuthToken()) {
      setTriedBearerFallback(true);
      setResolvedSrc(undefined);
      const load = () => void fetchAuthenticatedDataUrl(src)
        .then((dataUrl) => {
          if (active) setResolvedSrc(dataUrl);
        })
        .catch(() => {
          if (active) {
            setFailed(true);
            setResolvedSrc(undefined);
          }
        });
      if (loading === 'lazy' && imageRef.current && typeof IntersectionObserver !== 'undefined') {
        const observer = new IntersectionObserver(entries => {
          if (!entries.some(entry => entry.isIntersecting)) return;
          observer.disconnect();
          load();
        }, { rootMargin: '250px' });
        observer.observe(imageRef.current);
        return () => { active = false; observer.disconnect(); };
      }
      load();
    } else {
      setResolvedSrc(src);
      setTriedBearerFallback(false);
    }

    return () => {
      active = false;
    };
  }, [src, isPrivateApiFile, loading]);

  const handleError = (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
    if (!triedBearerFallback && isPrivateApiFile && getAuthToken()) {
      preferBearerForPrivateFiles = true;
      setTriedBearerFallback(true);
      void fetchAuthenticatedDataUrl(src)
        .then((dataUrl) => setResolvedSrc(dataUrl))
        .catch(() => {
          setFailed(true);
          onError?.(e);
        });
      return;
    }
    setFailed(true);
    onError?.(e);
  };

  if (failed) {
    return (
      <div
        role="img"
        aria-label={props.alt || 'Image unavailable'}
        className={`flex items-center justify-center bg-slate-100 text-[11px] font-medium text-slate-400 ${props.className || ''}`}
      >
        No Photo
      </div>
    );
  }

  return (
    <img
      {...props}
      ref={imageRef}
      loading={loading}
      decoding={decoding}
      data-private-src={isPrivateApiFile ? src : undefined}
      src={resolvedSrc}
      onError={handleError}
    />
  );
}
