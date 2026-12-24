export type EnhanceStyleId = 'pro_hdr' | 'portrait_glow' | 'night_clean' | 'vivid_crisp';

export interface EnhanceRecipe {
  shadowLift: number; // 0..1 (HDR recovery for dark areas)
  highlightRecover: number; // 0..1 (soft-knee rolloff for bright highlights)
  autoLevels: number; // 0..1 (black/white point stretch removing haze)
  contrast: number; // 0..1 (midtone S-curve contrast)
  localHdr: number; // 0..1 (broad-radius Smart HDR local tone mapping)
  autoWb: number; // 0..1 (luminance-preserving cast removal)
  warmth: number; // -30..30 (subtle Kelvin shift)
  vibrance: number; // 0..1 (smart saturation protecting skin/strong hues)
  clarity: number; // 0..1 (edge-preserving micro-sharpening with halo clamp)
  denoise: number; // 0..1 (shadow-only chroma noise reduction)
  vignette: number; // 0..0.4 (subtle optical falloff)
  portraitBokeh?: number; // 0..1 (real optical-style background blur)
  focusX?: number; // 0..1 normalized portrait focus center X
  focusY?: number; // 0..1 normalized portrait focus center Y
}

export interface EnhanceStylePreset {
  id: EnhanceStyleId;
  label: string;
  subtitle: string;
  recipe: EnhanceRecipe;
}

export const ENHANCE_STYLE_PRESETS: EnhanceStylePreset[] = [
  {
    id: 'pro_hdr',
    label: 'HDR Pro',
    subtitle: 'Rango dinámico y detalle',
    recipe: {
      shadowLift: 0.64,
      highlightRecover: 0.62,
      autoLevels: 0.62,
      contrast: 0.44,
      localHdr: 0.65,
      autoWb: 0.52,
      warmth: 2,
      vibrance: 0.46,
      clarity: 0.62,
      denoise: 0.32,
      vignette: 0.08,
      portraitBokeh: 0,
    },
  },
  {
    id: 'portrait_glow',
    label: 'Retrato limpio',
    subtitle: 'Bokeh suave y piel natural',
    recipe: {
      shadowLift: 0.56,
      highlightRecover: 0.48,
      autoLevels: 0.48,
      contrast: 0.34,
      localHdr: 0.5,
      autoWb: 0.46,
      warmth: 6,
      vibrance: 0.36,
      clarity: 0.4,
      denoise: 0.45,
      vignette: 0.12,
      portraitBokeh: 0.65,
      focusX: 0.5,
      focusY: 0.4,
    },
  },
  {
    id: 'night_clean',
    label: 'Nocturno',
    subtitle: 'Menos ruido y más luz',
    recipe: {
      shadowLift: 0.85,
      highlightRecover: 0.72,
      autoLevels: 0.58,
      contrast: 0.46,
      localHdr: 0.78,
      autoWb: 0.42,
      warmth: -2,
      vibrance: 0.5,
      clarity: 0.48,
      denoise: 0.85,
      vignette: 0.1,
      portraitBokeh: 0,
    },
  },
  {
    id: 'vivid_crisp',
    label: 'Vívido nítido',
    subtitle: 'Color vivo y micro-contraste',
    recipe: {
      shadowLift: 0.5,
      highlightRecover: 0.45,
      autoLevels: 0.72,
      contrast: 0.58,
      localHdr: 0.58,
      autoWb: 0.52,
      warmth: 3,
      vibrance: 0.74,
      clarity: 0.74,
      denoise: 0.25,
      vignette: 0.06,
      portraitBokeh: 0,
    },
  },
];

export const DEFAULT_ENHANCE_RECIPE: EnhanceRecipe = { ...ENHANCE_STYLE_PRESETS[0].recipe };

