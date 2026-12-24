import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCssFilterString,
  clampAdjustments,
  computeClippedHighlightRatio,
  computeCropRect,
  computeLumaHistogram,
  computeTargetDimensions,
  DEFAULT_ADJUSTMENTS,
  formatBytes,
  formatEvLabel,
  formatMegapixels,
  formatZoomLabel,
  getPresetById,
  getQualityTierConfig,
  getResolutionOption,
  isIdentityAdjustments,
} from './cameraMath.ts';

test('clampAdjustments enforces clean, non-destructive bounds', () => {
  const clamped = clampAdjustments({
    exposure: 5,
    contrast: -99,
    saturation: 200,
    warmth: -80,
    highlights: 90,
    shadows: -90,
    vignette: 120,
  });

  assert.equal(clamped.exposure, 1.5);
  assert.equal(clamped.contrast, -30);
  assert.equal(clamped.saturation, 40);
  assert.equal(clamped.warmth, -30);
  assert.equal(clamped.highlights, 40);
  assert.equal(clamped.shadows, -40);
  assert.equal(clamped.vignette, 60);
});

test('isIdentityAdjustments detects untouched original image', () => {
  assert.equal(isIdentityAdjustments(DEFAULT_ADJUSTMENTS), true);
  assert.equal(buildCssFilterString(DEFAULT_ADJUSTMENTS), 'none');
  assert.equal(isIdentityAdjustments({ ...DEFAULT_ADJUSTMENTS, contrast: 8 }), false);
});

test('computeCropRect supports native sensor ratio and centered zoom/aspect crops', () => {
  const nativeCrop = computeCropRect(4032, 3024, 'native', 1);
  assert.equal(nativeCrop.sx, 0);
  assert.equal(nativeCrop.sy, 0);
  assert.equal(nativeCrop.sw, 4032);
  assert.equal(nativeCrop.sh, 3024);

  const squareCrop = computeCropRect(1920, 1080, '1:1', 1);
  assert.equal(squareCrop.sw, 1080);
  assert.equal(squareCrop.sh, 1080);
  assert.equal(squareCrop.sx, 420);

  const zoomCrop = computeCropRect(1920, 1080, 'native', 2);
  assert.equal(zoomCrop.sw, 960);
  assert.equal(zoomCrop.sh, 540);
  assert.equal(zoomCrop.sx, 480);
  assert.equal(zoomCrop.sy, 270);
});

test('resolution modes and quality tiers return honest settings', () => {
  assert.equal(getResolutionOption('native').maxDimension, 0);
  assert.equal(getResolutionOption('super_res').maxDimension, 5120);
  assert.equal(getResolutionOption('hd').maxDimension, 1920);
  assert.equal(getResolutionOption('fast').maxDimension, 1280);
  assert.equal(getQualityTierConfig('high').jpegQuality, 0.92);
  assert.equal(getQualityTierConfig('max').jpegQuality, 0.97);

  const nat = computeTargetDimensions(4032, 3024, 'native');
  assert.deepEqual(nat, { width: 4032, height: 3024, upscaled: false });

  const srDemo = computeTargetDimensions(1200, 896, 'super_res');
  assert.deepEqual(srDemo, { width: 2400, height: 1792, upscaled: true });

  const sr4k = computeTargetDimensions(1920, 1080, 'super_res');
  assert.deepEqual(sr4k, { width: 3840, height: 2160, upscaled: true });

  // Huge native sensor caps safely at 5120px / 20MP without crashing mobile browsers
  const srCap = computeTargetDimensions(4032, 3024, 'super_res');
  assert.ok(Math.max(srCap.width, srCap.height) <= 5120);
  assert.ok(srCap.width * srCap.height <= 20_000_000);
});

test('buildCssFilterString produces valid CSS filters when edited', () => {
  const filter = buildCssFilterString({ ...DEFAULT_ADJUSTMENTS, exposure: 0.4, saturation: -100 });
  assert.match(filter, /brightness\(/);
  assert.match(filter, /contrast\(/);
  assert.match(filter, /saturate\(0\.000\)/);
});

test('computeLumaHistogram and computeClippedHighlightRatio work cleanly', () => {
  const pixels = new Uint8ClampedArray([
    0, 0, 0, 255,
    0, 0, 0, 255,
    255, 255, 255, 255,
    255, 255, 255, 255,
  ]);
  const hist = computeLumaHistogram(pixels, 8);
  assert.equal(hist.length, 8);
  assert.equal(hist[0], 1);
  assert.equal(hist[7], 1);
  assert.equal(computeClippedHighlightRatio(pixels), 0.5);
});

test('presets and formatting helpers return expected labels', () => {
  assert.equal(getPresetById('original').id, 'original');
  assert.equal(getPresetById('mono_classic').id, 'mono_classic');
  assert.equal(getPresetById('does_not_exist').id, 'original');
  assert.equal(formatEvLabel(0), '0.0 EV');
  assert.equal(formatEvLabel(0.5), '+0.5 EV');
  assert.equal(formatZoomLabel(2), '2.0×');
  assert.equal(formatMegapixels(4032, 3024), '12.2 MP');
  assert.equal(formatBytes(2_500_000), '2.4 MB');
  assert.equal(formatBytes(48_000), '47 KB');
});
