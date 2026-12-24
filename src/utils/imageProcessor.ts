import {
  buildCssFilterString,
  clamp,
  computeCropRect,
  computeTargetDimensions,
  estimateDataUrlBytes,
  getQualityTierConfig,
  isIdentityAdjustments,
  MAX_SAFE_DIMENSION,
  MAX_SAFE_PIXELS,
  type AspectRatioMode,
  type OpticalAdjustments,
  type QualityTier,
  type ResolutionMode,
} from './cameraMath.ts';
import {
  applyComputationalEnhance,
  computeAutoRecipeFromStats,
  stackNightFrames,
  type EnhanceRecipe,
  type EnhanceStyleId,
} from './computationalPhoto.ts';
import { buildApiUrl } from './serverUrl.ts';

let sharedWorker: Worker | null = null;
let workerDisabled = false;
let workerJobId = 1;
const workerCallbacks = new Map<
  number,
  { resolve: (pixels: Uint8ClampedArray) => void; reject: (err: Error) => void }
>();

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 16);
  });
}

function getEnhanceWorker(): Worker | null {
  if (workerDisabled || typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }
  if (sharedWorker) return sharedWorker;
  try {
    const worker = new Worker(new URL('./photoEnhanceWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (
      event: MessageEvent<{ id: number; ok: boolean; pixels?: ArrayBuffer; error?: string }>
    ) => {
      const cb = workerCallbacks.get(event.data.id);
      if (!cb) return;
      workerCallbacks.delete(event.data.id);
      if (event.data.ok && event.data.pixels) {
        cb.resolve(new Uint8ClampedArray(event.data.pixels));
      } else {
        cb.reject(new Error(event.data.error || 'Error en worker de mejora.'));
      }
    };
    worker.onerror = () => {
      workerDisabled = true;
      for (const [, cb] of workerCallbacks) {
        cb.reject(new Error('WORKER_UNAVAILABLE'));
      }
      workerCallbacks.clear();
      try {
        worker.terminate();
      } catch {
        // Ignore terminate errors
      }
      sharedWorker = null;
    };
    worker.onmessageerror = () => {
      workerDisabled = true;
      for (const [, cb] of workerCallbacks) {
        cb.reject(new Error('WORKER_UNAVAILABLE'));
      }
      workerCallbacks.clear();
      sharedWorker = null;
    };
    sharedWorker = worker;
    return worker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

async function runEnhanceOffMainThread(
  input: Uint8ClampedArray,
  width: number,
  height: number,
  recipe: Partial<EnhanceRecipe>
): Promise<Uint8ClampedArray> {
  const worker = getEnhanceWorker();
  if (worker) {
    try {
      const id = workerJobId++;
      // Transfer a cloned buffer so `input` stays intact if we need to fall back cleanly
      const copy = input.buffer.slice(
        input.byteOffset,
        input.byteOffset + input.byteLength
      ) as ArrayBuffer;
      const result = await new Promise<Uint8ClampedArray>((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          workerCallbacks.delete(id);
          reject(new Error('WORKER_TIMEOUT'));
        }, 12000);
        workerCallbacks.set(id, {
          resolve: (pixels) => {
            window.clearTimeout(timeoutId);
            resolve(pixels);
          },
          reject: (err) => {
            window.clearTimeout(timeoutId);
            reject(err);
          },
        });
        worker.postMessage({ id, kind: 'enhance', pixels: copy, width, height, recipe }, [copy]);
      });
      return result;
    } catch {
      // Seamless fallback on Android WebViews / older Chrome where module workers are blocked
      workerDisabled = true;
    }
  }
  await yieldFrame();
  return applyComputationalEnhance(input, width, height, recipe);
}

async function runStackAndEnhanceOffMainThread(
  frames: Uint8ClampedArray[],
  width: number,
  height: number,
  recipe: Partial<EnhanceRecipe>
): Promise<Uint8ClampedArray> {
  const worker = getEnhanceWorker();
  if (worker) {
    try {
      const id = workerJobId++;
      const transfers = frames.map(
        (f) => f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer
      );
      const result = await new Promise<Uint8ClampedArray>((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          workerCallbacks.delete(id);
          reject(new Error('WORKER_TIMEOUT'));
        }, 15000);
        workerCallbacks.set(id, {
          resolve: (pixels) => {
            window.clearTimeout(timeoutId);
            resolve(pixels);
          },
          reject: (err) => {
            window.clearTimeout(timeoutId);
            reject(err);
          },
        });
        worker.postMessage(
          { id, kind: 'stack_and_enhance', frames: transfers, width, height, recipe },
          transfers
        );
      });
      return result;
    } catch {
      workerDisabled = true;
    }
  }
  await yieldFrame();
  const stacked = stackNightFrames(frames, width, height);
  return applyComputationalEnhance(stacked, width, height, recipe);
}

