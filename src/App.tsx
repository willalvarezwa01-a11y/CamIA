import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  FlipHorizontal,
  Grid3X3,
  Image as ImageIcon,
  Link2,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Timer,
  WifiOff,
} from 'lucide-react';
import {
  clampAdjustments,
  DEFAULT_CAMERA_SETTINGS,
  estimateDataUrlBytes,
  formatMegapixels,
  formatZoomLabel,
  getPresetById,
  LUT_PRESETS,
  QUALITY_TIERS,
  RESOLUTION_OPTIONS,
  type AspectRatioMode,
  type CameraSettings,
  type GridOverlayMode,
  type OpticalAdjustments,
  type PresetId,
  type ShootingMode,
} from './utils/cameraMath.ts';
import {
  clearLegacyLocalStorage,
  deletePhotoFromDb,
  loadAllPhotos,
  putPhotoInDb,
  type CapturedPhoto,
} from './utils/galleryStore.ts';
import {
  runNightStackAndEnhance,
  runRealPhotoEnhancement,
} from './utils/imageProcessor.ts';
import { parsePairingQuery } from './utils/pairingLogic.ts';
import { buildApiUrl } from './utils/serverUrl.ts';
import { useDualSocket, type RemoteCapturedPayload } from './hooks/useDualSocket.ts';
import { useVolumeShutter } from './hooks/useVolumeShutter.ts';
import { useAppUpdater } from './hooks/useAppUpdater.ts';
import { useOnlineStatus } from './hooks/usePWAInstall.ts';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { PairingModal } from './components/PairingModal.tsx';
import {
  EMPTY_HARDWARE_CAPS,
  ViewfinderCanvas,
  type HardwareCapabilitiesInfo,
  type SceneSourceMode,
  type ViewfinderHandle,
} from './components/ViewfinderCanvas.tsx';
import { DarkroomEditorModal } from './components/DarkroomEditorModal.tsx';
import { RemoteControllerView } from './components/RemoteControllerView.tsx';
import { GalleryView } from './components/GalleryView.tsx';
import { LiveHistogram } from './components/LiveHistogram.tsx';

type AppTab = 'camera' | 'remote' | 'gallery';

const ASPECT_OPTIONS: Array<{ id: AspectRatioMode; label: string }> = [
  { id: 'native', label: 'Nativo' },
  { id: '3:4', label: '3:4' },
  { id: '4:3', label: '4:3' },
  { id: '16:9', label: '16:9' },
  { id: '1:1', label: '1:1' },
];
const GRID_OPTIONS: Array<{ id: GridOverlayMode; label: string }> = [
  { id: 'none', label: 'Sin guía' },
  { id: 'thirds', label: 'Tercios' },
  { id: 'golden', label: 'Áurea' },
  { id: 'crosshair', label: 'Centro' },
];
const TIMER_OPTIONS: Array<0 | 3 | 10> = [0, 3, 10];
const ZOOM_STEPS = [1, 1.5, 2, 3];

