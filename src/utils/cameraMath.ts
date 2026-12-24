export type AspectRatioMode = 'native' | '4:3' | '16:9' | '1:1' | '3:4';
export type GridOverlayMode = 'none' | 'thirds' | 'golden' | 'crosshair';
export type PresetId =
  | 'original'
  | 'natural'
  | 'warm_film'
  | 'cool_clean'
  | 'mono_classic'
  | 'vivid_pop';

export type ResolutionMode = 'native' | 'super_res' | 'hd' | 'fast';
export type QualityTier = 'standard' | 'high' | 'max';
export type ShootingMode = 'photo' | 'portrait' | 'night';

export interface ResolutionOption {
  id: ResolutionMode;
  label: string;
  subtitle: string;
  maxDimension: number; // 0 = exact native sensor size (no cap/upscale)
  upscaleFactor?: number; // Optional safe super-resolution multiplier
}

export const MAX_SAFE_DIMENSION = 5120; // Safe upper ceiling (~20 MP max on phones)
export const MAX_SAFE_PIXELS = 20_000_000;

export const RESOLUTION_OPTIONS: ResolutionOption[] = [
  { id: 'native', label: 'Sensor nativo', subtitle: 'Máx hardware real', maxDimension: 0, upscaleFactor: 1 },
  { id: 'super_res', label: 'Ultra HD 2×', subtitle: 'Hasta 5120 px · IA', maxDimension: MAX_SAFE_DIMENSION, upscaleFactor: 2 },
  { id: 'hd', label: 'Full HD', subtitle: 'Máx 1920 px', maxDimension: 1920, upscaleFactor: 1 },
  { id: 'fast', label: 'Rápida', subtitle: 'Máx 1280 px', maxDimension: 1280, upscaleFactor: 1 },
];

export const QUALITY_TIERS: Array<{
  id: QualityTier;
  label: string;
  shortLabel: string;
  jpegQuality: number;
}> = [
  { id: 'standard', label: 'Ligera 82%', shortLabel: '82%', jpegQuality: 0.82 },
  { id: 'high', label: 'Alta 92%', shortLabel: '92%', jpegQuality: 0.92 },
  { id: 'max', label: 'Máxima 97%', shortLabel: '97%', jpegQuality: 0.97 },
];

export interface OpticalAdjustments {
  exposure: number; // -1.5 to +1.5 EV (subtle, clean range)
  contrast: number; // -30 to +30
  saturation: number; // -100 to +40
  warmth: number; // -30 to +30
  highlights: number; // -40 to +40
  shadows: number; // -40 to +40
  vignette: number; // 0 to 60
}

export interface CameraSettings extends OpticalAdjustments {
  presetId: PresetId;
  aspectRatio: AspectRatioMode;
  gridMode: GridOverlayMode;
  timerSeconds: 0 | 3 | 10;
  zoom: number; // 1.0 to 4.0
  facingMode: 'environment' | 'user';
  resolutionMode: ResolutionMode;
  qualityTier: QualityTier;
  showHistogram: boolean;
  focusPeaking: boolean;
  zebraWarnings: boolean;
  horizonLevel: boolean;
  torchEnabled: boolean;
  burstMode: boolean;
  autoEnhanceAfterCapture: boolean;
  shootingMode: ShootingMode;
  portraitBlurStrength: number; // 0..1 optical background bokeh for Portrait mode
  volumeShutterEnabled: boolean; // Hardware volume keys & Bluetooth selfie remotes
  // Hardware-only values applied directly via MediaStreamTrack constraints when supported
  hardwareExposureEv: number;
  hardwareKelvin: number; // 0 = auto
  hardwareFocusDistance: number; // -1 = continuous AF
}

export interface LutPreset {
  id: PresetId;
  name: string;
  subtitle: string;
  adjustments: OpticalAdjustments;
}

export const DEFAULT_ADJUSTMENTS: OpticalAdjustments = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  highlights: 0,
  shadows: 0,
  vignette: 0,
};

export const DEFAULT_CAMERA_SETTINGS: CameraSettings = {
  ...DEFAULT_ADJUSTMENTS,
  presetId: 'original',
  aspectRatio: 'native',
  gridMode: 'none',
  timerSeconds: 0,
  zoom: 1,
  facingMode: 'environment',
  resolutionMode: 'native',
  qualityTier: 'max',
  showHistogram: false,
  focusPeaking: false,
  zebraWarnings: false,
  horizonLevel: false,
  torchEnabled: false,
  burstMode: false,
  autoEnhanceAfterCapture: true,
  shootingMode: 'photo',
  portraitBlurStrength: 0.65,
  volumeShutterEnabled: true,
  hardwareExposureEv: 0,
  hardwareKelvin: 0,
  hardwareFocusDistance: -1,
};