/**
 * Reliable full-resolution file download via Blob URL (prevents truncation on mobile Safari/Chrome
 * with large 12 MP data URLs).
 */
export interface SavePhotoResult {
  ok: boolean;
  method: 'native' | 'share' | 'download';
  message: string;
}

interface OpticaNativeBridge {
  savePhoto?: (base64OrDataUrl: string, filename: string) => string;
  sharePhoto?: (base64OrDataUrl: string, filename: string) => string;
}

export function getOpticaNativeBridge(): OpticaNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { OpticaNative?: OpticaNativeBridge }).OpticaNative;
  return bridge && typeof bridge === 'object' ? bridge : null;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Formato de imagen inválido.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64 = dataUrl.slice(commaIdx + 1);
  const binStr = atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function downloadPhotoBlob(
  dataUrl: string,
  filename: string
): Promise<SavePhotoResult> {
  // 1. Compiled Android APK: save straight into MediaStore (Pictures/Optica Dual)
  const native = getOpticaNativeBridge();
  if (native?.savePhoto) {
    try {
      const rawRes = native.savePhoto(dataUrl, filename);
      const parsed = JSON.parse(rawRes) as { ok?: boolean; location?: string; error?: string };
      if (parsed.ok) {
        return {
          ok: true,
          method: 'native',
          message: `Guardada en tu galería (${parsed.location || 'Pictures/Optica Dual'})`,
        };
      }
      return {
        ok: false,
        method: 'native',
        message: parsed.error || 'Android no permitió guardar la imagen.',
      };
    } catch {
      return {
        ok: false,
        method: 'native',
        message: 'Error al guardar en la galería del teléfono.',
      };
    }
  }

  // 2. Web / PWA / Mobile browsers: build real binary Blob (never fragile fetch(dataUrl) for huge JPEGs)
  try {
    const blob = dataUrlToBlob(dataUrl);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    return {
      ok: true,
      method: 'download',
      message: 'Foto descargada en tu dispositivo',
    };
  } catch {
    try {
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      return {
        ok: true,
        method: 'download',
        message: 'Descarga iniciada',
      };
    } catch {
      return {
        ok: false,
        method: 'download',
        message: 'No se pudo descargar. Prueba con Compartir.',
      };
    }
  }
}

export async function sharePhotoBlob(
  dataUrl: string,
  filename: string
): Promise<SavePhotoResult> {
  const native = getOpticaNativeBridge();
  if (native?.sharePhoto) {
    try {
      const rawRes = native.sharePhoto(dataUrl, filename);
      const parsed = JSON.parse(rawRes) as { ok?: boolean; error?: string };
      if (parsed.ok) {
        return { ok: true, method: 'share', message: 'Menú para compartir abierto' };
      }
      return { ok: false, method: 'share', message: parsed.error || 'No se pudo compartir.' };
    } catch {
      return { ok: false, method: 'share', message: 'No se pudo abrir compartir.' };
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const blob = dataUrlToBlob(dataUrl);
      const file = new File([blob], filename, { type: blob.type || 'image/jpeg' });
      const canShareFiles =
        typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({ files: [file], title: 'Óptica Dual' });
        return { ok: true, method: 'share', message: 'Foto lista para guardar o compartir' };
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: true, method: 'share', message: 'Compartir cancelado' };
      }
    }
  }

  return downloadPhotoBlob(dataUrl, filename);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar la imagen.'));
    img.src = src;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No se pudo leer la fotografía.'));
    reader.readAsDataURL(blob);
  });
}