function clampVal(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

export function clampEnhanceRecipe(partial: Partial<EnhanceRecipe>): EnhanceRecipe {
  return {
    shadowLift: clampVal(partial.shadowLift ?? 0.55, 0, 1),
    highlightRecover: clampVal(partial.highlightRecover ?? 0.5, 0, 1),
    autoLevels: clampVal(partial.autoLevels ?? 0.55, 0, 1),
    contrast: clampVal(partial.contrast ?? 0.38, 0, 1),
    localHdr: clampVal(partial.localHdr ?? 0.55, 0, 1),
    autoWb: clampVal(partial.autoWb ?? 0.45, 0, 1),
    warmth: clampVal(partial.warmth ?? 0, -30, 30),
    vibrance: clampVal(partial.vibrance ?? 0.4, 0, 1),
    clarity: clampVal(partial.clarity ?? 0.5, 0, 1),
    denoise: clampVal(partial.denoise ?? 0.35, 0, 1),
    vignette: clampVal(partial.vignette ?? 0.08, 0, 0.4),
    portraitBokeh: clampVal(partial.portraitBokeh ?? 0, 0, 1),
    focusX: clampVal(partial.focusX ?? 0.5, 0.1, 0.9),
    focusY: clampVal(partial.focusY ?? 0.4, 0.1, 0.9),
  };
}

export function getEnhancePresetById(id: EnhanceStyleId): EnhanceStylePreset {
  return ENHANCE_STYLE_PRESETS.find((p) => p.id === id) ?? ENHANCE_STYLE_PRESETS[0];
}

export function recipeForStyleGoal(styleGoal: string): EnhanceRecipe {
  const lower = styleGoal.toLowerCase();
  if (lower.includes('retrato')) return { ...getEnhancePresetById('portrait_glow').recipe };
  if (lower.includes('nocturno') || lower.includes('noche')) {
    return { ...getEnhancePresetById('night_clean').recipe };
  }
  if (lower.includes('vívido') || lower.includes('vivido') || lower.includes('color')) {
    return { ...getEnhancePresetById('vivid_crisp').recipe };
  }
  return { ...getEnhancePresetById('pro_hdr').recipe };
}

/**
 * Multi-frame Night Stacking with per-pixel motion/ghost rejection.
 * Averages rapid frames from the same camera sensor position to cut real noise
 * dramatically (by ~sqrt(N)) while keeping moving subjects from turning into ghosts.
 */
export function stackNightFrames(
  frames: Uint8ClampedArray[],
  width: number,
  height: number
): Uint8ClampedArray {
  if (frames.length === 0) return new Uint8ClampedArray(width * height * 4);
  if (frames.length === 1) return new Uint8ClampedArray(frames[0]);

  const ref = frames[0];
  const out = new Uint8ClampedArray(ref.length);
  const pixelCount = width * height;
  const maxDiffThreshold = 34; // Ghost rejection cutoff per channel sum

  for (let p = 0; p < pixelCount; p += 1) {
    const i = p * 4;
    const r0 = ref[i];
    const g0 = ref[i + 1];
    const b0 = ref[i + 2];

    let sumR = r0;
    let sumG = g0;
    let sumB = b0;
    let weightSum = 1;

    for (let f = 1; f < frames.length; f += 1) {
      const fr = frames[f];
      if (!fr || fr.length <= i + 2) continue;
      const rf = fr[i];
      const gf = fr[i + 1];
      const bf = fr[i + 2];
      const diff = (Math.abs(rf - r0) + Math.abs(gf - g0) + Math.abs(bf - b0)) / 3;
      if (diff < maxDiffThreshold) {
        const w = 1 - diff / maxDiffThreshold;
        sumR += rf * w;
        sumG += gf * w;
        sumB += bf * w;
        weightSum += w;
      }
    }

    out[i] = clampVal(Math.round(sumR / weightSum), 0, 255);
    out[i + 1] = clampVal(Math.round(sumG / weightSum), 0, 255);
    out[i + 2] = clampVal(Math.round(sumB / weightSum), 0, 255);
    out[i + 3] = ref[i + 3];
  }

  return out;
}

/**
 * Inspects image pixels quickly to compute a tailored enhancement recipe locally
 * (used when offline or immediately if cloud analysis isn't reachable).
 */
export function computeAutoRecipeFromStats(
  rgba: Uint8ClampedArray,
  preferredStyleId: EnhanceStyleId = 'pro_hdr'
): { recipe: EnhanceRecipe; summary: string } {
  const base = { ...getEnhancePresetById(preferredStyleId).recipe };
  const totalPixels = Math.floor(rgba.length / 4);
  if (totalPixels < 4) {
    return { recipe: base, summary: 'Smart HDR aplicado con balance natural y nitidez.' };
  }

  const stride = Math.max(1, Math.floor(totalPixels / 3200));
  let sumLuma = 0;
  let darkCount = 0;
  let brightCount = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sampled = 0;

  for (let p = 0; p < totalPixels; p += stride) {
    const i = p * 4;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sumLuma += lum;
    sumR += r;
    sumG += g;
    sumB += b;
    if (lum < 58) darkCount += 1;
    if (lum > 220) brightCount += 1;
    sampled += 1;
  }

  const meanLuma = sumLuma / sampled;
  const darkRatio = darkCount / sampled;
  const brightRatio = brightCount / sampled;
  const avgR = sumR / sampled;
  const avgB = sumB / sampled;

  const notes: string[] = [];

  if (darkRatio > 0.34 || meanLuma < 92) {
    base.shadowLift = clampVal(Math.max(base.shadowLift, 0.76), 0, 1);
    base.localHdr = clampVal(Math.max(base.localHdr, 0.74), 0, 1);
    base.denoise = clampVal(Math.max(base.denoise, 0.65), 0, 1);
    notes.push('sombras recuperadas');
  }
  if (brightRatio > 0.14) {
    base.highlightRecover = clampVal(Math.max(base.highlightRecover, 0.78), 0, 1);
    base.localHdr = clampVal(Math.max(base.localHdr, 0.72), 0, 1);
    notes.push('altas luces protegidas');
  }
  if (avgR - avgB > 22) {
    base.autoWb = clampVal(Math.max(base.autoWb, 0.65), 0, 1);
    base.warmth = clampVal(base.warmth - 4, -30, 30);
    notes.push('tono cálido equilibrado');
  } else if (avgB - avgR > 22) {
    base.autoWb = clampVal(Math.max(base.autoWb, 0.6), 0, 1);
    base.warmth = clampVal(base.warmth + 4, -30, 30);
    notes.push('balance corregido');
  }

  if (preferredStyleId === 'portrait_glow') {
    notes.push('fondo con desenfoque óptico');
  }

  const summary =
    notes.length > 0
      ? `Mejora aplicada: ${notes.join(', ')} y micro-nitidez.`
      : 'Smart HDR, contraste local y nitidez aplicados.';

  return { recipe: clampEnhanceRecipe(base), summary };
}

/**
 * Separable box blur on a Float32Array buffer (O(W*H) regardless of radius).
 */
function boxBlurFloat(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const tmp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);
  const r = Math.max(1, Math.min(18, Math.round(radius)));

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(width - 1, r); x += 1) {
      sum += src[row + x];
      count += 1;
    }
    for (let x = 0; x < width; x += 1) {
      tmp[row + x] = sum / count;
      const removeX = x - r;
      const addX = x + r + 1;
      if (removeX >= 0) {
        sum -= src[row + removeX];
        count -= 1;
      }
      if (addX < width) {
        sum += src[row + addX];
        count += 1;
      }
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(height - 1, r); y += 1) {
      sum += tmp[y * width + x];
      count += 1;
    }
    for (let y = 0; y < height; y += 1) {
      dst[y * width + x] = sum / count;
      const removeY = y - r;
      const addY = y + r + 1;
      if (removeY >= 0) {
        sum -= tmp[removeY * width + x];
        count -= 1;
      }
      if (addY < height) {
        sum += tmp[addY * width + x];
        count += 1;
      }
    }
  }

  return dst;
}