export const LUT_PRESETS: LutPreset[] = [
  {
    id: 'original',
    name: 'Original',
    subtitle: 'Sensor sin filtro',
    adjustments: { ...DEFAULT_ADJUSTMENTS },
  },
  {
    id: 'natural',
    name: 'Natural',
    subtitle: 'Contraste sutil',
    adjustments: {
      exposure: 0.05,
      contrast: 8,
      saturation: 5,
      warmth: 2,
      highlights: -10,
      shadows: 10,
      vignette: 0,
    },
  },
  {
    id: 'vivid_pop',
    name: 'Vívido',
    subtitle: 'Color limpio',
    adjustments: {
      exposure: 0.05,
      contrast: 12,
      saturation: 18,
      warmth: 3,
      highlights: -8,
      shadows: 8,
      vignette: 0,
    },
  },
  {
    id: 'warm_film',
    name: 'Cálido',
    subtitle: 'Tonos dorados',
    adjustments: {
      exposure: 0.08,
      contrast: 6,
      saturation: 6,
      warmth: 14,
      highlights: -12,
      shadows: 12,
      vignette: 10,
    },
  },
  {
    id: 'cool_clean',
    name: 'Frío',
    subtitle: 'Tonos limpios',
    adjustments: {
      exposure: 0.02,
      contrast: 10,
      saturation: -4,
      warmth: -10,
      highlights: -10,
      shadows: 10,
      vignette: 6,
    },
  },
  {
    id: 'mono_classic',
    name: 'Blanco y negro',
    subtitle: 'Monocromo clásico',
    adjustments: {
      exposure: 0,
      contrast: 18,
      saturation: -100,
      warmth: 0,
      highlights: -10,
      shadows: 8,
      vignette: 12,
    },
  },
];

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function clampAdjustments(partial: Partial<OpticalAdjustments>): OpticalAdjustments {
  return {
    exposure: clamp(partial.exposure ?? 0, -1.5, 1.5),
    contrast: clamp(partial.contrast ?? 0, -30, 30),
    saturation: clamp(partial.saturation ?? 0, -100, 40),
    warmth: clamp(partial.warmth ?? 0, -30, 30),
    highlights: clamp(partial.highlights ?? 0, -40, 40),
    shadows: clamp(partial.shadows ?? 0, -40, 40),
    vignette: clamp(partial.vignette ?? 0, 0, 60),
  };
}

export function isIdentityAdjustments(adj: OpticalAdjustments): boolean {
  return (
    Math.abs(adj.exposure) < 0.01 &&
    Math.abs(adj.contrast) < 0.5 &&
    Math.abs(adj.saturation) < 0.5 &&
    Math.abs(adj.warmth) < 0.5 &&
    Math.abs(adj.highlights) < 0.5 &&
    Math.abs(adj.shadows) < 0.5 &&
    adj.vignette < 1
  );
}

export function getPresetById(id: string): LutPreset {
  return LUT_PRESETS.find((p) => p.id === id) ?? LUT_PRESETS[0];
}

export function getResolutionOption(mode: ResolutionMode): ResolutionOption {
  return RESOLUTION_OPTIONS.find((r) => r.id === mode) ?? RESOLUTION_OPTIONS[0];
}

/**
 * Computes real output dimensions for a given resolution mode.
 * - 'native': exact sensor dimensions (0 artificial resize).
 * - 'super_res': 2x high-quality resampling capped safely at MAX_SAFE_DIMENSION / MAX_SAFE_PIXELS.
 * - 'hd' / 'fast': downscales only if source exceeds maxDimension.
 */
export function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  mode: ResolutionMode
): { width: number; height: number; upscaled: boolean } {
  const safeW = Math.max(2, Math.round(srcWidth));
  const safeH = Math.max(2, Math.round(srcHeight));
  const opt = getResolutionOption(mode);

  if (mode === 'super_res') {
    const factor = opt.upscaleFactor ?? 2;
    let targetW = safeW * factor;
    let targetH = safeH * factor;
    const maxSide = Math.max(targetW, targetH);
    if (maxSide > MAX_SAFE_DIMENSION) {
      const s = MAX_SAFE_DIMENSION / maxSide;
      targetW = Math.round(targetW * s);
      targetH = Math.round(targetH * s);
    }
    const pixels = targetW * targetH;
    if (pixels > MAX_SAFE_PIXELS) {
      const s = Math.sqrt(MAX_SAFE_PIXELS / pixels);
      targetW = Math.round(targetW * s);
      targetH = Math.round(targetH * s);
    }
    const finalW = Math.max(safeW, targetW);
    const finalH = Math.max(safeH, targetH);
    return {
      width: Math.max(2, finalW),
      height: Math.max(2, finalH),
      upscaled: finalW > safeW || finalH > safeH,
    };
  }

  if (opt.maxDimension === 0) {
    return { width: safeW, height: safeH, upscaled: false };
  }
  const scale = Math.min(1, opt.maxDimension / Math.max(safeW, safeH));
  return {
    width: Math.max(2, Math.round(safeW * scale)),
    height: Math.max(2, Math.round(safeH * scale)),
    upscaled: false,
  };
}