function drawVignette(ctx: CanvasRenderingContext2D, width: number, height: number, strength: number): void {
  const vig = clamp(strength, 0, 60) / 100;
  if (vig <= 0.01) return;
  const cx = width / 2;
  const cy = height / 2;
  const outerR = Math.hypot(cx, cy);
  const grad = ctx.createRadialGradient(cx, cy, outerR * 0.42, cx, cy, outerR);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${(vig * 0.65).toFixed(3)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Generates a lightweight thumbnail (max 420px wide) so the gallery scrolls smoothly at 60fps.
 */
export function makeThumbnailFromSource(
  source: HTMLVideoElement | HTMLImageElement | ImageBitmap,
  maxWidth = 420
): string {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;
  if (!srcW || !srcH) return '';
  const scale = Math.min(1, maxWidth / Math.max(srcW, srcH));
  const w = Math.max(2, Math.round(srcW * scale));
  const h = Math.max(2, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(source, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.72);
}

/**
 * Computes real output dimensions WITHOUT ever fake-upscaling beyond the actual source pixels.
 */
function computeRealOutputSize(
  cropW: number,
  cropH: number,
  resolutionMode: ResolutionMode
): { width: number; height: number; upscaled: boolean } {
  return computeTargetDimensions(cropW, cropH, resolutionMode);
}

export interface CaptureOutput {
  rawDataUrl: string;
  processedDataUrl: string;
  thumbDataUrl: string;
  remotePreviewDataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  sourceLabel: string;
}

/**
 * Fast, real native camera capture pipeline:
 * 1. When given a real camera VideoTrack in 'native' mode with ImageCapture available,
 *    attempts hardware `takePhoto()` to get the phone's TRUE full-resolution JPEG from its ISP.
 * 2. Never upscales beyond real pixels and never runs slow CPU pixel loops.
 * 3. Uses GPU-accelerated canvas filter only when adjustments differ from identity.
 */
export async function renderRealCapture(
  source: HTMLVideoElement | HTMLImageElement,
  options: {
    track?: MediaStreamTrack | null;
    aspectRatio: AspectRatioMode;
    zoom: number;
    mirror?: boolean;
    adjustments: OpticalAdjustments;
    resolutionMode: ResolutionMode;
    qualityTier: QualityTier;
    sourceKind: 'camera' | 'demo';
  }
): Promise<CaptureOutput> {
  const tier = getQualityTierConfig(options.qualityTier);
  const identity = isIdentityAdjustments(options.adjustments);
  const filterStr = buildCssFilterString(options.adjustments);

  // Path A: Try real hardware ImageCapture.takePhoto() explicitly requesting MAX sensor width/height!
  if (
    options.sourceKind === 'camera' &&
    options.track &&
    (options.resolutionMode === 'native' || options.resolutionMode === 'super_res') &&
    typeof window !== 'undefined' &&
    'ImageCapture' in window
  ) {
    try {
      const ImageCaptureCtor = (
        window as unknown as {
          ImageCapture: new (track: MediaStreamTrack) => {
            getPhotoCapabilities?: () => Promise<{
              imageWidth?: { max?: number };
              imageHeight?: { max?: number };
            }>;
            takePhoto: (settings?: { imageWidth?: number; imageHeight?: number }) => Promise<Blob>;
          };
        }
      ).ImageCapture;
      const ic = new ImageCaptureCtor(options.track);

      let photoSettings: { imageWidth?: number; imageHeight?: number } | undefined;
      if (typeof ic.getPhotoCapabilities === 'function') {
        try {
          const pCaps = await ic.getPhotoCapabilities();
          if (pCaps?.imageWidth?.max && pCaps?.imageHeight?.max) {
            photoSettings = {
              imageWidth: pCaps.imageWidth.max,
              imageHeight: pCaps.imageHeight.max,
            };
          }
        } catch {
          // Proceed with default takePhoto() if capabilities query fails
        }
      }

      const blob = photoSettings ? await ic.takePhoto(photoSettings) : await ic.takePhoto();
      const rawDataUrl = await blobToDataUrl(blob);

      // If untouched original sensor frame & no crop/zoom/mirror/upscale, keep exact hardware JPEG losslessly!
      if (
        options.resolutionMode === 'native' &&
        identity &&
        options.aspectRatio === 'native' &&
        options.zoom <= 1.02 &&
        !options.mirror
      ) {
        const img = await loadImage(rawDataUrl);
        const thumbDataUrl = makeThumbnailFromSource(img, 420);
        const remotePreviewDataUrl = makeThumbnailFromSource(img, 960);
        return {
          rawDataUrl,
          processedDataUrl: rawDataUrl,
          thumbDataUrl,
          remotePreviewDataUrl,
          width: img.naturalWidth,
          height: img.naturalHeight,
          sizeBytes: blob.size || estimateDataUrlBytes(rawDataUrl),
          sourceLabel: 'Sensor nativo máx',
        };
      }

      const img = await loadImage(rawDataUrl);
      const crop = computeCropRect(img.naturalWidth, img.naturalHeight, options.aspectRatio, options.zoom);
      const out = computeRealOutputSize(crop.sw, crop.sh, options.resolutionMode);
      const canvas = document.createElement('canvas');
      canvas.width = out.width;
      canvas.height = out.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Contexto 2D no disponible.');

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.save();
      if (options.mirror) {
        ctx.translate(out.width, 0);
        ctx.scale(-1, 1);
      }
      if (!identity) ctx.filter = filterStr;
      ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, out.width, out.height);
      ctx.restore();
      if (options.adjustments.vignette > 0) {
        drawVignette(ctx, out.width, out.height, options.adjustments.vignette);
      }

      const processedDataUrl = canvas.toDataURL('image/jpeg', tier.jpegQuality);
      const thumbDataUrl = makeThumbnailFromSource(canvas as unknown as HTMLImageElement, 420) || makeThumbnailFromSource(img, 420);
      const remotePreviewDataUrl = makeThumbnailFromSource(img, 960);
      return {
        rawDataUrl,
        processedDataUrl,
        thumbDataUrl,
        remotePreviewDataUrl,
        width: out.width,
        height: out.height,
        sizeBytes: estimateDataUrlBytes(processedDataUrl),
        sourceLabel: out.upscaled ? 'Sensor + 2× Ultra HD' : 'Sensor nativo máx',
      };
    } catch {
      // Hardware takePhoto not supported by this browser/camera -> fall back to native video canvas
    }
  }

  // Path B: Fast native <video> / <img> canvas capture.
  // Keep rawDataUrl at native cropped dimensions so Ultra HD 2x enhancement never double-upscales to 4x!
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH) {
    throw new Error('La señal de cámara aún no está lista.');
  }

  const crop = computeCropRect(srcW, srcH, options.aspectRatio, options.zoom);
  const rawOut = computeRealOutputSize(
    crop.sw,
    crop.sh,
    options.resolutionMode === 'super_res' ? 'native' : options.resolutionMode
  );
  const out = computeRealOutputSize(crop.sw, crop.sh, options.resolutionMode);

  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = rawOut.width;
  rawCanvas.height = rawOut.height;
  const rawCtx = rawCanvas.getContext('2d');
  if (!rawCtx) throw new Error('Contexto 2D no disponible.');

  rawCtx.imageSmoothingEnabled = true;
  rawCtx.imageSmoothingQuality = 'high';
  rawCtx.save();
  if (options.mirror) {
    rawCtx.translate(rawOut.width, 0);
    rawCtx.scale(-1, 1);
  }
  rawCtx.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, rawOut.width, rawOut.height);
  rawCtx.restore();

  const rawDataUrl = rawCanvas.toDataURL('image/jpeg', tier.jpegQuality);
  let processedDataUrl = rawDataUrl;

  if (!identity || out.upscaled) {
    const procCanvas = document.createElement('canvas');
    procCanvas.width = out.width;
    procCanvas.height = out.height;
    const procCtx = procCanvas.getContext('2d');
    if (procCtx) {
      procCtx.imageSmoothingEnabled = true;
      procCtx.imageSmoothingQuality = 'high';
      if (!identity) procCtx.filter = filterStr;
      procCtx.drawImage(rawCanvas, 0, 0, out.width, out.height);
      procCtx.filter = 'none';
      if (options.adjustments.vignette > 0) {
        drawVignette(procCtx, out.width, out.height, options.adjustments.vignette);
      }
      processedDataUrl = procCanvas.toDataURL('image/jpeg', tier.jpegQuality);
    }
  }

  const thumbCanvas = document.createElement('canvas');
  const thumbScale = Math.min(1, 420 / Math.max(rawOut.width, rawOut.height));
  thumbCanvas.width = Math.max(2, Math.round(rawOut.width * thumbScale));
  thumbCanvas.height = Math.max(2, Math.round(rawOut.height * thumbScale));
  const tCtx = thumbCanvas.getContext('2d');
  if (tCtx) {
    if (!identity) tCtx.filter = filterStr;
    tCtx.drawImage(rawCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  }
  const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);

  const remoteCanvas = document.createElement('canvas');
  const remoteScale = Math.min(1, 960 / Math.max(rawOut.width, rawOut.height));
  remoteCanvas.width = Math.max(2, Math.round(rawOut.width * remoteScale));
  remoteCanvas.height = Math.max(2, Math.round(rawOut.height * remoteScale));
  const rCtx = remoteCanvas.getContext('2d');
  if (rCtx) {
    if (!identity) rCtx.filter = filterStr;
    rCtx.drawImage(rawCanvas, 0, 0, remoteCanvas.width, remoteCanvas.height);
  }
  const remotePreviewDataUrl = remoteCanvas.toDataURL('image/jpeg', 0.78);

  return {
    rawDataUrl,
    processedDataUrl,
    thumbDataUrl,
    remotePreviewDataUrl,
    width: out.width,
    height: out.height,
    sizeBytes: estimateDataUrlBytes(processedDataUrl),
    sourceLabel:
      options.sourceKind === 'demo'
        ? 'Escena demo'
        : out.upscaled
          ? 'Cámara · Ultra HD 2×'
          : 'Cámara',
  };
}

