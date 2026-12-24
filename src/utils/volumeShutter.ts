export type VolumeShutterDirection = 'up' | 'down' | 'camera';

export interface ShutterKeyInput {
  key?: string;
  code?: string;
  keyCode?: number;
  repeat?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  targetTagName?: string;
  targetIsContentEditable?: boolean;
}

export const VOLUME_SHUTTER_DEBOUNCE_MS = 380;

const VOLUME_UP_KEYS = new Set([
  'AudioVolumeUp',
  'VolumeUp',
  'MediaVolumeUp',
  'MediaTrackNext',
]);

const VOLUME_DOWN_KEYS = new Set([
  'AudioVolumeDown',
  'VolumeDown',
  'MediaVolumeDown',
  'MediaTrackPrevious',
]);

const CAMERA_KEYS = new Set(['Camera', 'CameraFocus']);

/**
 * Detects whether a keyboard/remote event represents a hardware volume button,
 * dedicated camera shutter key, or Bluetooth selfie remote (e.g. AB Shutter3).
 */
export function matchVolumeShutterKey(input: ShutterKeyInput): VolumeShutterDirection | null {
  if (input.repeat || input.metaKey || input.ctrlKey || input.altKey) {
    return null;
  }

  const tag = (input.targetTagName ?? '').toUpperCase();
  if (input.targetIsContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return null;
  }

  const key = input.key ?? '';
  const code = input.code ?? '';
  const kc = input.keyCode ?? 0;

  if (VOLUME_UP_KEYS.has(key) || VOLUME_UP_KEYS.has(code) || kc === 24 || kc === 175) {
    return 'up';
  }
  if (VOLUME_DOWN_KEYS.has(key) || VOLUME_DOWN_KEYS.has(code) || kc === 25 || kc === 174) {
    return 'down';
  }
  if (CAMERA_KEYS.has(key) || CAMERA_KEYS.has(code) || kc === 27) {
    return 'camera';
  }

  return null;
}

/**
 * Pure debounce check so holding or double-bouncing a physical volume key
 * cannot fire duplicate photos back-to-back.
 */
export function shouldFireVolumeShutter(
  lastTriggerMs: number,
  nowMs: number,
  debounceMs = VOLUME_SHUTTER_DEBOUNCE_MS
): boolean {
  if (nowMs < lastTriggerMs) return true;
  return nowMs - lastTriggerMs >= debounceMs;
}
