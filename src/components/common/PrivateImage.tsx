import React, { useEffect, useState } from 'react';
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

export function PrivateImage({ src, onError, decoding = 'async', ...props }: PrivateImageProps) {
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

  useEffect(() => {
    let active = true;
    const cachedNow = isPrivateApiFile ? getCachedAuthenticatedDataUrl(src) : null;
    if (cachedNow) {
      setResolvedSrc(cachedNow);
      setTriedBearerFallback(true);
      return;
    }

    if (preferBearerForPrivateFiles && isPrivateApiFile && getAuthToken()) {
      setTriedBearerFallback(true);
      setResolvedSrc(undefined);
      void fetchAuthenticatedDataUrl(src)
        .then((dataUrl) => {
          if (active) setResolvedSrc(dataUrl);
        })
        .catch(() => {
          if (active) setResolvedSrc(src);
        });
    } else {
      setResolvedSrc(src);
      setTriedBearerFallback(false);
    }

    return () => {
      active = false;
    };
  }, [src, isPrivateApiFile]);

  const handleError = (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
    if (!triedBearerFallback && isPrivateApiFile && getAuthToken()) {
      preferBearerForPrivateFiles = true;
      setTriedBearerFallback(true);
      void fetchAuthenticatedDataUrl(src)
        .then((dataUrl) => setResolvedSrc(dataUrl))
        .catch(() => {
          onError?.(e);
        });
      return;
    }
    onError?.(e);
  };

  return (
    <img
      {...props}
      decoding={decoding}
      data-private-src={isPrivateApiFile ? src : undefined}
      src={resolvedSrc}
      onError={handleError}
    />
  );
}