export function getQualityTierConfig(tier: QualityTier) {
  return QUALITY_TIERS.find((q) => q.id === tier) ?? QUALITY_TIERS[1];
}

/**
 * Produces a GPU-accelerated CSS/Canvas filter string shared between live preview,
 * instant Darkroom slider preview, and fast native export so preview matches output.
 */
export function buildCssFilterString(adj: OpticalAdjustments): string {
  if (isIdentityAdjustments(adj)) return 'none';
  const brightness = clamp(
    1 + adj.exposure * 0.24 + adj.shadows * 0.002 + adj.highlights * 0.0012,
    0.55,
    1.65
  );
  const contrast = clamp(1 + adj.contrast * 0.01 + (adj.shadows - adj.highlights) * -0.0012, 0.65, 1.55);
  const saturate = clamp(1 + adj.saturation * 0.01, 0, 1.6);
  const sepia = adj.warmth > 0 ? clamp(adj.warmth * 0.0055, 0, 0.24) : 0;
  const hueRotate = adj.warmth < 0 ? clamp(adj.warmth * 0.35, -14, 0) : 0;

  return `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)}) sepia(${sepia.toFixed(3)}) hue-rotate(${hueRotate.toFixed(1)}deg)`;
}

export function aspectRatioToNumber(mode: AspectRatioMode, srcWidth = 4, srcHeight = 3): number {
  switch (mode) {
    case '16:9':
      return 16 / 9;
    case '4:3':
      return 4 / 3;
    case '1:1':
      return 1;
    case '3:4':
      return 3 / 4;
    case 'native':
      return Math.max(1, srcWidth) / Math.max(1, srcHeight);
  }
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export function computeCropRect(
  srcWidth: number,
  srcHeight: number,
  aspectRatio: AspectRatioMode,
  zoom: number
): CropRect {
  const safeW = Math.max(1, srcWidth);
  const safeH = Math.max(1, srcHeight);
  const safeZoom = clamp(zoom, 1, 4);
  const targetAspect = aspectRatioToNumber(aspectRatio, safeW, safeH);
  const srcAspect = safeW / safeH;

  let baseW = safeW;
  let baseH = safeH;

  if (aspectRatio !== 'native') {
    if (srcAspect > targetAspect) {
      baseH = safeH;
      baseW = safeH * targetAspect;
    } else {
      baseW = safeW;
      baseH = safeW / targetAspect;
    }
  }

  const sw = Math.max(1, Math.round(baseW / safeZoom));
  const sh = Math.max(1, Math.round(baseH / safeZoom));
  const sx = Math.max(0, Math.round((safeW - sw) / 2));
  const sy = Math.max(0, Math.round((safeH - sh) / 2));

  return { sx, sy, sw, sh };
}

export function computeLumaHistogram(rgba: Uint8ClampedArray, bins = 32): number[] {
  const safeBins = Math.max(4, bins);
  const counts = new Array<number>(safeBins).fill(0);
  if (rgba.length < 4) return counts;

  let maxCount = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const lum = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    const bin = Math.min(safeBins - 1, Math.max(0, Math.floor((lum / 256) * safeBins)));
    counts[bin] += 1;
    if (counts[bin] > maxCount) maxCount = counts[bin];
  }

  if (maxCount === 0) return counts;
  return counts.map((c) => Number((c / maxCount).toFixed(3)));
}

export function computeClippedHighlightRatio(rgba: Uint8ClampedArray): number {
  if (rgba.length < 4) return 0;
  const totalPixels = Math.floor(rgba.length / 4);
  let clipped = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] >= 245 && rgba[i + 1] >= 245 && rgba[i + 2] >= 245) {
      clipped += 1;
    }
  }
  return totalPixels > 0 ? clipped / totalPixels : 0;
}

export function formatEvLabel(ev: number): string {
  const rounded = Math.round(ev * 10) / 10;
  if (Math.abs(rounded) < 0.05) return '0.0 EV';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} EV`;
}

export function formatZoomLabel(zoom: number): string {
  return `${clamp(zoom, 1, 4).toFixed(1)}×`;
}

export function formatMegapixels(width: number, height: number): string {
  const mp = (Math.max(0, width) * Math.max(0, height)) / 1_000_000;
  if (mp <= 0) return '—';
  if (mp >= 10) return `${mp.toFixed(1)} MP`;
  return `${mp.toFixed(1)} MP`;
}

export function estimateDataUrlBytes(dataUrl: string): number {
  if (!dataUrl) return 0;
  const commaIdx = dataUrl.indexOf(',');
  const base64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  return Math.max(0, Math.round((base64Len * 3) / 4));
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
