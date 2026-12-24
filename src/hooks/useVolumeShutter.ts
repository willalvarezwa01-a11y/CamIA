import { useEffect, useRef } from 'react';
import {
  matchVolumeShutterKey,
  shouldFireVolumeShutter,
  VOLUME_SHUTTER_DEBOUNCE_MS,
  type VolumeShutterDirection,
} from '../utils/volumeShutter.ts';

export const VOLUME_SHUTTER_EVENT_NAME = 'optica:volume-shutter';

interface UseVolumeShutterOptions {
  enabled: boolean;
  onTrigger: (direction: VolumeShutterDirection) => void;
  debounceMs?: number;
}

/**
 * Listens for:
 * 1. Standard browser / Bluetooth remote volume & camera keys (keydown).
 * 2. Native Android APK bridge event `optica:volume-shutter` dispatched by MainActivity.kt
 *    so physical volume buttons trigger the shutter without moving the media volume slider.
 */
export function useVolumeShutter({
  enabled,
  onTrigger,
  debounceMs = VOLUME_SHUTTER_DEBOUNCE_MS,
}: UseVolumeShutterOptions) {
  const onTriggerRef = useRef(onTrigger);
  onTriggerRef.current = onTrigger;
  const lastFiredRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    const fire = (direction: VolumeShutterDirection) => {
      const now = Date.now();
      if (!shouldFireVolumeShutter(lastFiredRef.current, now, debounceMs)) {
        return;
      }
      lastFiredRef.current = now;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(30);
        } catch {
          // Ignore vibration errors on restricted browsers
        }
      }
      onTriggerRef.current(direction);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const dir = matchVolumeShutterKey({
        key: event.key,
        code: event.code,
        keyCode: event.keyCode,
        repeat: event.repeat,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        targetTagName: target?.tagName,
        targetIsContentEditable: Boolean(target?.isContentEditable),
      });
      if (!dir) return;
      event.preventDefault();
      event.stopPropagation();
      fire(dir);
    };

    const handleNativeBridge = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      const dir: VolumeShutterDirection =
        detail?.key === 'down' ? 'down' : detail?.key === 'camera' ? 'camera' : 'up';
      fire(dir);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener(VOLUME_SHUTTER_EVENT_NAME, handleNativeBridge);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener(VOLUME_SHUTTER_EVENT_NAME, handleNativeBridge);
    };
  }, [enabled, debounceMs]);
}