export default function App() {
  const initialQuery = useMemo(() => parsePairingQuery(window.location.search), []);
  const isOnline = useOnlineStatus();
  const updater = useAppUpdater();

  const [activeTab, setActiveTab] = useState<AppTab>(
    initialQuery.role === 'remote' ? 'remote' : 'camera'
  );
  const [settings, setSettings] = useState<CameraSettings>(DEFAULT_CAMERA_SETTINGS);
  const [remoteSettings, setRemoteSettings] = useState<CameraSettings>(DEFAULT_CAMERA_SETTINGS);
  const [sceneSource, setSceneSource] = useState<SceneSourceMode>('camera');
  const [photos, setPhotos] = useState<CapturedPhoto[]>([]);
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const [pairingModalOpen, setPairingModalOpen] = useState(false);
  const [mobileProSheetOpen, setMobileProSheetOpen] = useState(false);

  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [remoteCountdown, setRemoteCountdown] = useState<number | null>(null);
  const [shutterAckNotice, setShutterAckNotice] = useState<string | null>(null);
  const [flashActive, setFlashActive] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);

  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [hardwareCaps, setHardwareCaps] = useState<HardwareCapabilitiesInfo>(EMPTY_HARDWARE_CAPS);
  const [coachTip, setCoachTip] = useState<{
    sceneType: string;
    lightingNote: string;
    coachingTip: string;
    recommendedPresetId: string;
    adjustments: OpticalAdjustments;
  } | null>(null);

  const viewfinderRef = useRef<ViewfinderHandle | null>(null);
  const histogramCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const autoJoinedRef = useRef(false);
  const isCapturingRef = useRef(false);
  const isCountingRef = useRef(false);
  const ackTimerRef = useRef<number | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Hydrate photos cleanly from non-blocking IndexedDB & purge legacy bloated localStorage key
  useEffect(() => {
    void clearLegacyLocalStorage();
    void loadAllPhotos().then((loaded) => {
      if (loaded.length > 0) setPhotos(loaded);
    });
  }, []);

  const addPhoto = useCallback((photo: CapturedPhoto) => {
    setPhotos((prev) => [photo, ...prev].slice(0, 30));
    void putPhotoInDb(photo);
  }, []);

  const updatePhoto = useCallback((updated: CapturedPhoto) => {
    setPhotos((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    void putPhotoInDb(updated);
  }, []);

  const deletePhoto = useCallback((id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
    void deletePhotoFromDb(id);
  }, []);

  const executeSingleShot = useCallback(
    async (capturedRemotely: boolean): Promise<CapturedPhoto | null> => {
      if (!viewfinderRef.current) return null;
      setFlashActive(true);
      window.setTimeout(() => setFlashActive(false), 110);

      const cur = settingsRef.current;
      const mode = cur.shootingMode;
      const focusNorm = viewfinderRef.current.getFocusPoint();

      // Capture native full-res frame immediately for zero shutter blocking!
      const result = await viewfinderRef.current.capturePhoto();
      if (!result) return null;

      // For Night mode, also grab 3 rapid follow-up frames for real multi-frame noise stacking
      const extraNightFrames =
        mode === 'night' ? await viewfinderRef.current.captureBurstFrames(3) : [];

      const shouldAutoEnhance =
        cur.autoEnhanceAfterCapture || mode === 'portrait' || mode === 'night';
      const chosenStyleId =
        mode === 'night'
          ? 'night_clean'
          : mode === 'portrait'
            ? 'portrait_glow'
            : 'pro_hdr';

      const newPhoto: CapturedPhoto = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
        rawDataUrl: result.rawDataUrl,
        processedDataUrl: result.processedDataUrl,
        thumbDataUrl: result.thumbDataUrl,
        width: result.width,
        height: result.height,
        sizeBytes: result.sizeBytes,
        sourceLabel:
          mode === 'night'
            ? `${result.sourceLabel} · Noche`
            : mode === 'portrait'
              ? `${result.sourceLabel} · Retrato`
              : result.sourceLabel,
        presetId: cur.presetId,
        adjustments: {
          exposure: cur.exposure,
          contrast: cur.contrast,
          saturation: cur.saturation,
          warmth: cur.warmth,
          highlights: cur.highlights,
          shadows: cur.shadows,
          vignette: cur.vignette,
        },
        resolutionMode: cur.resolutionMode,
        qualityTier: cur.qualityTier,
        enhanceStyleId: chosenStyleId,
        enhanceStatus: shouldAutoEnhance ? 'enhancing' : 'idle',
        capturedRemotely,
      };
      addPhoto(newPhoto);
      sendCapturedPhotoRef.current(
        result.remotePreviewDataUrl || result.thumbDataUrl,
        cur.presetId,
        result.width,
        result.height
      );

      // Run REAL background computational photography in the Web Worker (0 UI freeze!)
      if (shouldAutoEnhance) {
        const photoId = newPhoto.id;
        const job =
          mode === 'night' && extraNightFrames.length >= 2
            ? runNightStackAndEnhance(
                [result.rawDataUrl, ...extraNightFrames].slice(0, 4),
                cur.qualityTier
              )
            : runRealPhotoEnhancement(newPhoto.rawDataUrl, {
                thumbDataUrl: newPhoto.thumbDataUrl,
                styleId: chosenStyleId,
                useCloudRecipe: false,
                qualityTier: cur.qualityTier,
                resolutionMode: cur.resolutionMode,
                explicitRecipe:
                  mode === 'portrait'
                    ? {
                        portraitBokeh: cur.portraitBlurStrength,
                        focusX: focusNorm.x,
                        focusY: focusNorm.y,
                        warmth: 6,
                        clarity: 0.42,
                        denoise: 0.48,
                        localHdr: 0.52,
                        shadowLift: 0.58,
                        highlightRecover: 0.5,
                        vignette: 0.12,
                      }
                    : undefined,
              });

        void job
          .then((enhanced) => {
            setPhotos((prev) => {
              const target = prev.find((p) => p.id === photoId);
              if (!target) return prev;
              const updated: CapturedPhoto = {
                ...target,
                enhancedDataUrl: enhanced.enhancedDataUrl,
                processedDataUrl: enhanced.enhancedDataUrl,
                thumbDataUrl: enhanced.thumbDataUrl,
                width: enhanced.width,
                height: enhanced.height,
                sizeBytes: enhanced.sizeBytes,
                enhanceStyleId: chosenStyleId,
                enhanceStatus: 'done',
                aiSummary: enhanced.summary,
              };
              void putPhotoInDb(updated);
              return prev.map((p) => (p.id === photoId ? updated : p));
            });
          })
          .catch(() => {
            setPhotos((prev) => {
              const target = prev.find((p) => p.id === photoId);
              if (!target) return prev;
              const fallback: CapturedPhoto = { ...target, enhanceStatus: 'idle' };
              void putPhotoInDb(fallback);
              return prev.map((p) => (p.id === photoId ? fallback : p));
            });
          });
      }

      return newPhoto;
    },
    [addPhoto]
  );

  const executeCaptureNow = useCallback(
    async (capturedRemotely = false) => {
      if (!viewfinderRef.current || isCapturingRef.current) return;
      isCapturingRef.current = true;
      setIsCapturing(true);
      try {
        const shots = settingsRef.current.burstMode ? 3 : 1;
        for (let i = 0; i < shots; i += 1) {
          await executeSingleShot(capturedRemotely);
          if (i < shots - 1) {
            await new Promise((r) => window.setTimeout(r, 120));
          }
        }
      } finally {
        isCapturingRef.current = false;
        setIsCapturing(false);
      }
    },
    [executeSingleShot]
  );

  const triggerShutter = useCallback(
    (overrideTimerSeconds?: number, capturedRemotely = false) => {
      if (isCapturingRef.current || isCountingRef.current) return;
      const waitSec =
        typeof overrideTimerSeconds === 'number'
          ? overrideTimerSeconds
          : settingsRef.current.timerSeconds;
      if (waitSec <= 0) {
        void executeCaptureNow(capturedRemotely);
        return;
      }

      isCountingRef.current = true;
      let remaining = waitSec;
      setCountdownSeconds(remaining);
      sendCountdownRef.current(remaining);

      const interval = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          window.clearInterval(interval);
          isCountingRef.current = false;
          setCountdownSeconds(null);
          sendCountdownRef.current(0);
          void executeCaptureNow(capturedRemotely);
        } else {
          setCountdownSeconds(remaining);
          sendCountdownRef.current(remaining);
        }
      }, 1000);
    },
    [executeCaptureNow]
  );

  const handleAnalyzeScene = useCallback(async () => {
    const frame = viewfinderRef.current?.grabPreviewFrame(540);
    if (!frame) {
      setAiError('Activa la cámara o una escena para analizar.');
      return;
    }

    const analyzeEndpoint = buildApiUrl('/api/ai/analyze');
    if (!analyzeEndpoint) {
      setAiError(
        'Para análisis IA en la nube, configura una URL pública HTTPS en la pestaña Remoto. El motor HDR/Retrato/Nocturno funciona 100% local sin internet.'
      );
      return;
    }

    setIsAnalyzingAi(true);
    setAiError(null);
    try {
      const response = await fetch(analyzeEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: frame }),
      });
      const data = (await response.json()) as {
        error?: string;
        sceneType?: string;
        lightingNote?: string;
        coachingTip?: string;
        recommendedPresetId?: string;
        adjustments?: OpticalAdjustments;
      };
      if (!response.ok || !data.coachingTip || !data.adjustments) {
        throw new Error(data.error || 'No se pudo completar el análisis IA.');
      }
      setCoachTip({
        sceneType: data.sceneType ?? 'Escena detectada',
        lightingNote: data.lightingNote ?? 'Luz analizada',
        coachingTip: data.coachingTip,
        recommendedPresetId: data.recommendedPresetId ?? 'natural',
        adjustments: clampAdjustments(data.adjustments),
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Error al conectar con IA.');
    } finally {
      setIsAnalyzingAi(false);
    }
  }, []);

  const handleRemoteAction = useCallback(
    (action: string) => {
      if (action === 'flip_camera') {
        setSettings((prev) => ({
          ...prev,
          facingMode: prev.facingMode === 'environment' ? 'user' : 'environment',
        }));
      } else if (action === 'ai_coach') {
        void handleAnalyzeScene();
      }
    },
    [handleAnalyzeScene]
  );

  const handleCameraCapturedOnRemote = useCallback(
    (payload: RemoteCapturedPayload) => {
      const remotePhoto: CapturedPhoto = {
        id: `rem-${payload.timestamp}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: payload.timestamp,
        rawDataUrl: payload.photoDataUrl,
        processedDataUrl: payload.photoDataUrl,
        thumbDataUrl: payload.photoDataUrl,
        width: payload.width ?? 960,
        height: payload.height ?? 720,
        sizeBytes: estimateDataUrlBytes(payload.photoDataUrl),
        sourceLabel: 'Remoto',
        presetId: (payload.presetId as PresetId) || 'original',
        adjustments: {
          exposure: 0,
          contrast: 0,
          saturation: 0,
          warmth: 0,
          highlights: 0,
          shadows: 0,
          vignette: 0,
        },
        resolutionMode: 'fast',
        qualityTier: 'high',
        capturedRemotely: true,
      };
      addPhoto(remotePhoto);
    },
    [addPhoto]
  );

  const dual = useDualSocket({
    onRemoteShutter: (timerSec) => triggerShutter(timerSec, true),
    onRemoteSettings: (partial) => {
      setSettings((prev) => ({ ...prev, ...partial }));
    },
    onRemoteAction: handleRemoteAction,
    onCameraSettings: (next) => setRemoteSettings(next),
    onCameraCaptured: handleCameraCapturedOnRemote,
    onCountdown: (secs) => setRemoteCountdown(secs > 0 ? secs : null),
    onShutterAck: (ok) => {
      setShutterAckNotice(ok ? '¡Disparo enviado!' : 'Cámara desconectada');
      if (ackTimerRef.current) window.clearTimeout(ackTimerRef.current);
      ackTimerRef.current = window.setTimeout(() => {
        setShutterAckNotice(null);
      }, 1800);
    },
  });

  useEffect(() => {
    return () => {
      if (ackTimerRef.current) window.clearTimeout(ackTimerRef.current);
    };
  }, []);

  // Hardware Volume Up / Down & Bluetooth selfie remote shutter (works on Camera AND Remote tabs)
  useVolumeShutter({
    enabled: settings.volumeShutterEnabled && !editingPhotoId && !pairingModalOpen,
    onTrigger: () => {
      if (activeTab === 'camera') {
        triggerShutter(undefined, false);
      } else if (activeTab === 'remote' && dual.role === 'remote' && dual.cameraOnline) {
        dual.triggerRemoteShutter(remoteSettings.timerSeconds);
      }
    },
  });

  const sendCapturedPhotoRef = useRef(dual.sendCapturedPhoto);
  sendCapturedPhotoRef.current = dual.sendCapturedPhoto;
  const sendCountdownRef = useRef(dual.sendCountdown);
  sendCountdownRef.current = dual.sendCountdown;

  useEffect(() => {
    if (
      !autoJoinedRef.current &&
      dual.wsConnected &&
      initialQuery.roomCode &&
      initialQuery.role === 'remote'
    ) {
      autoJoinedRef.current = true;
      dual.joinRoom(initialQuery.roomCode, 'remote');
      setActiveTab('remote');
    }
  }, [dual.wsConnected, initialQuery, dual]);

  // Only stream compact 360px preview frames when a remote phone is actually connected
  useEffect(() => {
    if (dual.role !== 'camera' || dual.remoteCount <= 0) return;
    const interval = window.setInterval(() => {
      const frame = viewfinderRef.current?.grabPreviewFrame(360);
      if (frame) {
        dual.sendFrame(frame, settingsRef.current, sceneSource);
      }
    }, 240);

    return () => window.clearInterval(interval);
  }, [dual.role, dual.remoteCount, sceneSource, dual.sendFrame]);

  useEffect(() => {
    if (dual.role === 'camera' && dual.remoteCount > 0) {
      dual.sendCameraSettings(settings);
    }
  }, [dual.role, dual.remoteCount, settings, dual.sendCameraSettings]);

  const updateSettings = useCallback((partial: Partial<CameraSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleSelectPreset = (id: PresetId) => {
    const preset = getPresetById(id);
    updateSettings({ presetId: preset.id, ...preset.adjustments });
  };

  const handleApplyCoachTip = () => {
    if (!coachTip) return;
    updateSettings({
      presetId: (coachTip.recommendedPresetId as PresetId) || 'natural',
      ...coachTip.adjustments,
    });
    setCoachTip(null);
  };

  const editingPhoto = useMemo(
    () => photos.find((p) => p.id === editingPhotoId) ?? null,
    [photos, editingPhotoId]
  );

  const remotePhotos = useMemo(
    () => photos.filter((p) => p.capturedRemotely),
    [photos]
  );

  const renderProControlsContent = () => (
    <div className="space-y-4">
      {/* Fuente del visor (claramente separada de los modos Foto / Retrato / Nocturno) */}
      <div>
        <span className="text-xs font-semibold text-zinc-300">Entrada</span>
        <div className="mt-1.5 grid grid-cols-3 gap-1.5 rounded-xl bg-black/40 p-1">
          <button
            type="button"
            onClick={() => setSceneSource('camera')}
            className={`min-h-[36px] rounded-lg px-2 text-xs font-medium transition-colors ${
              sceneSource === 'camera' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Cámara
          </button>
          <button
            type="button"
            onClick={() => setSceneSource('demo_portrait')}
            className={`min-h-[36px] rounded-lg px-2 text-[11px] font-medium transition-colors ${
              sceneSource === 'demo_portrait'
                ? 'bg-zinc-800 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Demo retrato
          </button>
          <button
            type="button"
            onClick={() => setSceneSource('demo_street')}
            className={`min-h-[36px] rounded-lg px-2 text-[11px] font-medium transition-colors ${
              sceneSource === 'demo_street'
                ? 'bg-zinc-800 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Demo noche
          </button>
        </div>
      </div>

      {/* Control real de desenfoque Retrato (visible cuando modo Retrato está activo) */}
      {settings.shootingMode === 'portrait' && (
        <div className="space-y-2 rounded-xl border border-amber-400/35 bg-amber-500/[0.08] p-3.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="portrait-blur-slider" className="font-semibold text-white">
              Desenfoque Retrato
            </label>
            <span className="font-mono-tech text-amber-300">
              {Math.round(settings.portraitBlurStrength * 100)}%
            </span>
          </div>
          <input
            id="portrait-blur-slider"
            type="range"
            min={0.15}
            max={1}
            step={0.05}
            value={settings.portraitBlurStrength}
            onChange={(e) => updateSettings({ portraitBlurStrength: Number(e.target.value) })}
            className="pro-slider w-full"
          />
          <p className="text-[10px] text-zinc-300">
            Toca el visor para mover el enfoque nítido al rostro.
          </p>
        </div>
      )}

      {/* Auto-mejora real HDR + IA en segundo plano */}
      <button
        type="button"
        onClick={() =>
          updateSettings({ autoEnhanceAfterCapture: !settings.autoEnhanceAfterCapture })
        }
        aria-pressed={settings.autoEnhanceAfterCapture}
        data-testid="auto-enhance-toggle"
        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
          settings.autoEnhanceAfterCapture
            ? 'border-amber-400/55 bg-amber-500/12 text-white'
            : 'border-white/10 bg-black/30 text-zinc-300 hover:bg-white/[0.05]'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Sparkles
              className={`h-3.5 w-3.5 shrink-0 ${
                settings.autoEnhanceAfterCapture ? 'text-amber-400' : 'text-zinc-500'
              }`}
              aria-hidden="true"
            />
            <span>Auto-mejora HDR</span>
          </div>
          <p className="mt-0.5 text-[10px] text-zinc-400">
            Dispara al instante y mejora sombras, luces, color, ruido y nitidez en segundo plano.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold ${
            settings.autoEnhanceAfterCapture
              ? 'bg-amber-500 text-zinc-950'
              : 'bg-zinc-800 text-zinc-400'
          }`}
        >
          {settings.autoEnhanceAfterCapture ? 'ON' : 'OFF'}
        </span>
      </button>

      {/* Captura real y calidad */}
      <div className="space-y-2.5 rounded-xl border border-white/10 bg-black/30 p-3.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-white">Resolución real</span>
          <span className="font-mono-tech text-[11px] text-amber-400">
            {hardwareCaps.sensorWidth > 0 && sceneSource === 'camera'
              ? `${formatMegapixels(hardwareCaps.sensorWidth, hardwareCaps.sensorHeight)} · ${hardwareCaps.sensorWidth}×${hardwareCaps.sensorHeight}`
              : 'Máx 20 MP'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {RESOLUTION_OPTIONS.map((res) => (
            <button
              key={res.id}
              type="button"
              onClick={() => updateSettings({ resolutionMode: res.id })}
              className={`min-h-[42px] rounded-lg border px-1.5 py-1 text-center transition-colors ${
                settings.resolutionMode === res.id
                  ? 'border-amber-400/70 bg-amber-500/20 text-amber-300'
                  : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
              }`}
            >
              <div className="text-[11px] font-semibold leading-tight">{res.label}</div>
              <div className="text-[9px] text-zinc-400 truncate">{res.subtitle}</div>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
          {QUALITY_TIERS.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => updateSettings({ qualityTier: q.id })}
              className={`min-h-[34px] rounded-lg border px-1.5 text-[11px] font-medium transition-colors ${
                settings.qualityTier === q.id
                  ? 'border-zinc-200 bg-zinc-200 text-zinc-950'
                  : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>
      </div>

      {/* Estilos limpios */}
      <div>
        <span className="text-xs font-semibold text-zinc-300">Estilo de imagen</span>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {LUT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleSelectPreset(preset.id)}
              className={`min-h-[42px] rounded-xl border px-3 py-1.5 text-left transition-colors ${
                settings.presetId === preset.id
                  ? 'border-amber-400/60 bg-amber-500/15 text-white'
                  : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
              }`}
            >
              <div className="text-xs font-semibold truncate">{preset.name}</div>
              <div className="text-[10px] text-zinc-400 truncate">{preset.subtitle}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Zoom */}
      <div>
        <div className="flex justify-between text-xs">
          <span className="text-zinc-300">Zoom</span>
          <span className="font-mono-tech text-zinc-300">{formatZoomLabel(settings.zoom)}</span>
        </div>
        <div className="mt-1.5 flex gap-1.5">
          {ZOOM_STEPS.map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => updateSettings({ zoom: z })}
              className={`font-mono-tech min-h-[36px] flex-1 rounded-lg text-xs font-medium transition-colors ${
                Math.abs(settings.zoom - z) < 0.15
                  ? 'bg-zinc-200 text-zinc-950'
                  : 'border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              {z}×
            </button>
          ))}
        </div>
      </div>

      {/* Controles reales del sensor (solo se muestran si el dispositivo los soporta) */}
      {(hardwareCaps.hasTorch ||
        hardwareCaps.hasExposureComp ||
        hardwareCaps.hasKelvin ||
        hardwareCaps.hasManualFocus) && (
        <div className="space-y-3 rounded-xl border border-white/10 bg-black/30 p-3.5">
          <span className="text-xs font-semibold text-white">Controles reales del sensor</span>
          {hardwareCaps.hasExposureComp && (
            <div>
              <div className="flex justify-between text-[11px]">
                <label htmlFor="hw-ev-slider" className="text-zinc-400">
                  Exposición hardware
                </label>
                <span className="font-mono-tech text-amber-400">
                  {settings.hardwareExposureEv > 0 ? '+' : ''}
                  {settings.hardwareExposureEv.toFixed(1)} EV
                </span>
              </div>
              <input
                id="hw-ev-slider"
                type="range"
                min={hardwareCaps.evMin}
                max={hardwareCaps.evMax}
                step={hardwareCaps.evStep}
                value={settings.hardwareExposureEv}
                onChange={(e) => updateSettings({ hardwareExposureEv: Number(e.target.value) })}
                className="pro-slider mt-1 w-full"
              />
            </div>
          )}
          {hardwareCaps.hasKelvin && (
            <div>
              <div className="flex justify-between text-[11px]">
                <label htmlFor="hw-kelvin-slider" className="text-zinc-400">
                  Balance de blancos
                </label>
                <span className="font-mono-tech text-zinc-200">
                  {settings.hardwareKelvin > 0 ? `${settings.hardwareKelvin}K` : 'Auto'}
                </span>
              </div>
              <input
                id="hw-kelvin-slider"
                type="range"
                min={hardwareCaps.kelvinMin}
                max={hardwareCaps.kelvinMax}
                step={100}
                value={settings.hardwareKelvin || 5200}
                onChange={(e) => updateSettings({ hardwareKelvin: Number(e.target.value) })}
                className="pro-slider mt-1 w-full"
              />
            </div>
          )}
          {hardwareCaps.hasManualFocus && (
            <div>
              <div className="flex justify-between text-[11px]">
                <label htmlFor="hw-focus-slider" className="text-zinc-400">
                  Enfoque manual
                </label>
                <button
                  type="button"
                  onClick={() => updateSettings({ hardwareFocusDistance: -1 })}
                  className="text-amber-400 hover:underline"
                >
                  {settings.hardwareFocusDistance < 0 ? 'AF activo' : 'Volver a AF'}
                </button>
              </div>
              <input
                id="hw-focus-slider"
                type="range"
                min={hardwareCaps.focusMin}
                max={hardwareCaps.focusMax}
                step={hardwareCaps.focusStep}
                value={
                  settings.hardwareFocusDistance >= 0
                    ? settings.hardwareFocusDistance
                    : (hardwareCaps.focusMin + hardwareCaps.focusMax) / 2
                }
                onChange={(e) => updateSettings({ hardwareFocusDistance: Number(e.target.value) })}
                className="pro-slider mt-1 w-full"
              />
            </div>
          )}
          {hardwareCaps.hasTorch && (
            <button
              type="button"
              onClick={() => updateSettings({ torchEnabled: !settings.torchEnabled })}
              aria-pressed={settings.torchEnabled}
              className={`min-h-[38px] w-full rounded-lg border text-xs font-medium transition-colors ${
                settings.torchEnabled
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-300'
                  : 'border-white/10 bg-white/5 text-zinc-300'
              }`}
            >
              {settings.torchEnabled ? 'Flash / Linterna ON' : 'Flash / Linterna OFF'}
            </button>
          )}
        </div>
      )}

      {/* Herramientas opcionales (apagadas por defecto para 60fps en móvil) */}
      <div className="space-y-2.5 rounded-xl border border-white/10 bg-black/25 p-3.5">
        <span className="text-xs font-semibold text-zinc-300">Asistentes opcionales</span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => updateSettings({ showHistogram: !settings.showHistogram })}
            aria-pressed={settings.showHistogram}
            className={`min-h-[36px] rounded-lg border px-2 text-[11px] font-medium transition-colors ${
              settings.showHistogram
                ? 'border-amber-400/60 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/[0.03] text-zinc-300'
            }`}
          >
            Histograma
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ focusPeaking: !settings.focusPeaking })}
            aria-pressed={settings.focusPeaking}
            className={`min-h-[36px] rounded-lg border px-2 text-[11px] font-medium transition-colors ${
              settings.focusPeaking
                ? 'border-amber-400/60 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/[0.03] text-zinc-300'
            }`}
          >
            Focus Peaking
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ zebraWarnings: !settings.zebraWarnings })}
            aria-pressed={settings.zebraWarnings}
            className={`min-h-[36px] rounded-lg border px-2 text-[11px] font-medium transition-colors ${
              settings.zebraWarnings
                ? 'border-rose-400/60 bg-rose-500/15 text-rose-200'
                : 'border-white/10 bg-white/[0.03] text-zinc-300'
            }`}
          >
            Cebras &gt;95%
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ horizonLevel: !settings.horizonLevel })}
            aria-pressed={settings.horizonLevel}
            className={`min-h-[36px] rounded-lg border px-2 text-[11px] font-medium transition-colors ${
              settings.horizonLevel
                ? 'border-amber-400/60 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/[0.03] text-zinc-300'
            }`}
          >
            Nivel Horizonte
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ burstMode: !settings.burstMode })}
            aria-pressed={settings.burstMode}
            className={`min-h-[36px] rounded-lg border px-2 text-[11px] font-medium transition-colors ${
              settings.burstMode
                ? 'border-amber-400/60 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/[0.03] text-zinc-300'
            }`}
          >
            {settings.burstMode ? 'Ráfaga 3× activa' : 'Disparo único (1×)'}
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ volumeShutterEnabled: !settings.volumeShutterEnabled })}
            aria-pressed={settings.volumeShutterEnabled}
            className={`min-h-[36px] rounded-lg border px-2 text-[11px] font-medium transition-colors ${
              settings.volumeShutterEnabled
                ? 'border-amber-400/60 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/[0.03] text-zinc-300'
            }`}
          >
            {settings.volumeShutterEnabled ? 'Teclas volumen ON' : 'Teclas volumen OFF'}
          </button>
        </div>
        {settings.showHistogram && <LiveHistogram canvasRef={histogramCanvasRef} />}
      </div>

      {/* Formato y Guías */}
      <div className="space-y-3">
        <div>
          <span className="text-[11px] font-medium text-zinc-400">Formato</span>
          <div className="mt-1.5 grid grid-cols-5 gap-1 rounded-lg bg-black/40 p-1">
            {ASPECT_OPTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => updateSettings({ aspectRatio: item.id })}
                className={`min-h-[34px] rounded-md text-[11px] font-medium transition-colors ${
                  settings.aspectRatio === item.id
                    ? 'bg-zinc-700 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="text-[11px] font-medium text-zinc-400">Cuadrícula</span>
          <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-lg bg-black/40 p-1">
            {GRID_OPTIONS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => updateSettings({ gridMode: g.id })}
                className={`min-h-[34px] rounded-md px-1 text-[11px] font-medium transition-colors ${
                  settings.gridMode === g.id
                    ? 'bg-zinc-700 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Consejo de IA opcional */}
      <div className="rounded-xl border border-white/10 bg-black/25 p-3">
        <button
          type="button"
          onClick={handleAnalyzeScene}
          disabled={isAnalyzingAi}
          className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/25 disabled:opacity-60"
        >
          {isAnalyzingAi ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{isAnalyzingAi ? 'Analizando…' : 'Pedir consejo de encuadre IA'}</span>
        </button>
        {aiError && (
          <p className="mt-2 text-xs text-rose-400" role="alert">
            {aiError}
          </p>
        )}
      </div>

      {/* Actualizaciones integradas (Web / APK) */}
      <div className="rounded-xl border border-white/10 bg-black/25 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-zinc-200">
            {updater.isNativeApk ? 'Actualizaciones de la app' : 'Versión'}
          </span>
          <span className="font-mono-tech text-[11px] text-zinc-400">
            v{updater.currentVersion}
            {updater.isNativeApk ? ' · APK' : ''}
          </span>
        </div>

        {updater.hasUpdate ? (
          <button
            type="button"
            onClick={updater.applyUpdate}
            className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Actualizar a v{updater.latestVersion}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void updater.checkForUpdates(true)}
            disabled={updater.status === 'checking'}
            className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${updater.status === 'checking' ? 'animate-spin text-amber-400' : 'text-zinc-400'}`}
              aria-hidden="true"
            />
            <span>
              {updater.status === 'checking'
                ? 'Buscando…'
                : updater.status === 'up_to_date'
                  ? 'Ya tienes la última versión'
                  : updater.status === 'error'
                    ? 'Sin conexión — Reintentar'
                    : 'Buscar actualizaciones'}
            </span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#0A0A0C] text-[#F4F4F5]">
      <header className="landscape-compact-header safe-pt safe-px flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#0A0A0C] px-3 sm:gap-4 sm:px-6">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('camera');
          }}
          className="font-display shrink-0 whitespace-nowrap text-base font-bold tracking-tight text-white sm:text-lg"
        >
          Óptica Dual
        </a>

        <nav className="hidden items-center gap-6 text-sm font-medium md:flex" aria-label="Navegación principal">
          <button
            type="button"
            onClick={() => setActiveTab('camera')}
            className={`min-h-[40px] border-b-2 px-1 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'camera'
                ? 'border-amber-400 text-white'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Cámara
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('remote')}
            className={`min-h-[40px] border-b-2 px-1 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'remote'
                ? 'border-amber-400 text-white'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Control Remoto
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('gallery')}
            className={`min-h-[40px] border-b-2 px-1 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'gallery'
                ? 'border-amber-400 text-white'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Galería ({photos.length})
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setPairingModalOpen(true)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 sm:px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              dual.roomCode
                ? 'border border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                : 'bg-white text-zinc-950 hover:bg-zinc-200'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sm:hidden">{dual.roomCode ? dual.roomCode : 'Vincular'}</span>
            <span className="hidden sm:inline">
              {dual.roomCode ? `Sala ${dual.roomCode}` : 'Vincular teléfono'}
            </span>
          </button>
        </div>
      </header>

      {updater.hasUpdate && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-400/30 bg-amber-500/15 px-4 py-2 text-xs text-amber-200"
        >
          <span>
            Hay una actualización disponible (
            <strong className="font-mono-tech text-white">v{updater.latestVersion}</strong>).
          </span>
          <button
            type="button"
            onClick={updater.applyUpdate}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Actualizar</span>
          </button>
        </div>
      )}

      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === 'camera' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {dual.roomCode && dual.role === 'camera' && (
                <div className="flex items-center justify-between border-b border-white/10 bg-[#141418] px-4 py-2 text-xs">
                  <div className="flex items-center gap-2 text-zinc-200">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        dual.remoteCount > 0 ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      Código <strong className="font-mono-tech text-amber-400">{dual.roomCode}</strong>
                      {' · '}
                      {dual.remoteCount > 0
                        ? `${dual.remoteCount} remoto conectado`
                        : 'Esperando segundo teléfono'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPairingModalOpen(true)}
                    className="font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
                  >
                    Ver QR
                  </button>
                </div>
              )}

              <ViewfinderCanvas
                settings={settings}
                sceneSource={sceneSource}
                onSceneSourceChange={setSceneSource}
                countdownSeconds={countdownSeconds}
                flashActive={flashActive}
                coachTip={coachTip}
                onApplyCoachTip={handleApplyCoachTip}
                onDismissCoachTip={() => setCoachTip(null)}
                histogramCanvasRef={histogramCanvasRef}
                onHardwareSupportChange={setHardwareCaps}
                viewfinderRef={viewfinderRef}
              />

              <div className="landscape-compact-controls shrink-0 border-t border-white/10 bg-[#0E0E12] px-3 pb-2.5 pt-2 sm:px-4">
                {/* Real Camera Shooting Mode Selector (Foto / Retrato / Nocturno — all work on LIVE camera!) */}
                <div
                  className="mx-auto mb-2 flex max-w-xs items-center justify-center gap-1 rounded-xl bg-black/50 p-1"
                  role="tablist"
                  aria-label="Modo de cámara"
                >
                  {(
                    [
                      { id: 'photo', label: 'Foto' },
                      { id: 'portrait', label: 'Retrato' },
                      { id: 'night', label: 'Nocturno' },
                    ] as Array<{ id: ShootingMode; label: string }>
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={settings.shootingMode === item.id}
                      data-testid={`mode-${item.id}`}
                      onClick={() => updateSettings({ shootingMode: item.id })}
                      className={`min-h-[32px] flex-1 rounded-lg px-3 text-xs font-semibold transition-colors ${
                        settings.shootingMode === item.id
                          ? 'bg-amber-500 text-zinc-950'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="mx-auto grid max-w-xl grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3">
                  <div className="flex items-center justify-start gap-1.5 sm:gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (photos[0]) {
                          setEditingPhotoId(photos[0].id);
                        } else {
                          setActiveTab('gallery');
                        }
                      }}
                      className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-[#18181D] text-zinc-400 transition-colors hover:border-amber-400 sm:h-12 sm:w-12"
                      aria-label="Abrir última fotografía en el editor"
                    >
                      {photos[0] ? (
                        <>
                          <img
                            src={photos[0].thumbDataUrl || photos[0].processedDataUrl}
                            alt="Última foto"
                            className="h-full w-full object-cover"
                          />
                          {photos[0].enhanceStatus === 'enhancing' && (
                            <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                              <Loader2 className="h-4 w-4 animate-spin text-amber-400" aria-hidden="true" />
                            </span>
                          )}
                          {photos[0].enhanceStatus === 'done' && (
                            <span className="absolute right-0.5 top-0.5 rounded bg-amber-500 px-1 text-[8px] font-bold text-zinc-950">
                              IA
                            </span>
                          )}
                        </>
                      ) : (
                        <ImageIcon className="h-5 w-5" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next =
                          TIMER_OPTIONS[
                            (TIMER_OPTIONS.indexOf(settings.timerSeconds) + 1) % TIMER_OPTIONS.length
                          ];
                        updateSettings({ timerSeconds: next });
                      }}
                      className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/10 sm:min-h-[44px] sm:px-3"
                      aria-label={`Temporizador (${settings.timerSeconds} segundos)`}
                    >
                      <Timer className="h-4 w-4 text-amber-400" aria-hidden="true" />
                      <span className="font-mono-tech">{settings.timerSeconds}s</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => triggerShutter(undefined, false)}
                    disabled={isCapturing || countdownSeconds !== null}
                    data-testid="camera-shutter-button"
                    aria-label="Tomar fotografía"
                    className="landscape-compact-shutter group relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-[3px] border-white bg-transparent p-1 transition-transform active:scale-95 disabled:opacity-50"
                  >
                    <span className="h-full w-full rounded-full bg-white transition-colors group-hover:bg-amber-400" />
                  </button>

                  <div className="flex items-center justify-end gap-1.5 sm:gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateSettings({
                          facingMode:
                            settings.facingMode === 'environment' ? 'user' : 'environment',
                        })
                      }
                      className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10 sm:min-h-[44px] sm:min-w-[44px]"
                      aria-label="Cambiar cámara frontal o trasera"
                    >
                      <FlipHorizontal className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setMobileProSheetOpen((v) => !v)}
                      className={`flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border transition-colors sm:min-h-[44px] sm:min-w-[44px] lg:hidden ${
                        mobileProSheetOpen
                          ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                          : 'border-white/10 bg-white/5 text-zinc-200'
                      }`}
                      aria-label="Abrir ajustes de cámara"
                      aria-expanded={mobileProSheetOpen}
                    >
                      <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        updateSettings({
                          gridMode: settings.gridMode === 'thirds' ? 'none' : 'thirds',
                        })
                      }
                      className="hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10 lg:flex"
                      aria-label="Alternar cuadrícula"
                    >
                      <Grid3X3 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <aside className="hidden w-[360px] shrink-0 overflow-y-auto border-l border-white/10 bg-[#121216] p-5 lg:block">
              {renderProControlsContent()}
            </aside>

            {mobileProSheetOpen && (
              <div className="safe-pb fixed inset-x-0 bottom-14 z-40 max-h-[68dvh] overflow-y-auto rounded-t-3xl border-t border-white/15 bg-[#141418] p-4 shadow-2xl sm:p-5 lg:hidden">
                <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-zinc-700" />
                {renderProControlsContent()}
                <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 sm:hidden">
                  <PWAInstallButton />
                  <button
                    type="button"
                    onClick={() => setMobileProSheetOpen(false)}
                    className="min-h-[40px] rounded-lg bg-white/10 px-4 text-xs font-medium text-white"
                  >
                    Listo
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'remote' && (
          <RemoteControllerView
            roomCode={dual.role === 'remote' ? dual.roomCode : null}
            isHostingCamera={dual.role === 'camera'}
            hostedRoomCode={dual.role === 'camera' ? dual.roomCode : null}
            wsConnected={dual.wsConnected}
            cameraOnline={dual.cameraOnline}
            remoteFrame={dual.remoteFrame}
            remoteSettings={remoteSettings}
            countdownSeconds={remoteCountdown}
            shutterAckNotice={shutterAckNotice}
            volumeShutterEnabled={settings.volumeShutterEnabled}
            onToggleVolumeShutter={() =>
              updateSettings({ volumeShutterEnabled: !settings.volumeShutterEnabled })
            }
            pairingError={dual.pairingError}
            recentRemotePhotos={remotePhotos}
            onJoinRoom={(code) => dual.joinRoom(code, 'remote')}
            onLeaveRoom={dual.leaveRoom}
            onGoToCameraHost={() => setActiveTab('camera')}
            onTriggerShutter={(t) => dual.triggerRemoteShutter(t)}
            onUpdateRemoteSettings={(partial) => {
              setRemoteSettings((prev) => ({ ...prev, ...partial }));
              dual.sendRemoteSettings(partial);
            }}
            onTriggerRemoteAction={(action) => dual.sendRemoteAction(action)}
            onSelectPhoto={(photo) => setEditingPhotoId(photo.id)}
            isBundledApk={dual.isBundledApk}
            serverUrl={dual.serverUrl}
            needsServerUrl={dual.needsServerUrl}
            onSaveServerUrl={dual.updateServerUrl}
          />
        )}

        {activeTab === 'gallery' && (
          <GalleryView
            photos={photos}
            onSelectPhoto={(photo) => setEditingPhotoId(photo.id)}
            onGoToCamera={() => setActiveTab('camera')}
          />
        )}
      </main>

      <nav
        className="landscape-compact-nav safe-pb safe-px grid h-14 shrink-0 grid-cols-3 border-t border-white/10 bg-[#0A0A0C] md:hidden"
        aria-label="Navegación móvil"
      >
        <button
          type="button"
          onClick={() => setActiveTab('camera')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            activeTab === 'camera' ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          <Camera className="h-4 w-4" aria-hidden="true" />
          <span>Cámara</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('remote')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            activeTab === 'remote' ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          <Smartphone className="h-4 w-4" aria-hidden="true" />
          <span>Remoto</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('gallery')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            activeTab === 'gallery' ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          <ImageIcon className="h-4 w-4" aria-hidden="true" />
          <span>Galería ({photos.length})</span>
        </button>
      </nav>

      {!isOnline && (
        <div
          className="fixed bottom-16 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-400/40 bg-[#18181D] px-3.5 py-2 text-xs font-medium text-amber-300 shadow-lg md:bottom-4"
          role="status"
        >
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sin conexión — Cámara y galería disponibles</span>
        </div>
      )}

      <PairingModal
        isOpen={pairingModalOpen}
        onClose={() => setPairingModalOpen(false)}
        role={dual.role}
        roomCode={dual.roomCode}
        remoteCount={dual.remoteCount}
        cameraOnline={dual.cameraOnline}
        pairingError={dual.pairingError}
        onCreateCameraRoom={() => {
          dual.createCameraRoom();
          setActiveTab('camera');
        }}
        onJoinRemoteRoom={(code) => {
          dual.joinRoom(code, 'remote');
          setActiveTab('remote');
          setPairingModalOpen(false);
        }}
        onLeaveRoom={() => {
          dual.leaveRoom();
        }}
        isBundledApk={dual.isBundledApk}
        serverUrl={dual.serverUrl}
        needsServerUrl={dual.needsServerUrl}
        onSaveServerUrl={dual.updateServerUrl}
      />

      <DarkroomEditorModal
        photo={editingPhoto}
        onClose={() => setEditingPhotoId(null)}
        onUpdatePhoto={updatePhoto}
        onDeletePhoto={deletePhoto}
      />
    </div>
  );
}