/**
 * Downsamples a full-res luminance buffer by factor `step`, runs a broad separable blur
 * (2 passes ≈ Gaussian), and returns the low-res local illumination map for Smart HDR.
 */
function buildLocalIlluminationMap(
  luma: Float32Array,
  width: number,
  height: number,
  step = 4
): { map: Float32Array; mw: number; mh: number } {
  const mw = Math.max(4, Math.ceil(width / step));
  const mh = Math.max(4, Math.ceil(height / step));
  const small = new Float32Array(mw * mh);

  for (let my = 0; my < mh; my += 1) {
    const sy = Math.min(height - 1, my * step);
    const sRow = sy * width;
    for (let mx = 0; mx < mw; mx += 1) {
      const sx = Math.min(width - 1, mx * step);
      small[my * mw + mx] = luma[sRow + sx];
    }
  }

  const radius = Math.max(4, Math.min(14, Math.round(Math.max(mw, mh) / 28)));
  const pass1 = boxBlurFloat(small, mw, mh, radius);
  const pass2 = boxBlurFloat(pass1, mw, mh, radius);
  return { map: pass2, mw, mh };
}

function sampleBilinear(
  map: Float32Array,
  mw: number,
  mh: number,
  fx: number,
  fy: number
): number {
  const x = clampVal(fx, 0, mw - 1.001);
  const y = clampVal(fy, 0, mh - 1.001);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const idx00 = y0 * mw + x0;
  const v00 = map[idx00];
  const v10 = map[idx00 + 1];
  const v01 = map[idx00 + mw];
  const v11 = map[idx00 + mw + 1];
  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * ty;
}

