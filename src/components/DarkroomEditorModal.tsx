import React, { useEffect, useRef, useState } from 'react';
import { Check, Download, Loader2, RotateCcw, Share2, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react';
import {
  buildCssFilterString,
  DEFAULT_ADJUSTMENTS,
  formatBytes,
  formatMegapixels,
  LUT_PRESETS,
  QUALITY_TIERS,
  RESOLUTION_OPTIONS,
  type OpticalAdjustments,
  type PresetId,
  type QualityTier,
  type ResolutionMode,
} from '../utils/cameraMath.ts';
import {
  ENHANCE_STYLE_PRESETS,
  type EnhanceStyleId,
} from '../utils/computationalPhoto.ts';
import type { CapturedPhoto } from '../utils/galleryStore.ts';
import {
  downloadPhotoBlob,
  exportEditedDataUrl,
  runRealPhotoEnhancement,
  sharePhotoBlob,
} from '../utils/imageProcessor.ts';

interface DarkroomEditorModalProps {
  photo: CapturedPhoto | null;
  onClose: () => void;
  onUpdatePhoto: (updated: CapturedPhoto) => void;
  onDeletePhoto: (id: string) => void;
}

export const DarkroomEditorModal: React.FC<DarkroomEditorModalProps> = ({
  photo,
  onClose,
  onUpdatePhoto,
  onDeletePhoto,
}) => {
  const [adjustments, setAdjustments] = useState<OpticalAdjustments>(DEFAULT_ADJUSTMENTS);
  const [presetId, setPresetId] = useState<PresetId>('original');
  const [resolutionMode, setResolutionMode] = useState<ResolutionMode>('native');
  const [qualityTier, setQualityTier] = useState<QualityTier>('high');
  const [splitPercent, setSplitPercent] = useState<number>(100);
  const [activeStyleId, setActiveStyleId] = useState<EnhanceStyleId>('pro_hdr');
  const [enhancedUrl, setEnhancedUrl] = useState<string | undefined>(undefined);
  const [enhancedWidth, setEnhancedWidth] = useState<number>(0);
  const [enhancedHeight, setEnhancedHeight] = useState<number>(0);
  const [enhancedBytes, setEnhancedBytes] = useState<number>(0);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveToast, setSaveToast] = useState<{ ok: boolean; text: string } | null>(null);
  const saveToastTimerRef = useRef<number | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | undefined>(undefined);

  const showSaveToast = (ok: boolean, text: string) => {
    setSaveToast({ ok, text });
    if (saveToastTimerRef.current) window.clearTimeout(saveToastTimerRef.current);
    saveToastTimerRef.current = window.setTimeout(() => setSaveToast(null), 3200);
  };

  useEffect(() => {
    return () => {
      if (saveToastTimerRef.current) window.clearTimeout(saveToastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!photo) return;
    setAdjustments({ ...DEFAULT_ADJUSTMENTS, ...photo.adjustments });
    setPresetId(photo.presetId);
    setResolutionMode(photo.resolutionMode || 'native');
    setQualityTier(photo.qualityTier || 'high');
    setActiveStyleId(photo.enhanceStyleId || 'pro_hdr');
    setEnhancedUrl(photo.enhancedDataUrl);
    setEnhancedWidth(photo.width);
    setEnhancedHeight(photo.height);
    setEnhancedBytes(photo.sizeBytes);
    setAiSummary(photo.aiSummary);
    setAiError(null);
    setSavedNotice(false);
    setSplitPercent(photo.enhancedDataUrl ? 55 : 100);
  }, [photo?.id]);

  // Keep synced if background auto-enhance finishes while editor is open
  useEffect(() => {
    if (!photo) return;
    if (photo.enhancedDataUrl && !enhancedUrl && !isEnhancing) {
      setEnhancedUrl(photo.enhancedDataUrl);
      setEnhancedWidth(photo.width);
      setEnhancedHeight(photo.height);
      setEnhancedBytes(photo.sizeBytes);
      setAiSummary(photo.aiSummary);
      setActiveStyleId(photo.enhanceStyleId || 'pro_hdr');
      setSplitPercent(55);
    }
  }, [photo?.enhancedDataUrl, photo?.aiSummary, photo?.enhanceStyleId, photo?.width, photo?.height, photo?.sizeBytes, enhancedUrl, isEnhancing]);

  if (!photo) return null;

  const previewFilter = buildCssFilterString(adjustments);
  const displaySourceUrl = enhancedUrl || photo.rawDataUrl;
  const displayW = enhancedWidth || photo.width;
  const displayH = enhancedHeight || photo.height;
  const displayBytes = enhancedBytes || photo.sizeBytes;

  const handleSave = async (): Promise<CapturedPhoto | null> => {
    setIsSaving(true);
    setAiError(null);
    try {
      const effectiveExportMode: ResolutionMode =
        resolutionMode === 'super_res' && photo.resolutionMode === 'super_res' && enhancedUrl
          ? 'native'
          : resolutionMode;
      const rendered = await exportEditedDataUrl(
        displaySourceUrl,
        adjustments,
        effectiveExportMode,
        qualityTier
      );
      const updated: CapturedPhoto = {
        ...photo,
        adjustments,
        presetId,
        resolutionMode,
        qualityTier,
        enhancedDataUrl: enhancedUrl,
        enhanceStyleId: enhancedUrl ? activeStyleId : undefined,
        enhanceStatus: enhancedUrl ? 'done' : 'idle',
        processedDataUrl: rendered.processedDataUrl,
        thumbDataUrl: rendered.thumbDataUrl,
        width: rendered.width,
        height: rendered.height,
        sizeBytes: rendered.sizeBytes,
        aiSummary,
      };
      setEnhancedWidth(rendered.width);
      setEnhancedHeight(rendered.height);
      setEnhancedBytes(rendered.sizeBytes);
      onUpdatePhoto(updated);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 1800);
      return updated;
    } catch {
      setAiError('No se pudo exportar la foto.');
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownload = async () => {
    const saved = await handleSave();
    const target = saved ?? photo;
    const res = await downloadPhotoBlob(
      target.processedDataUrl,
      `optica-dual-${target.width}x${target.height}-${target.id.slice(0, 6)}.jpg`
    );
    showSaveToast(res.ok, res.message);
  };

  const handleShare = async () => {
    const saved = await handleSave();
    const target = saved ?? photo;
    const res = await sharePhotoBlob(
      target.processedDataUrl,
      `optica-dual-${target.width}x${target.height}-${target.id.slice(0, 6)}.jpg`
    );
    showSaveToast(res.ok, res.message);
  };

  const runEnhance = async (styleId: EnhanceStyleId, useCloud: boolean) => {
    setIsEnhancing(true);
    setAiError(null);
    setActiveStyleId(styleId);
    const stylePreset = ENHANCE_STYLE_PRESETS.find((p) => p.id === styleId) ?? ENHANCE_STYLE_PRESETS[0];
    try {
      const result = await runRealPhotoEnhancement(photo.rawDataUrl, {
        thumbDataUrl: photo.thumbDataUrl,
        styleId,
        styleGoal: `${stylePreset.label}: ${stylePreset.subtitle}`,
        useCloudRecipe: useCloud,
        qualityTier,
        resolutionMode,
        explicitRecipe: useCloud ? undefined : stylePreset.recipe,
      });

      setEnhancedUrl(result.enhancedDataUrl);
      setEnhancedWidth(result.width);
      setEnhancedHeight(result.height);
      setEnhancedBytes(result.sizeBytes);
      setAiSummary(
        result.usedCloudAi
          ? `IA Gemini + Revelado HDR: ${result.summary}`
          : `${stylePreset.label}: ${result.summary}`
      );
      setSplitPercent(55);

      const updated: CapturedPhoto = {
        ...photo,
        enhancedDataUrl: result.enhancedDataUrl,
        processedDataUrl: result.enhancedDataUrl,
        thumbDataUrl: result.thumbDataUrl,
        width: result.width,
        height: result.height,
        sizeBytes: result.sizeBytes,
        enhanceStyleId: styleId,
        enhanceStatus: 'done',
        aiSummary: result.summary,
        adjustments,
        presetId,
        resolutionMode,
        qualityTier,
      };
      onUpdatePhoto(updated);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'No se pudo mejorar la foto.');
    } finally {
      setIsEnhancing(false);
    }
  };

  const handleRevertToRaw = () => {
    setEnhancedUrl(undefined);
    setEnhancedWidth(photo.width);
    setEnhancedHeight(photo.height);
    setEnhancedBytes(photo.sizeBytes);
    setAiSummary(undefined);
    setAdjustments({ ...DEFAULT_ADJUSTMENTS });
    setPresetId('original');
    setSplitPercent(100);
    onUpdatePhoto({
      ...photo,
      enhancedDataUrl: undefined,
      enhanceStyleId: undefined,
      enhanceStatus: 'idle',
      aiSummary: undefined,
      processedDataUrl: photo.rawDataUrl,
      adjustments: { ...DEFAULT_ADJUSTMENTS },
      presetId: 'original',
    });
  };

  const handleSelectPreset = (id: PresetId) => {
    const found = LUT_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setPresetId(found.id);
    setAdjustments({ ...found.adjustments });
  };

  const sliderConfigs: Array<{
    key: keyof OpticalAdjustments;
    label: string;
    min: number;
    max: number;
    step: number;
    format?: (v: number) => string;
  }> = [
    { key: 'exposure', label: 'Exposición', min: -1.5, max: 1.5, step: 0.05, format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}` },
    { key: 'contrast', label: 'Contraste', min: -30, max: 30, step: 1 },
    { key: 'saturation', label: 'Color / Saturación', min: -100, max: 40, step: 1 },
    { key: 'warmth', label: 'Temperatura', min: -30, max: 30, step: 1 },
    { key: 'highlights', label: 'Luces', min: -40, max: 40, step: 1 },
    { key: 'shadows', label: 'Sombras', min: -40, max: 40, step: 1 },
    { key: 'vignette', label: 'Viñeta', min: 0, max: 60, step: 1 },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex h-dvh w-full flex-col overflow-hidden bg-[#09090B] text-zinc-100 safe-pt safe-pb safe-px landscape:flex-row lg:flex-row"
      role="dialog"
      aria-modal="true"
      aria-labelledby="darkroom-title"
    >
      {/* Real Before / After Comparison Viewport */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-black">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#0A0A0C] px-3 py-2 sm:px-4 sm:py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 id="darkroom-title" className="font-display text-sm font-semibold text-white truncate sm:text-base">
                Editor de foto
              </h2>
              {enhancedUrl && (
                <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                  IA
                </span>
              )}
            </div>
            <p className="font-mono-tech text-[10px] text-zinc-400 truncate sm:text-[11px]">
              {formatMegapixels(displayW, displayH)} · {displayW}×{displayH} ·{' '}
              {formatBytes(displayBytes)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handleShare}
              disabled={isSaving || isEnhancing}
              aria-label="Compartir foto"
              title="Compartir o guardar en galería"
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/15 bg-white/5 text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-60"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={isSaving || isEnhancing}
              data-testid="editor-download-button"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:opacity-60 whitespace-nowrap"
            >
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Guardar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/15 bg-white/5 text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Cerrar editor de foto"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2 sm:p-3">
          <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black">
            {/* Untouched Raw Original (right side) */}
            <img
              src={photo.rawDataUrl}
              alt="Captura original sin mejoras"
              className="block h-full w-full object-contain"
            />
            {/* Real Enhanced Image + Instant GPU Sliders (left side) */}
            <img
              src={displaySourceUrl}
              alt="Fotografía mejorada"
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
              style={{
                filter: previewFilter === 'none' ? undefined : previewFilter,
                clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
              }}
            />
            {adjustments.vignette > 1 && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
                  background: `radial-gradient(circle, transparent 45%, rgba(0,0,0,${(
                    (adjustments.vignette / 100) *
                    0.65
                  ).toFixed(2)}) 100%)`,
                }}
              />
            )}
            {splitPercent > 2 && splitPercent < 98 && (
              <div
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber-400"
                style={{ left: `${splitPercent}%` }}
              />
            )}
            <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 flex justify-between text-[10px] font-medium text-white sm:text-[11px]">
              <span className="rounded bg-black/75 px-2 py-0.5 text-amber-300">
                {enhancedUrl ? 'Mejorada IA' : 'Editada'}
              </span>
              <span className="rounded bg-black/75 px-2 py-0.5">Original</span>
            </div>
            {saveToast && (
              <div
                role="status"
                data-testid="editor-save-toast"
                className={`pointer-events-none absolute left-1/2 top-2.5 z-20 flex max-w-[92%] -translate-x-1/2 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium shadow-xl ${
                  saveToast.ok
                    ? 'border-emerald-400/45 bg-black/90 text-emerald-300'
                    : 'border-rose-400/45 bg-black/90 text-rose-300'
                }`}
              >
                {saveToast.ok && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                <span className="truncate">{saveToast.text}</span>
              </div>
            )}
            {isEnhancing && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/55">
                <Loader2 className="h-7 w-7 animate-spin text-amber-400" aria-hidden="true" />
                <span className="rounded-lg bg-black/80 px-3 py-1 text-xs font-medium text-white">
                  Aplicando revelado HDR, nitidez y color…
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5 border-t border-white/10 bg-[#0D0D10] px-3 py-2 sm:gap-3 sm:px-4">
          <label htmlFor="before-after-slider" className="text-[11px] font-medium text-zinc-400 whitespace-nowrap sm:text-xs">
            Antes / Después
          </label>
          <input
            id="before-after-slider"
            type="range"
            min={0}
            max={100}
            value={splitPercent}
            onChange={(e) => setSplitPercent(Number(e.target.value))}
            className="pro-slider flex-1"
          />
          <span className="font-mono-tech w-9 text-right text-[11px] text-zinc-300 sm:w-10 sm:text-xs">
            {splitPercent}%
          </span>
        </div>
      </div>

      {/* Controls Sidebar */}
      <aside className="flex min-h-0 max-h-[44dvh] w-full shrink-0 flex-col overflow-y-auto border-t border-white/10 bg-[#121216] p-3.5 landscape:h-full landscape:max-h-none landscape:w-[300px] landscape:border-l landscape:border-t-0 sm:p-4 lg:h-full lg:max-h-none lg:w-[380px] lg:border-l lg:border-t-0 lg:p-5">
        {/* Primary Real AI Enhancement Card */}
        <div className="rounded-xl border border-amber-400/35 bg-amber-500/[0.06] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Sparkles className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>Mejora real de foto (IA + HDR)</span>
            </div>
            {enhancedUrl && (
              <button
                type="button"
                onClick={handleRevertToRaw}
                disabled={isEnhancing}
                className="text-[11px] font-medium text-zinc-400 hover:text-white"
              >
                Ver original
              </button>
            )}
          </div>

          <p className="mt-1 text-[11px] leading-snug text-zinc-300">
            Levanta sombras, controla altas luces, corrige balance de blancos, limpia ruido nocturno y añade micro-nitidez sin congelar tu teléfono.
          </p>

          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            {ENHANCE_STYLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={isEnhancing}
                onClick={() => void runEnhance(preset.id, false)}
                className={`min-h-[40px] rounded-lg border px-2.5 py-1.5 text-left transition-colors disabled:opacity-60 ${
                  enhancedUrl && activeStyleId === preset.id
                    ? 'border-amber-400 bg-amber-500/20 text-white'
                    : 'border-white/10 bg-black/35 text-zinc-300 hover:bg-white/[0.08]'
                }`}
              >
                <div className="text-[11px] font-semibold">{preset.label}</div>
                <div className="text-[9px] text-zinc-400 truncate">{preset.subtitle}</div>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void runEnhance(activeStyleId, true)}
            disabled={isEnhancing}
            data-testid="editor-ai-enhance-button"
            className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-60"
          >
            {isEnhancing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Mejorando imagen…</span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>{enhancedUrl ? 'Re-optimizar con Gemini IA' : 'Mejorar foto ahora con IA'}</span>
              </>
            )}
          </button>

          {aiSummary && (
            <p className="mt-2 rounded-lg bg-black/40 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-100">
              {aiSummary}
            </p>
          )}
          {aiError && (
            <p className="mt-2 text-xs text-rose-400" role="alert">
              {aiError}
            </p>
          )}
        </div>

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || isEnhancing}
            className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/15 disabled:opacity-60"
          >
            {savedNotice ? (
              <>
                <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span>Guardado</span>
              </>
            ) : (
              <span>{isSaving ? 'Exportando…' : 'Guardar cambios'}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleSelectPreset('original')}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-zinc-300 hover:bg-white/10"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>

        <div className="mt-4">
          <span className="text-xs font-semibold text-zinc-300">Estilos extra</span>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {LUT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`min-h-[38px] rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
                  presetId === preset.id
                    ? 'border-amber-400/60 bg-amber-500/15 text-white'
                    : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                }`}
              >
                <div className="text-xs font-semibold">{preset.name}</div>
                <div className="text-[10px] text-zinc-400 truncate">{preset.subtitle}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
            <SlidersHorizontal className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            <span>Ajuste fino</span>
          </div>
          {sliderConfigs.map((item) => {
            const val = adjustments[item.key];
            return (
              <div key={item.key} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor={`slider-${item.key}`} className="text-zinc-300">
                    {item.label}
                  </label>
                  <span className="font-mono-tech text-zinc-400">
                    {item.format ? item.format(val) : Math.round(val)}
                  </span>
                </div>
                <input
                  id={`slider-${item.key}`}
                  type="range"
                  min={item.min}
                  max={item.max}
                  step={item.step}
                  value={val}
                  onChange={(e) =>
                    setAdjustments((prev) => ({
                      ...prev,
                      [item.key]: Number(e.target.value),
                    }))
                  }
                  className="pro-slider w-full"
                />
              </div>
            );
          })}
        </div>

        <div className="mt-4 space-y-2 border-t border-white/10 pt-4">
          <span className="text-xs font-semibold text-zinc-300">Exportación</span>
          <div className="grid grid-cols-2 gap-1.5">
            {RESOLUTION_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setResolutionMode(opt.id)}
                className={`min-h-[38px] rounded-lg border px-1.5 py-1 text-center text-[11px] font-medium transition-colors ${
                  resolutionMode === opt.id
                    ? 'border-amber-400/60 bg-amber-500/20 text-amber-300'
                    : 'border-white/10 bg-white/5 text-zinc-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {QUALITY_TIERS.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => setQualityTier(q.id)}
                className={`min-h-[34px] rounded-lg border px-1.5 text-[11px] font-medium transition-colors ${
                  qualityTier === q.id
                    ? 'border-zinc-200 bg-zinc-200 text-zinc-950'
                    : 'border-white/10 bg-white/5 text-zinc-300'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 border-t border-white/10 pt-4">
          <button
            type="button"
            onClick={() => {
              onDeletePhoto(photo.id);
              onClose();
            }}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/20"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>Eliminar foto</span>
          </button>
        </div>
      </aside>
    </div>
  );
};
