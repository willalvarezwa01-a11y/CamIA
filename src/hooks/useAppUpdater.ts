import { useCallback, useEffect, useRef, useState } from 'react';
import { APP_VERSION, compareSemver, isNativeAppRuntime } from '../utils/appPlatform.ts';
import { buildApiUrl } from '../utils/serverUrl.ts';

export interface AppVersionPayload {
  version: string;
  apkUrl?: string | null;
  releaseUrl?: string | null;
  notes?: string | null;
  publishedAt?: string | null;
}

export type UpdateStatus = 'idle' | 'checking' | 'available' | 'up_to_date' | 'error';

export function useAppUpdater() {
  const [isNativeApk, setIsNativeApk] = useState(() => isNativeAppRuntime());
  const [status, setStatus] = useState<UpdateStatus>('idle');
  const [latestVersion, setLatestVersion] = useState<string>(APP_VERSION);
  const [apkUrl, setApkUrl] = useState<string | null>(null);
  const [releaseUrl, setReleaseUrl] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [swWaiting, setSwWaiting] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    setIsNativeApk(isNativeAppRuntime());
  }, []);

  // Watch Service Worker updates for Web/PWA and live-hosted Capacitor WebView reloads
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    let mounted = true;

    const bindRegistration = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting && mounted) {
        waitingWorkerRef.current = reg.waiting;
        setSwWaiting(true);
        setStatus('available');
      }
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller && mounted) {
            waitingWorkerRef.current = installing;
            setSwWaiting(true);
            setStatus('available');
          }
        });
      });
    };

    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (reg && mounted) bindRegistration(reg);
      })
      .catch(() => {
        // Ignore SW lookup failures in restricted contexts
      });

    return () => {
      mounted = false;
    };
  }, []);

  const checkForUpdates = useCallback(async (manual = false) => {
    if (manual) setStatus('checking');

    let foundSwUpdate = Boolean(waitingWorkerRef.current);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting) {
            waitingWorkerRef.current = reg.waiting;
            setSwWaiting(true);
            foundSwUpdate = true;
          }
        }
      } catch {
        // Ignore offline SW check errors
      }
    }

    const versionEndpoint = buildApiUrl('/api/app/version');
    if (!versionEndpoint) {
      if (manual) {
        setStatus(foundSwUpdate ? 'available' : 'up_to_date');
      }
      return;
    }

    try {
      const resp = await fetch(versionEndpoint, { cache: 'no-store' });
      if (!resp.ok) {
        if (manual) setStatus(foundSwUpdate ? 'available' : 'up_to_date');
        return;
      }
      const data = (await resp.json()) as AppVersionPayload;
      if (data.version) {
        setLatestVersion(data.version);
      }
      setApkUrl(data.apkUrl ?? null);
      setReleaseUrl(data.releaseUrl ?? null);
      setNotes(data.notes ?? null);

      const isNewer = Boolean(data.version && compareSemver(APP_VERSION, data.version) > 0);
      if (isNewer || foundSwUpdate) {
        setStatus('available');
      } else if (manual) {
        setStatus('up_to_date');
      }
    } catch {
      if (manual) {
        setStatus(foundSwUpdate ? 'available' : 'error');
      }
    }
  }, []);

  // Silent check once on launch
  useEffect(() => {
    const t = window.setTimeout(() => {
      void checkForUpdates(false);
    }, 1800);
    return () => window.clearTimeout(t);
  }, [checkForUpdates]);

  const applyUpdate = useCallback(() => {
    const newerApkLink = apkUrl || releaseUrl;
    if (isNativeApk && newerApkLink && compareSemver(APP_VERSION, latestVersion) > 0) {
      // Trigger direct APK download/update in Android installer
      const link = document.createElement('a');
      link.href = newerApkLink;
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }

    if (waitingWorkerRef.current) {
      waitingWorkerRef.current.postMessage({ type: 'SKIP_WAITING' });
    }
    window.setTimeout(() => {
      window.location.reload();
    }, 180);
  }, [apkUrl, releaseUrl, isNativeApk, latestVersion]);

  return {
    currentVersion: APP_VERSION,
    latestVersion,
    isNativeApk,
    status,
    swWaiting,
    apkUrl,
    releaseUrl,
    notes,
    hasUpdate: status === 'available',
    checkForUpdates,
    applyUpdate,
  };
}