/**
 * Builds a silky optical bokeh copy at half resolution (fast O(W*H) 2-pass blur).
 */
function buildPortraitBlurLayer(
  workR: Float32Array,
  workG: Float32Array,
  workB: Float32Array,
  width: number,
  height: number,
  strength: number
): { br: Float32Array; bg: Float32Array; bb: Float32Array; bw: number; bh: number } {
  const step = 2;
  const bw = Math.max(4, Math.ceil(width / step));
  const bh = Math.max(4, Math.ceil(height / step));
  const sr = new Float32Array(bw * bh);
  const sg = new Float32Array(bw * bh);
  const sb = new Float32Array(bw * bh);

  for (let by = 0; by < bh; by += 1) {
    const sy = Math.min(height - 1, by * step);
    const sRow = sy * width;
    for (let bx = 0; bx < bw; bx += 1) {
      const sx = Math.min(width - 1, bx * step);
      const si = sRow + sx;
      const bi = by * bw + bx;
      sr[bi] = workR[si];
      sg[bi] = workG[si];
      sb[bi] = workB[si];
    }
  }

  const baseRadius = Math.max(2, Math.round((Math.max(bw, bh) / 115) * (0.6 + strength * 0.9)));
  const r1 = boxBlurFloat(boxBlurFloat(sr, bw, bh, baseRadius), bw, bh, baseRadius);
  const g1 = boxBlurFloat(boxBlurFloat(sg, bw, bh, baseRadius), bw, bh, baseRadius);
  const b1 = boxBlurFloat(boxBlurFloat(sb, bw, bh, baseRadius), bw, bh, baseRadius);
  return { br: r1, bg: g1, bb: b1, bw, bh };
}

/**
 * Builds a smooth 256-entry HDR tone LUT combining auto-levels, shadow lift,
 * highlight recovery, and midtone S-curve contrast.
 */
