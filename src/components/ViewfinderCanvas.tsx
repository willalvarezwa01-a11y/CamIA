import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { CameraOff, Sparkles, X } from 'lucide-react';
import {
  aspectRatioToNumber,
  buildCssFilterString,
  computeCropRect,
  computeLumaHistogram,
  formatZoomLabel,
  type CameraSettings,
} from '../utils/cameraMath.ts';
import { renderRealCapture, type CaptureOutput } from '../utils/imageProcessor.ts';

export type SceneSourceMode = 'camera' | 'demo_portrait' | 'demo_street';

export interface HardwareCapabilitiesInfo {
  hasTorch: boolean;
  hasManualFocus: boolean;
  focusMin: number;
  focusMax: number;
  focusStep: number;
  hasExposureComp: boolean;
  evMin: number;
  evMax: number;
  evStep: number;
  hasKelvin: boolean;
  kelvinMin: number;
  kelvinMax: number;
  hasHardwareZoom: boolean;
  zoomMin: number;
  zoomMax: number;
  hasImageCapture: boolean;
  sensorWidth: number;
  sensorHeight: number;
}

export const EMPTY_HARDWARE_CAPS: HardwareCapabilitiesInfo = {
  hasTorch: false,
  hasManualFocus: false,
  focusMin: 0,
  focusMax: 1,
  focusStep: 0.05,
  hasExposureComp: false,
  evMin: -2,
  evMax: 2,
  evStep: 0.1,
  hasKelvin: false,
  kelvinMin: 2800,
  kelvinMax: 7000,
  hasHardwareZoom: false,
  zoomMin: 1,
  zoomMax: 4,
  hasImageCapture: false,
  sensorWidth: 0,
  sensorHeight: 0,
};

export interface ViewfinderHandle {
  capturePhoto: () => Promise<CaptureOutput | null>;
  captureBurstFrames: (count?: number) => Promise<string[]>;
  getFocusPoint: () => { x: number; y: number };
  grabPreviewFrame: (maxWidth?: number) => string | null;
}

interface ViewfinderCanvasProps {
  settings: CameraSettings;
  sceneSource: SceneSourceMode;
  onSceneSourceChange: (mode: SceneSourceMode) => void;
  countdownSeconds: number | null;
  flashActive: boolean;
  coachTip: {
    sceneType: string;
    lightingNote: string;
    coachingTip: string;
    recommendedPresetId: string;
  } | null;
  onApplyCoachTip: () => void;
  onDismissCoachTip: () => void;
  histogramCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onHardwareSupportChange?: (info: HardwareCapabilitiesInfo) => void;
  viewfinderRef: React.RefObject<ViewfinderHandle | null>;
}

const DEMO_SCENES: Record<'demo_portrait' | 'demo_street', { src: string; label: string }> = {
  demo_portrait: {
    src: '/src/assets/images/sample_portrait_scene_1798088109796.jpg',
    label: 'Estudio Retrato',
  },
  demo_street: {
    src: '/src/assets/images/sample_street_scene_1798088109765.jpg',
    label: 'Nocturno Urbano',
  },
};

