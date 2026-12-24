import {
  applyComputationalEnhance,
  stackNightFrames,
  type EnhanceRecipe,
} from './computationalPhoto.ts';

interface EnhanceRequest {
  id: number;
  kind?: 'enhance' | 'stack_and_enhance';
  pixels?: ArrayBuffer;
  frames?: ArrayBuffer[];
  width: number;
  height: number;
  recipe: Partial<EnhanceRecipe>;
}

self.onmessage = (event: MessageEvent<EnhanceRequest>) => {
  const { id, kind = 'enhance', pixels, frames, width, height, recipe } = event.data;
  try {
    let base: Uint8ClampedArray;
    if (kind === 'stack_and_enhance' && Array.isArray(frames) && frames.length > 0) {
      const arrays = frames.map((buf) => new Uint8ClampedArray(buf));
      base = stackNightFrames(arrays, width, height);
    } else if (pixels) {
      base = new Uint8ClampedArray(pixels);
    } else {
      throw new Error('Faltan datos de imagen.');
    }

    const enhanced = applyComputationalEnhance(base, width, height, recipe);
    const copy = enhanced.buffer.slice(
      enhanced.byteOffset,
      enhanced.byteOffset + enhanced.byteLength
    ) as ArrayBuffer;
    (self as unknown as Worker).postMessage({ id, ok: true, pixels: copy }, [copy]);
  } catch (err) {
    (self as unknown as Worker).postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Error al mejorar la imagen.',
    });
  }
};