function buildToneLut(
  blackPoint: number,
  whitePoint: number,
  recipe: EnhanceRecipe
): Float32Array {
  const lut = new Float32Array(256);
  const lo = blackPoint * recipe.autoLevels;
  const hi = 255 - (255 - whitePoint) * recipe.autoLevels;
  const span = Math.max(40, hi - lo);

  for (let i = 0; i < 256; i += 1) {
    let x = clampVal((i - lo) / span, 0, 1);

    if (recipe.shadowLift > 0.01) {
      const shadowMask = Math.pow(1 - x, 1.65);
      x += shadowMask * recipe.shadowLift * 0.44 * Math.pow(Math.max(0.005, x), 0.5);
    }

    if (recipe.highlightRecover > 0.01) {
      const hiMask = Math.pow(x, 2.1);
      x -= hiMask * recipe.highlightRecover * 0.16 * (1 - (1 - x) * 0.6);
    }

    if (recipe.contrast > 0.01) {
      const sCurve = x * x * (3 - 2 * x);
      const midtoneMask = clampVal(x * 1.4, 0, 1);
      const blend = recipe.contrast * 0.36 * midtoneMask;
      x = x * (1 - blend) + sCurve * blend;
    }

    lut[i] = clampVal(x * 255, 0, 255);
  }
  return lut;
}

/**
 * Real computational photography enhancement engine (designed to run inside a Web Worker).
 * - Preserves full native sensor resolution (never upscales or fakes megapixels).
 * - Broad-radius Smart HDR local tone mapping balances faces next to bright windows/skies.
 * - Optional optical-style Portrait bokeh keeps subject sharp around (focusX, focusY).
 * - Shadow chroma denoise, skin-aware vibrance, and halo-clamped micro-clarity.
 */