export const ViewfinderCanvas: React.FC<ViewfinderCanvasProps> = ({
  settings,
  sceneSource,
  onSceneSourceChange,
  countdownSeconds,
  flashActive,
  coachTip,
  onApplyCoachTip,
  onDismissCoachTip,
  histogramCanvasRef,
  onHardwareSupportChange,
  viewfinderRef,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const demoImgRef = useRef<HTMLImageElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onHardwareSupportRef = useRef(onHardwareSupportChange);
  onHardwareSupportRef.current = onHardwareSupportChange;

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [streamDims, setStreamDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);
  const [portraitFocus, setPortraitFocus] = useState<{ x: number; y: number }>({ x: 50, y: 40 });
  const [tiltDeg, setTiltDeg] = useState<number>(0);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      trackRef.current = null;
    }
    setCameraReady(false);
    setStreamDims({ w: 0, h: 0 });
  }, []);

  // Open real phone camera stream cleanly (balanced 1080p preview; ImageCapture takes full sensor res)
  useEffect(() => {
    if (sceneSource !== 'camera') {
      stopStream();
      setCameraError(null);
      onHardwareSupportRef.current?.(EMPTY_HARDWARE_CAPS);
      return;
    }

    let cancelled = false;
    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Este navegador no permite acceso directo a la cámara.');
        return;
      }
      try {
        stopStream();
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: settingsRef.current.facingMode },
              width: { ideal: 4096 },
              height: { ideal: 3072 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: settingsRef.current.facingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0] ?? null;
        trackRef.current = track;

        let sensorW = 0;
        let sensorH = 0;
        const hasIC = typeof window !== 'undefined' && 'ImageCapture' in window;
        const nextCaps: HardwareCapabilitiesInfo = {
          ...EMPTY_HARDWARE_CAPS,
          hasImageCapture: hasIC,
        };

        if (track && typeof track.getSettings === 'function') {
          const ts = track.getSettings();
          sensorW = ts.width ?? 0;
          sensorH = ts.height ?? 0;
        }
        if (track && typeof track.getCapabilities === 'function') {
          const raw = track.getCapabilities() as Record<string, unknown>;
          const widthCap = raw.width as { max?: number } | undefined;
          const heightCap = raw.height as { max?: number } | undefined;
          if (widthCap?.max && heightCap?.max) {
            sensorW = Math.max(sensorW, widthCap.max);
            sensorH = Math.max(sensorH, heightCap.max);
          }
          nextCaps.hasTorch = Boolean(raw.torch);
          if (Array.isArray(raw.focusMode) && raw.focusMode.includes('manual') && raw.focusDistance) {
            const fd = raw.focusDistance as { min?: number; max?: number; step?: number };
            nextCaps.hasManualFocus = true;
            nextCaps.focusMin = fd.min ?? 0;
            nextCaps.focusMax = fd.max ?? 1;
            nextCaps.focusStep = fd.step ?? 0.05;
          }
          if (raw.exposureCompensation) {
            const ev = raw.exposureCompensation as { min?: number; max?: number; step?: number };
            nextCaps.hasExposureComp = true;
            nextCaps.evMin = ev.min ?? -2;
            nextCaps.evMax = ev.max ?? 2;
            nextCaps.evStep = ev.step ?? 0.1;
          }
          if (
            Array.isArray(raw.whiteBalanceMode) &&
            raw.whiteBalanceMode.includes('manual') &&
            raw.colorTemperature
          ) {
            const ct = raw.colorTemperature as { min?: number; max?: number };
            nextCaps.hasKelvin = true;
            nextCaps.kelvinMin = ct.min ?? 2800;
            nextCaps.kelvinMax = ct.max ?? 7000;
          }
          if (raw.zoom) {
            const z = raw.zoom as { min?: number; max?: number };
            nextCaps.hasHardwareZoom = true;
            nextCaps.zoomMin = z.min ?? 1;
            nextCaps.zoomMax = Math.min(4, z.max ?? 4);
          }
        }
        // Query real hardware max still-photo megapixels when ImageCapture is available
        if (track && hasIC) {
          try {
            const ImageCaptureCtor = (
              window as unknown as {
                ImageCapture: new (t: MediaStreamTrack) => {
                  getPhotoCapabilities?: () => Promise<{
                    imageWidth?: { max?: number };
                    imageHeight?: { max?: number };
                  }>;
                };
              }
            ).ImageCapture;
            const ic = new ImageCaptureCtor(track);
            if (typeof ic.getPhotoCapabilities === 'function') {
              const pCaps = await ic.getPhotoCapabilities();
              if (pCaps?.imageWidth?.max && pCaps?.imageHeight?.max) {
                sensorW = Math.max(sensorW, pCaps.imageWidth.max);
                sensorH = Math.max(sensorH, pCaps.imageHeight.max);
              }
            }
          } catch {
            // Some browsers expose ImageCapture without getPhotoCapabilities
          }
        }
        nextCaps.sensorWidth = sensorW;
        nextCaps.sensorHeight = sensorH;
        onHardwareSupportRef.current?.(nextCaps);

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (!cancelled) {
            setStreamDims({
              w: videoRef.current.videoWidth || sensorW,
              h: videoRef.current.videoHeight || sensorH,
            });
          }
        }
        if (!cancelled) {
          setCameraError(null);
          setCameraReady(true);
        }
      } catch {
        if (!cancelled) {
          setCameraError('Permiso de cámara no disponible en este dispositivo.');
          setCameraReady(false);
        }
      }
    }

    startCamera();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [sceneSource, settings.facingMode, stopStream]);

  // Apply REAL supported hardware constraints directly to the phone camera track
  useEffect(() => {
    const track = trackRef.current;
    if (sceneSource !== 'camera' || !cameraReady || !track || typeof track.getCapabilities !== 'function') {
      return;
    }
    const caps = track.getCapabilities() as Record<string, unknown>;
    const advanced: Record<string, unknown> = {};

    if (caps.torch) {
      advanced.torch = settings.torchEnabled;
    }
    if (caps.exposureCompensation) {
      advanced.exposureCompensation = settings.hardwareExposureEv;
    }
    if (caps.zoom) {
      const zCap = caps.zoom as { min?: number; max?: number };
      advanced.zoom = Math.max(zCap.min ?? 1, Math.min(zCap.max ?? 4, settings.zoom));
    }
    if (Array.isArray(caps.focusMode)) {
      if (settings.hardwareFocusDistance >= 0 && caps.focusMode.includes('manual') && caps.focusDistance) {
        advanced.focusMode = 'manual';
        advanced.focusDistance = settings.hardwareFocusDistance;
      } else if (caps.focusMode.includes('continuous')) {
        advanced.focusMode = 'continuous';
      }
    }
    if (Array.isArray(caps.whiteBalanceMode) && caps.colorTemperature) {
      if (settings.hardwareKelvin > 0 && caps.whiteBalanceMode.includes('manual')) {
        advanced.whiteBalanceMode = 'manual';
        advanced.colorTemperature = settings.hardwareKelvin;
      } else if (caps.whiteBalanceMode.includes('continuous')) {
        advanced.whiteBalanceMode = 'continuous';
      }
    }
    if (focusPoint && caps.pointsOfInterest) {
      advanced.pointsOfInterest = [{ x: focusPoint.x / 100, y: focusPoint.y / 100 }];
    }

    if (Object.keys(advanced).length > 0) {
      track.applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] }).catch(() => {
        // Ignore unsupported hardware constraint combinations
      });
    }
  }, [
    sceneSource,
    cameraReady,
    settings.torchEnabled,
    settings.hardwareExposureEv,
    settings.hardwareKelvin,
    settings.hardwareFocusDistance,
    settings.zoom,
    focusPoint,
  ]);

  // Electronic horizon level (only active when user enables it)
  useEffect(() => {
    if (!settings.horizonLevel) return;
    const handler = (e: DeviceOrientationEvent) => {
      if (typeof e.gamma === 'number') {
        const clamped = Math.max(-25, Math.min(25, e.gamma));
        setTiltDeg(Number(clamped.toFixed(1)));
      }
    };
    window.addEventListener('deviceorientation', handler, { passive: true });
    return () => window.removeEventListener('deviceorientation', handler);
  }, [settings.horizonLevel]);

  const getActiveMediaElement = useCallback((): HTMLVideoElement | HTMLImageElement | null => {
    if (sceneSource === 'camera') {
      if (videoRef.current && cameraReady && videoRef.current.videoWidth > 0) {
        return videoRef.current;
      }
      return null;
    }
    if (demoImgRef.current && demoImgRef.current.complete && demoImgRef.current.naturalWidth > 0) {
      return demoImgRef.current;
    }
    return null;
  }, [sceneSource, cameraReady]);

  // ZERO-OVERHEAD overlays: Runs ONLY if Histogram, Focus Peaking, or Zebras are explicitly turned ON!
  const needsOverlayLoop = settings.showHistogram || settings.focusPeaking || settings.zebraWarnings;
  useEffect(() => {
    const overlay = overlayCanvasRef.current;
    if (!needsOverlayLoop) {
      if (overlay) {
        const ctx = overlay.getContext('2d');
        ctx?.clearRect(0, 0, overlay.width, overlay.height);
      }
      return;
    }

    const scratch = document.createElement('canvas');
    const sCtx = scratch.getContext('2d', { willReadFrequently: true });
    if (!sCtx) return;

    const tick = () => {
      const el = getActiveMediaElement();
      if (!el) return;
      const cur = settingsRef.current;
      const srcW = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
      const srcH = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
      if (!srcW || !srcH) return;

      const needSpatial = cur.focusPeaking || cur.zebraWarnings;
      const w = needSpatial ? 240 : 96;
      const h = Math.max(54, Math.round((w * srcH) / srcW));
      scratch.width = w;
      scratch.height = h;
      sCtx.drawImage(el, 0, 0, w, h);
      const rgba = sCtx.getImageData(0, 0, w, h).data;

      // Draw live histogram directly onto canvas ref (0 React state updates!)
      if (cur.showHistogram && histogramCanvasRef.current) {
        const hCanvas = histogramCanvasRef.current;
        const hCtx = hCanvas.getContext('2d');
        if (hCtx) {
          const bins = computeLumaHistogram(rgba, 32);
          const cw = hCanvas.width;
          const ch = hCanvas.height;
          hCtx.clearRect(0, 0, cw, ch);
          hCtx.fillStyle = 'rgba(255,255,255,0.06)';
          hCtx.fillRect(cw * 0.25, 0, 1, ch);
          hCtx.fillRect(cw * 0.5, 0, 1, ch);
          hCtx.fillRect(cw * 0.75, 0, 1, ch);
          const barW = cw / bins.length;
          hCtx.fillStyle = 'rgba(245, 158, 11, 0.78)';
          for (let i = 0; i < bins.length; i += 1) {
            const barH = Math.max(2, bins[i] * (ch - 4));
            hCtx.fillRect(i * barW, ch - barH, Math.max(1, barW - 1), barH);
          }
        }
      }

      // Focus Peaking & Zebras (only when enabled)
      if (!overlay) return;
      if (!needSpatial) {
        const oCtx = overlay.getContext('2d');
        oCtx?.clearRect(0, 0, overlay.width, overlay.height);
        return;
      }
      overlay.width = w;
      overlay.height = h;
      const oCtx = overlay.getContext('2d');
      if (!oCtx) return;
      const out = oCtx.createImageData(w, h);
      const d = out.data;

      for (let y = 1; y < h - 1; y += 1) {
        for (let x = 1; x < w - 1; x += 1) {
          const idx = (y * w + x) * 4;
          if (cur.zebraWarnings && rgba[idx] >= 245 && rgba[idx + 1] >= 245 && rgba[idx + 2] >= 245) {
            if ((x + y) % 4 === 0) {
              d[idx] = 244;
              d[idx + 1] = 63;
              d[idx + 2] = 94;
              d[idx + 3] = 210;
              continue;
            }
          }
          if (cur.focusPeaking) {
            const lL = rgba[idx - 4] * 0.3 + rgba[idx - 3] * 0.59 + rgba[idx - 2] * 0.11;
            const lR = rgba[idx + 4] * 0.3 + rgba[idx + 5] * 0.59 + rgba[idx + 6] * 0.11;
            const lU = rgba[idx - w * 4] * 0.3 + rgba[idx - w * 4 + 1] * 0.59 + rgba[idx - w * 4 + 2] * 0.11;
            const lD = rgba[idx + w * 4] * 0.3 + rgba[idx + w * 4 + 1] * 0.59 + rgba[idx + w * 4 + 2] * 0.11;
            if (Math.abs(lR - lL) + Math.abs(lD - lU) > 105) {
              d[idx] = 251;
              d[idx + 1] = 191;
              d[idx + 2] = 36;
              d[idx + 3] = 230;
            }
          }
        }
      }
      oCtx.putImageData(out, 0, 0);
    };

    tick();
    const id = window.setInterval(tick, 320);
    return () => window.clearInterval(id);
  }, [needsOverlayLoop, getActiveMediaElement, histogramCanvasRef]);

  // Clear focus reticle softly after 2.2s
  useEffect(() => {
    if (!focusPoint) return;
    const t = window.setTimeout(() => setFocusPoint(null), 2200);
    return () => window.clearTimeout(t);
  }, [focusPoint]);

  useImperativeHandle(
    viewfinderRef,
    () => ({
      capturePhoto: async () => {
        const el = getActiveMediaElement();
        if (!el) return null;
        const cur = settingsRef.current;
        return renderRealCapture(el, {
          track: sceneSource === 'camera' ? trackRef.current : null,
          aspectRatio: cur.aspectRatio,
          zoom: cur.zoom,
          mirror: sceneSource === 'camera' && cur.facingMode === 'user',
          adjustments: cur,
          resolutionMode: cur.resolutionMode,
          qualityTier: cur.qualityTier,
          sourceKind: sceneSource === 'camera' ? 'camera' : 'demo',
        });
      },
      captureBurstFrames: async (count = 4) => {
        const el = getActiveMediaElement();
        if (!el) return [];
        const cur = settingsRef.current;
        const srcW = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
        const srcH = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
        if (!srcW || !srcH) return [];

        const crop = computeCropRect(srcW, srcH, cur.aspectRatio, cur.zoom);
        const maxSide = 2560;
        const scale = Math.min(1, maxSide / Math.max(crop.sw, crop.sh));
        const outW = Math.max(2, Math.round(crop.sw * scale));
        const outH = Math.max(2, Math.round(crop.sh * scale));

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return [];

        const frames: string[] = [];
        for (let i = 0; i < count; i += 1) {
          ctx.save();
          if (sceneSource === 'camera' && cur.facingMode === 'user') {
            ctx.translate(outW, 0);
            ctx.scale(-1, 1);
          }
          ctx.drawImage(el, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);
          ctx.restore();
          frames.push(canvas.toDataURL('image/jpeg', 0.94));
          if (i < count - 1) {
            await new Promise((r) => window.setTimeout(r, 65));
          }
        }
        return frames;
      },
      getFocusPoint: () => ({
        x: Math.max(0.1, Math.min(0.9, portraitFocus.x / 100)),
        y: Math.max(0.1, Math.min(0.9, portraitFocus.y / 100)),
      }),
      grabPreviewFrame: (maxWidth = 420) => {
        const el = getActiveMediaElement();
        if (!el) return null;
        const cur = settingsRef.current;
        const srcW = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
        const srcH = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
        if (!srcW || !srcH) return null;

        const targetAspect = aspectRatioToNumber(cur.aspectRatio, srcW, srcH);
        const outW = maxWidth;
        const outH = Math.max(2, Math.round(maxWidth / targetAspect));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        const crop = computeCropRect(srcW, srcH, cur.aspectRatio, cur.zoom);
        const f = buildCssFilterString(cur);
        ctx.save();
        if (f !== 'none') ctx.filter = f;
        if (sceneSource === 'camera' && cur.facingMode === 'user') {
          ctx.translate(outW, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(el, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);
        ctx.restore();

        return canvas.toDataURL('image/jpeg', 0.52);
      },
    }),
    [getActiveMediaElement, sceneSource, portraitFocus]
  );

  const cssFilter = buildCssFilterString(settings);
  const mirrorTransform = sceneSource === 'camera' && settings.facingMode === 'user' ? 'scaleX(-1)' : '';
  const zoomScale = settings.zoom > 1.01 ? `scale(${settings.zoom.toFixed(2)})` : '';
  const combinedTransform = [mirrorTransform, zoomScale].filter(Boolean).join(' ') || undefined;

  const frameAspectClass =
    settings.aspectRatio === '16:9'
      ? 'aspect-video'
      : settings.aspectRatio === '4:3'
        ? 'aspect-[4/3]'
        : settings.aspectRatio === '1:1'
          ? 'aspect-square'
          : settings.aspectRatio === '3:4'
            ? 'aspect-[3/4]'
            : 'h-full w-full';

  const handleTapToFocus = (e: React.MouseEvent<HTMLDivElement>) => {
    if (cameraError && sceneSource === 'camera') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(10, Math.min(90, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(10, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100));
    setFocusPoint({ x, y });
    setPortraitFocus({ x, y });
  };

  const dimsLabel =
    sceneSource === 'camera'
      ? streamDims.w > 0
        ? `${streamDims.w}×${streamDims.h}`
        : cameraError
          ? 'Sin señal'
          : 'Iniciando…'
      : DEMO_SCENES[sceneSource].label;

  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-black p-1 sm:p-2.5"
      data-testid="viewfinder-stage"
    >
      <div
        onClick={handleTapToFocus}
        className={`relative flex min-h-0 min-w-0 max-h-full max-w-full cursor-crosshair items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black ${frameAspectClass}`}
      >
        {sceneSource === 'camera' ? (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth > 0) setStreamDims({ w: v.videoWidth, h: v.videoHeight });
              }}
              className="h-full w-full object-cover"
              style={{
                filter: cssFilter === 'none' ? undefined : cssFilter,
                transform: combinedTransform,
              }}
            />
            {cameraError && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-0 z-10 flex cursor-default flex-col items-center justify-center overflow-y-auto bg-[#0D0D10] p-4 text-center sm:p-6"
              >
                <CameraOff className="h-9 w-9 shrink-0 text-zinc-400 sm:h-10 sm:w-10" aria-hidden="true" />
                <p className="mt-2.5 max-w-xs text-sm font-medium text-zinc-200">{cameraError}</p>
                <p className="mt-1 max-w-xs text-xs text-zinc-400">
                  Abre esta página en tu teléfono con HTTPS o prueba una escena de ejemplo.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSceneSourceChange('demo_portrait')}
                    className="min-h-[44px] rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
                  >
                    Probar Retrato
                  </button>
                  <button
                    type="button"
                    onClick={() => onSceneSourceChange('demo_street')}
                    className="min-h-[44px] rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-white/10"
                  >
                    Probar Nocturna
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <img
            ref={demoImgRef}
            src={DEMO_SCENES[sceneSource].src}
            alt={DEMO_SCENES[sceneSource].label}
            referrerPolicy="no-referrer"
            className="h-full w-full object-contain"
            style={{
              filter: cssFilter === 'none' ? undefined : cssFilter,
              transform: combinedTransform,
            }}
          />
        )}

        {/* Focus Peaking & Zebra Overlay (empty & zero cost unless enabled) */}
        <canvas
          ref={overlayCanvasRef}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          style={{ imageRendering: 'pixelated' }}
        />

        {/* Composition Grid Overlays */}
        {settings.gridMode === 'thirds' && (
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
            <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
            <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
            <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
          </div>
        )}
        {settings.gridMode === 'golden' && (
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute left-[38.2%] top-0 bottom-0 w-px bg-amber-400/30" />
            <div className="absolute left-[61.8%] top-0 bottom-0 w-px bg-amber-400/30" />
            <div className="absolute top-[38.2%] left-0 right-0 h-px bg-amber-400/30" />
            <div className="absolute top-[61.8%] left-0 right-0 h-px bg-amber-400/30" />
          </div>
        )}
        {settings.gridMode === 'crosshair' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-8 w-px bg-amber-400/70" />
            <div className="absolute h-px w-8 bg-amber-400/70" />
          </div>
        )}

        {/* Electronic Horizon Level */}
        {settings.horizonLevel && !(cameraError && sceneSource === 'camera') && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className={`h-0.5 w-16 rounded-full ${
                Math.abs(tiltDeg) <= 1.2 ? 'bg-amber-400' : 'bg-white/75'
              }`}
              style={{ transform: `rotate(${tiltDeg}deg)` }}
            />
          </div>
        )}

        {/* Tap-to-Focus AF Reticle */}
        {focusPoint && !(cameraError && sceneSource === 'camera') && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${focusPoint.x}%`, top: `${focusPoint.y}%` }}
            data-testid="focus-reticle"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-lg border-2 border-amber-400">
              <div className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            </div>
          </div>
        )}

        {/* Subtle optical vignette preview */}
        {settings.vignette > 2 && (
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: `radial-gradient(circle, transparent 45%, rgba(0,0,0,${(
                (settings.vignette / 100) *
                0.65
              ).toFixed(2)}) 100%)`,
            }}
          />
        )}

        {/* Subtle live Portrait focus guide (tap anywhere to move subject focus!) */}
        {settings.shootingMode === 'portrait' && !(cameraError && sceneSource === 'camera') && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-amber-400/75"
            style={{
              left: `${portraitFocus.x}%`,
              top: `${portraitFocus.y}%`,
              width: '44%',
              height: '58%',
              boxShadow: '0 0 0 9999px rgba(0,0,0,0.16)',
            }}
          />
        )}

        {/* Clean, honest top HUD */}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 px-3 py-2.5 text-[11px] font-medium text-zinc-100">
          <span className="font-mono-tech truncate rounded-md bg-black/65 px-2 py-0.5">
            {dimsLabel} · {formatZoomLabel(settings.zoom)}
          </span>
          <span className="whitespace-nowrap shrink-0 rounded-md bg-black/65 px-2 py-0.5 text-amber-300">
            {settings.shootingMode === 'portrait'
              ? 'Retrato'
              : settings.shootingMode === 'night'
                ? 'Nocturno 4×'
                : settings.presetId === 'original'
                  ? 'Foto'
                  : 'Con filtro'}
          </span>
        </div>

        {/* Countdown Overlay */}
        {countdownSeconds !== null && countdownSeconds > 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35">
            <span className="font-mono-tech text-7xl font-bold text-white">{countdownSeconds}</span>
          </div>
        )}

        {/* Crisp Shutter Flash */}
        <div
          className={`pointer-events-none absolute inset-0 bg-white transition-opacity duration-100 ${
            flashActive ? 'opacity-80' : 'opacity-0'
          }`}
        />

        {/* AI Coach Floating Card (no heavy backdrop-blur on live video!) */}
        {coachTip && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-x-3 bottom-3 z-20 cursor-default rounded-xl border border-amber-400/40 bg-[#121216]/95 p-3.5 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs text-amber-400">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="font-semibold truncate">{coachTip.sceneType}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-zinc-400 truncate">{coachTip.lightingNote}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-zinc-100">{coachTip.coachingTip}</p>
              </div>
              <button
                type="button"
                onClick={onDismissCoachTip}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
                aria-label="Cerrar consejo de IA"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              onClick={onApplyCoachTip}
              className="mt-2.5 min-h-[36px] rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
            >
              Aplicar ajuste sugerido
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
