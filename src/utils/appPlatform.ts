export const APP_VERSION = '1.0.0';

export interface PlatformProbe {
  userAgent?: string;
  protocol?: string;
  referrer?: string;
  search?: string;
  hasCapacitorNative?: boolean;
}

/**
 * Returns true when running inside the compiled Android APK (Capacitor or TWA)
 * or when explicitly previewed with ?native=1.
 * Used to hide all web-only "Instalar App / Descargar en tu teléfono" prompts inside the APK.
 */
export function detectNativeApp(probe: PlatformProbe): boolean {
  if (probe.hasCapacitorNative) return true;

  const ua = probe.userAgent ?? '';
  if (/OpticaDualAPK/i.test(ua)) return true;

  const protocol = (probe.protocol ?? '').toLowerCase();
  if (protocol === 'capacitor:' || protocol === 'ionic:') return true;

  const referrer = (probe.referrer ?? '').toLowerCase();
  if (referrer.startsWith('android-app://')) return true;

  if (probe.search) {
    const params = new URLSearchParams(probe.search.startsWith('?') ? probe.search : `?${probe.search}`);
    if (params.get('native') === '1') return true;
  }

  return false;
}

export function isNativeAppRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  }).Capacitor;
  const hasCapacitorNative = Boolean(
    cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()
  );
  return detectNativeApp({
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    protocol: window.location?.protocol,
    referrer: typeof document !== 'undefined' ? document.referrer : '',
    search: window.location?.search,
    hasCapacitorNative,
  });
}

function parseSemver(input: string): [number, number, number] {
  const clean = input.trim().replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((p) => {
    const n = Number.parseInt(p, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

/**
 * Compares two semantic version strings (e.g. '1.0.0' vs 'v1.1.0').
 * Returns 1 if `candidate` is newer than `current`, 0 if equal, -1 if older.
 */
export function compareSemver(current: string, candidate: string): -1 | 0 | 1 {
  const a = parseSemver(current);
  const b = parseSemver(candidate);
  for (let i = 0; i < 3; i += 1) {
    if (b[i] > a[i]) return 1;
    if (b[i] < a[i]) return -1;
  }
  return 0;
}
