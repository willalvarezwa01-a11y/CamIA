import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyComputationalEnhance,
  clampEnhanceRecipe,
  computeAutoRecipeFromStats,
  ENHANCE_STYLE_PRESETS,
  recipeForStyleGoal,
  stackNightFrames,
} from './computationalPhoto.ts';

function makeSyntheticImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number]
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

test('clampEnhanceRecipe bounds all parameters including localHdr and portraitBokeh', () => {
  const clamped = clampEnhanceRecipe({
    shadowLift: 5,
    highlightRecover: -2,
    localHdr: 3,
    portraitBokeh: 1.5,
    focusX: 2,
    warmth: 99,
    clarity: 2.5,
    vignette: 0.9,
  });
  assert.equal(clamped.shadowLift, 1);
  assert.equal(clamped.highlightRecover, 0);
  assert.equal(clamped.localHdr, 1);
  assert.equal(clamped.portraitBokeh, 1);
  assert.equal(clamped.focusX, 0.9);
  assert.equal(clamped.warmth, 30);
  assert.equal(clamped.clarity, 1);
  assert.equal(clamped.vignette, 0.4);
});

test('applyComputationalEnhance visibly lifts underexposed shadows', () => {
  const dark = makeSyntheticImage(32, 32, () => [36, 36, 40]);
  const out = applyComputationalEnhance(dark, 32, 32, ENHANCE_STYLE_PRESETS[0].recipe);
  const centerIdx = (16 * 32 + 16) * 4;
  assert.ok(out[centerIdx] > dark[centerIdx] + 10, `expected shadow lift: ${dark[centerIdx]} -> ${out[centerIdx]}`);
  assert.equal(out[centerIdx + 3], 255);
});

test('applyComputationalEnhance increases edge contrast with clarity sharpening', () => {
  const edge = makeSyntheticImage(48, 32, (x) => (x < 24 ? [90, 90, 90] : [135, 135, 135]));
  const out = applyComputationalEnhance(edge, 48, 32, {
    shadowLift: 0,
    highlightRecover: 0,
    autoLevels: 0,
    contrast: 0,
    localHdr: 0,
    autoWb: 0,
    warmth: 0,
    vibrance: 0,
    clarity: 0.9,
    denoise: 0,
    vignette: 0,
    portraitBokeh: 0,
  });
  const leftEdge = (16 * 48 + 23) * 4;
  const rightEdge = (16 * 48 + 24) * 4;
  const beforeJump = edge[rightEdge] - edge[leftEdge];
  const afterJump = out[rightEdge] - out[leftEdge];
  assert.ok(afterJump > beforeJump, `expected sharper edge jump: ${beforeJump} -> ${afterJump}`);
});

test('stackNightFrames reduces random noise while rejecting large moving ghosts', () => {
  const w = 16;
  const h = 16;
  const f1 = makeSyntheticImage(w, h, () => [50, 50, 50]);
  const f2 = makeSyntheticImage(w, h, () => [62, 62, 62]);
  const f3 = makeSyntheticImage(w, h, () => [38, 38, 38]);
  // Put a bright moving ghost in frame 2 at (0,0)
  f2[0] = 240;
  f2[1] = 240;
  f2[2] = 240;

  const stacked = stackNightFrames([f1, f2, f3], w, h);
  // Corner ghost rejected -> stays near reference/f3 average (not pulled to 100+)
  assert.ok(stacked[0] < 65, `expected ghost rejection near 45, got ${stacked[0]}`);
  // Center steady pixel averages cleanly near ~50
  const centerIdx = (8 * w + 8) * 4;
  assert.ok(stacked[centerIdx] >= 46 && stacked[centerIdx] <= 54);
});

test('portrait bokeh keeps focus center crisp while blurring background corners', () => {
  const w = 64;
  const h = 64;
  const checker = makeSyntheticImage(w, h, (x, y) => ((x + y) % 2 === 0 ? [40, 40, 40] : [200, 200, 200]));
  const out = applyComputationalEnhance(checker, w, h, {
    shadowLift: 0,
    highlightRecover: 0,
    autoLevels: 0,
    contrast: 0,
    localHdr: 0,
    autoWb: 0,
    warmth: 0,
    vibrance: 0,
    clarity: 0,
    denoise: 0,
    vignette: 0,
    portraitBokeh: 0.9,
    focusX: 0.5,
    focusY: 0.5,
  });

  const centerDiff = Math.abs(out[(32 * w + 32) * 4] - out[(32 * w + 33) * 4]);
  const cornerDiff = Math.abs(out[0] - out[4]);
  assert.ok(cornerDiff < centerDiff * 0.5, `expected corner softer than center: corner=${cornerDiff}, center=${centerDiff}`);
});

test('computeAutoRecipeFromStats adapts to dark scenes and warm casts', () => {
  const darkWarm = makeSyntheticImage(24, 24, () => [75, 48, 30]);
  const { recipe, summary } = computeAutoRecipeFromStats(darkWarm, 'pro_hdr');
  assert.ok(recipe.shadowLift >= 0.7);
  assert.ok(recipe.denoise >= 0.6);
  assert.ok(summary.length > 10);
});

test('recipeForStyleGoal maps Spanish goals cleanly', () => {
  assert.equal(recipeForStyleGoal('Nocturno equilibrado').denoise, 0.85);
  assert.equal(recipeForStyleGoal('Retrato suave').clarity, 0.4);
  assert.equal(recipeForStyleGoal('Color vívido').vibrance, 0.74);
});