/**
 * Fast GPU-filter export for the Darkroom editor.
 * Called ONLY when the user clicks "Guardar" or "Descargar", NEVER on every slider drag!
 */
export async function exportEditedDataUrl(
  rawDataUrl: string,
  adjustments: OpticalAdjustments,
  resolutionMode: ResolutionMode,
  qualityTier: QualityTier
): Promise<{
  processedDataUrl: string;
  thumbDataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}> {
  const img = await loadImage(rawDataUrl);
  const tier = getQualityTierConfig(qualityTier);
  const identity = isIdentityAdjustments(adjustments);
  const out = computeRealOutputSize(img.naturalWidth, img.naturalHeight, resolutionMode);

  const canvas = document.createElement('canvas');
  canvas.width = out.width;
  canvas.height = out.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto 2D no disponible.');

  if (!identity) {
    ctx.filter = buildCssFilterString(adjustments);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, out.width, out.height);
  ctx.filter = 'none';
  if (adjustments.vignette > 0) {
    drawVignette(ctx, out.width, out.height, adjustments.vignette);
  }

  const processedDataUrl =
    identity && out.width === img.naturalWidth && out.height === img.naturalHeight
      ? rawDataUrl
      : canvas.toDataURL('image/jpeg', tier.jpegQuality);

  const thumbCanvas = document.createElement('canvas');
  const tScale = Math.min(1, 420 / Math.max(out.width, out.height));
  thumbCanvas.width = Math.max(2, Math.round(out.width * tScale));
  thumbCanvas.height = Math.max(2, Math.round(out.height * tScale));
  const tCtx = thumbCanvas.getContext('2d');
  if (tCtx) tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);

  return {
    processedDataUrl,
    thumbDataUrl,
    width: out.width,
    height: out.height,
    sizeBytes: estimateDataUrlBytes(processedDataUrl),
  };
}