export function applyComputationalEnhance(
  input: Uint8ClampedArray,
  width: number,
  height: number,
  recipeInput: Partial<EnhanceRecipe>
): Uint8ClampedArray {
  const recipe = clampEnhanceRecipe(recipeInput);
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(input.length);
  if (pixelCount === 0 || input.length < pixelCount * 4) return input;

  // 1. Percentile histogram & neutral white balance estimation
  const hist = new Uint32Array(256);
  const sampleStep = Math.max(1, Math.floor(pixelCount / 8000));
  let sampled = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let neutralSamples = 0;

  for (let p = 0; p < pixelCount; p += sampleStep) {
    const i = p * 4;
    const r = input[i];
    const g = input[i + 1];
    const b = input[i + 2];
    const luma = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
    hist[luma] += 1;
    sampled += 1;

    if (luma > 28 && luma < 232) {
      sumR += r;
      sumG += g;
      sumB += b;
      neutralSamples += 1;
    }
  }

  let sumAllLuma = 0;
  for (let v = 0; v < 256; v += 1) sumAllLuma += hist[v] * v;
  const meanAllLuma = sampled > 0 ? sumAllLuma / sampled : 128;

  let blackPoint = 0;
  let whitePoint = 255;
  const loTarget = Math.floor(sampled * 0.012);
  const hiTarget = Math.floor(sampled * 0.988);
  let acc = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= loTarget) {
      blackPoint = meanAllLuma < 85 ? 0 : Math.min(20, v);
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= hiTarget) {
      whitePoint = meanAllLuma < 65 ? 255 : Math.max(205, v);
      break;
    }
  }

  // Gentle luminance-preserving white balance gains
  let gainR = 1;
  let gainG = 1;
  let gainB = 1;
  if (recipe.autoWb > 0.01 && neutralSamples > 20) {
    const avgR = sumR / neutralSamples;
    const avgG = sumG / neutralSamples;
    const avgB = sumB / neutralSamples;
    const avgGray = (avgR + avgG + avgB) / 3;
    const str = recipe.autoWb * 0.45;
    gainR = clampVal(1 + (avgGray / Math.max(10, avgR) - 1) * str, 0.88, 1.14);
    gainG = clampVal(1 + (avgGray / Math.max(10, avgG) - 1) * str, 0.92, 1.08);
    gainB = clampVal(1 + (avgGray / Math.max(10, avgB) - 1) * str, 0.88, 1.14);
  }

  const warmthShift = recipe.warmth / 30;
  gainR = clampVal(gainR * (1 + warmthShift * 0.09), 0.84, 1.2);
  gainB = clampVal(gainB * (1 - warmthShift * 0.09), 0.84, 1.2);

  // 2. Tone LUT pass
  const toneLut = buildToneLut(blackPoint, whitePoint, recipe);
  const workR = new Float32Array(pixelCount);
  const workG = new Float32Array(pixelCount);
  const workB = new Float32Array(pixelCount);
  const lumaBuf = new Float32Array(pixelCount);

  for (let p = 0; p < pixelCount; p += 1) {
    const i = p * 4;
    const r0 = clampVal(input[i] * gainR, 0, 255);
    const g0 = clampVal(input[i + 1] * gainG, 0, 255);
    const b0 = clampVal(input[i + 2] * gainB, 0, 255);

    const oldLum = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
    const idx = Math.min(255, Math.max(0, Math.round(oldLum)));
    const newLum = toneLut[idx];
    const ratio = oldLum > 1 ? newLum / oldLum : 1;
    const safeRatio = ratio > 1 ? 1 + (ratio - 1) * 0.9 : ratio;

    const r = clampVal(r0 * safeRatio + (oldLum <= 1 ? newLum : 0), 0, 255);
    const g = clampVal(g0 * safeRatio + (oldLum <= 1 ? newLum : 0), 0, 255);
    const b = clampVal(b0 * safeRatio + (oldLum <= 1 ? newLum : 0), 0, 255);

    workR[p] = r;
    workG[p] = g;
    workB[p] = b;
    lumaBuf[p] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  // 3. Broad-radius Smart HDR local illumination map (Retinex-style shadow/highlight balancing!)
  const localHdrAmt = recipe.localHdr;
  const hdrStep = 4;
  const hdrMap =
    localHdrAmt > 0.03 ? buildLocalIlluminationMap(lumaBuf, width, height, hdrStep) : null;

  // 4. Fine micro-clarity blur (radius scales cleanly with image resolution)
  const radius = Math.max(1, Math.min(5, Math.round(Math.max(width, height) / 680)));
  const blurLuma = recipe.clarity > 0.02 ? boxBlurFloat(lumaBuf, width, height, radius) : null;

  // 5. Optional real optical-style Portrait bokeh layer
  const bokehAmt = recipe.portraitBokeh ?? 0;
  const bokeh =
    bokehAmt > 0.04 ? buildPortraitBlurLayer(workR, workG, workB, width, height, bokehAmt) : null;
  const focusX = (recipe.focusX ?? 0.5) * width;
  const focusY = (recipe.focusY ?? 0.4) * height;
  const sharpRx = width * 0.27;
  const sharpRy = height * 0.36;

  // 6. Final fusion pass
  const cx = width * 0.5;
  const cy = height * 0.5;
  const invMaxR = 1 / Math.max(1, Math.hypot(cx, cy));
  const clarityAmt = recipe.clarity * 1.18;
  const vibranceAmt = recipe.vibrance * 0.58;
  const denoiseAmt = recipe.denoise;
  const vigAmt = recipe.vignette;

  for (let y = 0; y < height; y += 1) {
    const dy = (y - cy) * invMaxR;
    const dy2 = dy * dy;
    const row = y * width;
    const fdy = (y - focusY) / Math.max(1, sharpRy);
    const fdy2 = fdy * fdy;

    for (let x = 0; x < width; x += 1) {
      const p = row + x;
      const i = p * 4;
      let r = workR[p];
      let g = workG[p];
      let b = workB[p];
      const lum = lumaBuf[p];

      // Smart HDR local adaptation (lifts shadowed regions relative to broad neighborhood)
      if (hdrMap) {
        const localMean = sampleBilinear(hdrMap.map, hdrMap.mw, hdrMap.mh, x / hdrStep, y / hdrStep);
        // Gentle local boost for dark areas (<128) and slight pull-down on very bright regions (>185)
        const targetLift =
          localMean < 130
            ? ((130 - localMean) / 130) * localHdrAmt * 0.24
            : localMean > 185
              ? -((localMean - 185) / 70) * localHdrAmt * 0.14
              : 0;
        if (Math.abs(targetLift) > 0.002) {
          const factor = 1 + targetLift;
          r *= factor;
          g *= factor;
          b *= factor;
        }
      }

      // Shadow-only chroma noise smoothing (keeps edges sharp)
      if (denoiseAmt > 0.05 && lum < 96 && x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        const edgeDiff = Math.max(
          Math.abs(lumaBuf[p - 1] - lum),
          Math.abs(lumaBuf[p + 1] - lum),
          Math.abs(lumaBuf[p - width] - lum),
          Math.abs(lumaBuf[p + width] - lum)
        );
        if (edgeDiff < 22) {
          const avgR = (r + workR[p - 1] + workR[p + 1] + workR[p - width] + workR[p + width]) * 0.2;
          const avgG = (g + workG[p - 1] + workG[p + 1] + workG[p - width] + workG[p + width]) * 0.2;
          const avgB = (b + workB[p - 1] + workB[p + 1] + workB[p - width] + workB[p + width]) * 0.2;
          const avgLum = 0.2126 * avgR + 0.7152 * avgG + 0.0722 * avgB;
          const w = denoiseAmt * 0.65 * (1 - lum / 96);
          r = r * (1 - w) + (avgR + (lum - avgLum)) * w;
          g = g * (1 - w) + (avgG + (lum - avgLum)) * w;
          b = b * (1 - w) + (avgB + (lum - avgLum)) * w;
        }
      }

      // Halo-clamped micro-clarity sharpening
      if (blurLuma) {
        const diff = lum - blurLuma[p];
        const absDiff = Math.abs(diff);
        if (absDiff > 2.2) {
          const softMask = clampVal((absDiff - 2.2) / 10, 0, 1);
          const delta = clampVal(diff * clarityAmt * softMask, -24, 24);
          r += delta;
          g += delta;
          b += delta;
        }
      }

      // Skin-aware vibrance
      if (vibranceAmt > 0.01) {
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC > 1 ? (maxC - minC) / maxC : 0;
        const isWarmSkin = r > g && g > b && r - b > 18 && r - g < 75;
        const boost = vibranceAmt * (1 - sat * 0.85) * (isWarmSkin ? 0.35 : 1);
        const curLum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = curLum + (r - curLum) * (1 + boost);
        g = curLum + (g - curLum) * (1 + boost);
        b = curLum + (b - curLum) * (1 + boost);
      }

      // Optical-style Portrait Bokeh blending outside elliptical focus area
      if (bokeh) {
        const fdx = (x - focusX) / Math.max(1, sharpRx);
        const eDist = Math.sqrt(fdx * fdx + fdy2);
        if (eDist > 0.72) {
          const t = clampVal((eDist - 0.72) / 0.85, 0, 1);
          const mask = t * t * (3 - 2 * t) * Math.min(0.94, 0.35 + bokehAmt * 0.65);
          const br = sampleBilinear(bokeh.br, bokeh.bw, bokeh.bh, x / 2, y / 2);
          const bg = sampleBilinear(bokeh.bg, bokeh.bw, bokeh.bh, x / 2, y / 2);
          const bb = sampleBilinear(bokeh.bb, bokeh.bw, bokeh.bh, x / 2, y / 2);
          r = r * (1 - mask) + br * mask;
          g = g * (1 - mask) + bg * mask;
          b = b * (1 - mask) + bb * mask;
        }
      }

      // Subtle optical corner vignette
      if (vigAmt > 0.005) {
        const dx = (x - cx) * invMaxR;
        const dist2 = dx * dx + dy2;
        if (dist2 > 0.28) {
          const factor = 1 - Math.min(0.45, (dist2 - 0.28) * vigAmt * 0.65);
          r *= factor;
          g *= factor;
          b *= factor;
        }
      }

      out[i] = clampVal(Math.round(r), 0, 255);
      out[i + 1] = clampVal(Math.round(g), 0, 255);
      out[i + 2] = clampVal(Math.round(b), 0, 255);
      out[i + 3] = input[i + 3];
    }
  }

  return out;
}
