import { isNativeAppRuntime } from './appPlatform.ts';

const SERVER_URL_STORAGE_KEY = 'optica_dual_server_url';

export function normalizeServerUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.hostname === 'localhost' && !parsed.port) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getSavedServerUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (stored) {
      const clean = normalizeServerUrl(stored);
      if (clean) return clean;
    }
  } catch {
    // Ignore storage errors
  }
  const envUrl = (import.meta.env?.VITE_SERVER_URL as string | undefined) ?? '';
  return normalizeServerUrl(envUrl);
}

export function saveServerUrl(raw: string): string | null {
  const clean = normalizeServerUrl(raw);
  if (typeof window !== 'undefined') {
    try {
      if (clean) {
        window.localStorage.setItem(SERVER_URL_STORAGE_KEY, clean);
      } else {
        window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
  return clean;
}

export function isBundledApkRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const { hostname, port, protocol } = window.location;
  if (protocol === 'capacitor:' || protocol === 'ionic:') return true;
  const isPortlessLocalhost = (hostname === 'localhost' || hostname === '127.0.0.1') && !port;
  return isNativeAppRuntime() && isPortlessLocalhost;
}

export function isPreviewAuthUrl(raw: string): boolean {
  return /\/\/ais-(pre|dev)-[^/]+\.run\.app/i.test(raw.trim());
}

/**
 * Returns the backend origin for REST/WebSocket calls.
 * - On Web/PWA: always returns current window.location.origin.
 * - Inside a bundled offline APK (https://localhost): returns the user-configured
 *   public HTTPS server URL (or null if none is set yet).
 */
export function resolveBackendOrigin(): string | null {
  if (typeof window === 'undefined') return null;
  if (!isBundledApkRuntime()) {
    return window.location.origin;
  }
  return getSavedServerUrl();
}

export function buildApiUrl(path: string): string | null {
  const origin = resolveBackendOrigin();
  if (!origin) return null;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${origin}${cleanPath}`;
}

export function buildWebSocketUrl(originOverride?: string | null): string | null {
  const origin = originOverride ? normalizeServerUrl(originOverride) : resolveBackendOrigin();
  if (!origin) return null;
  const wsProto = origin.startsWith('https://') ? 'wss://' : 'ws://';
  const host = origin.replace(/^https?:\/\//, '');
  return `${wsProto}${host}/ws`;
}