export interface EnhanceOutput {
  enhancedDataUrl: string;
  thumbDataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  recipe: EnhanceRecipe;
  summary: string;
  usedCloudAi: boolean;
}

/**
 * Real off-main-thread photo enhancement pipeline:
 * 1. If allowed, asks free-tier Gemini (`gemini-helium` via /api/ai/enhance) to inspect the
 *    actual thumbnail and return a custom per-photo HDR/WB/clarity/denoise recipe.
 * 2. Falls back cleanly to fast local pixel-stats analysis when offline or unavailable.
 * 3. Runs `applyComputationalEnhance` inside a Web Worker (zero UI freeze, zero fake upscaling).
 */
export async function runRealPhotoEnhancement(
  rawDataUrl: string,
  options: {
    thumbDataUrl?: string;
    styleId?: EnhanceStyleId;
    styleGoal?: string;
    useCloudRecipe?: boolean;
    qualityTier?: QualityTier;
    resolutionMode?: ResolutionMode;
    explicitRecipe?: Partial<EnhanceRecipe>;
  } = {}
): Promise<EnhanceOutput> {
  const img = await loadImage(rawDataUrl);
  const tier = getQualityTierConfig(options.qualityTier ?? 'max');
  const requested = computeTargetDimensions(
    img.naturalWidth,
    img.naturalHeight,
    options.resolutionMode ?? 'native'
  );
  // Enforce safe pixel ceiling (~20 MP / 5120 px) so mobile browsers never OOM during pixel ops
  let width = requested.width;
  let height = requested.height;
  const maxSide = Math.max(width, height);
  if (maxSide > MAX_SAFE_DIMENSION) {
    const s = MAX_SAFE_DIMENSION / maxSide;
    width = Math.max(2, Math.round(width * s));
    height = Math.max(2, Math.round(height * s));
  }
  const totalPixels = width * height;
  if (totalPixels > MAX_SAFE_PIXELS) {
    const s = Math.sqrt(MAX_SAFE_PIXELS / totalPixels);
    width = Math.max(2, Math.round(width * s));
    height = Math.max(2, Math.round(height * s));
  }
  const wasUpscaled = requested.upscaled && (width > img.naturalWidth || height > img.naturalHeight);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Contexto 2D no disponible.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  const imageData = ctx.getImageData(0, 0, width, height);

  let recipe: EnhanceRecipe;
  let summary = '';
  let usedCloudAi = false;

  if (options.explicitRecipe) {
    const localStats = computeAutoRecipeFromStats(imageData.data, options.styleId ?? 'pro_hdr');
    recipe = { ...localStats.recipe, ...options.explicitRecipe };
    summary = localStats.summary;
  } else {
    const localStats = computeAutoRecipeFromStats(imageData.data, options.styleId ?? 'pro_hdr');
    recipe = localStats.recipe;
    summary = localStats.summary;

    if (options.useCloudRecipe !== false) {
      const enhanceEndpoint = buildApiUrl('/api/ai/enhance');
      if (enhanceEndpoint) {
        try {
          const resp = await fetch(enhanceEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageDataUrl: options.thumbDataUrl || rawDataUrl,
              styleGoal: options.styleGoal || 'Smart HDR equilibrado y nítido',
            }),
          });
          if (resp.ok) {
            const payload = (await resp.json()) as {
              recipe?: Partial<EnhanceRecipe>;
              summary?: string;
            };
            if (payload.recipe) {
              recipe = { ...recipe, ...payload.recipe };
              usedCloudAi = true;
            }
            if (payload.summary) {
              summary = payload.summary;
            }
          }
        } catch {
          // Offline or server busy -> seamlessly use local computed recipe
        }
      }
    }
  }

  // Boost micro-clarity gently when 2x Ultra HD bicubic resampling is active
  if (wasUpscaled) {
    recipe = {
      ...recipe,
      clarity: clamp(recipe.clarity + 0.18, 0, 0.95),
    };
    const mp = ((width * height) / 1_000_000).toFixed(1);
    summary = summary
      ? `Ultra HD 2× (${width}×${height} · ${mp} MP): ${summary}`
      : `Ultra HD 2× (${width}×${height} · ${mp} MP) con micro-nitidez IA.`;
  }

  const enhancedPixels = await runEnhanceOffMainThread(imageData.data, width, height, recipe);
  const outImgData = new ImageData(new Uint8ClampedArray(enhancedPixels), width, height);
  ctx.putImageData(outImgData, 0, 0);

  const enhancedDataUrl = canvas.toDataURL('image/jpeg', tier.jpegQuality);

  const thumbCanvas = document.createElement('canvas');
  const tScale = Math.min(1, 420 / Math.max(width, height));
  thumbCanvas.width = Math.max(2, Math.round(width * tScale));
  thumbCanvas.height = Math.max(2, Math.round(height * tScale));
  const tCtx = thumbCanvas.getContext('2d');
  if (tCtx) tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.8);

  return {
    enhancedDataUrl,
    thumbDataUrl,
    width,
    height,
    sizeBytes: estimateDataUrlBytes(enhancedDataUrl),
    recipe,
    summary,
    usedCloudAi,
  };
}

/**
 * Real Multi-Frame Night Stacking pipeline (runs in Web Worker):
 * Averages rapid frames with ghost rejection to slash noise, then runs Smart HDR + denoise + clarity.
 */
export async function runNightStackAndEnhance(
  frameDataUrls: string[],
  qualityTier: QualityTier = 'max'
): Promise<EnhanceOutput> {
  if (frameDataUrls.length === 0) {
    throw new Error('No hay fotogramas para apilar en modo Nocturno.');
  }
  if (frameDataUrls.length === 1) {
    return runRealPhotoEnhancement(frameDataUrls[0], {
      styleId: 'night_clean',
      useCloudRecipe: false,
      qualityTier,
    });
  }

  const images = await Promise.all(frameDataUrls.map((url) => loadImage(url)));
  const tier = getQualityTierConfig(qualityTier);
  const maxNightDim = 2560; // Multi-frame buffers stay safe on mobile RAM while staying ultra sharp
  const scale = Math.min(1, maxNightDim / Math.max(images[0].naturalWidth, images[0].naturalHeight));
  const width = Math.max(2, Math.round(images[0].naturalWidth * scale));
  const height = Math.max(2, Math.round(images[0].naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Contexto 2D no disponible.');

  const buffers: Uint8ClampedArray[] = [];
  for (const img of images) {
    ctx.drawImage(img, 0, 0, width, height);
    buffers.push(new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data));
  }

  const localStats = computeAutoRecipeFromStats(buffers[0], 'night_clean');
  const enhancedPixels = await runStackAndEnhanceOffMainThread(
    buffers,
    width,
    height,
    localStats.recipe
  );
  const outImgData = new ImageData(new Uint8ClampedArray(enhancedPixels), width, height);
  ctx.putImageData(outImgData, 0, 0);

  const enhancedDataUrl = canvas.toDataURL('image/jpeg', tier.jpegQuality);

  const thumbCanvas = document.createElement('canvas');
  const tScale = Math.min(1, 420 / Math.max(width, height));
  thumbCanvas.width = Math.max(2, Math.round(width * tScale));
  thumbCanvas.height = Math.max(2, Math.round(height * tScale));
  const tCtx = thumbCanvas.getContext('2d');
  if (tCtx) tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.8);

  return {
    enhancedDataUrl,
    thumbDataUrl,
    width,
    height,
    sizeBytes: estimateDataUrlBytes(enhancedDataUrl),
    recipe: localStats.recipe,
    summary: `Nocturno multi-cuadro (${buffers.length} fotos apiladas): menos ruido, más luz y nitidez.`,
    usedCloudAi: false,
  };
}

