import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, Download, Image as ImageIcon, Sparkles } from 'lucide-react';
import type { CapturedPhoto } from '../utils/galleryStore.ts';
import { formatBytes, formatMegapixels, getPresetById } from '../utils/cameraMath.ts';
import { getEnhancePresetById } from '../utils/computationalPhoto.ts';
import { downloadPhotoBlob } from '../utils/imageProcessor.ts';

interface GalleryViewProps {
  photos: CapturedPhoto[];
  onSelectPhoto: (photo: CapturedPhoto) => void;
  onGoToCamera: () => void;
}

export const GalleryView: React.FC<GalleryViewProps> = ({
  photos,
  onSelectPhoto,
  onGoToCamera,
}) => {
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleQuickDownload = async (e: React.MouseEvent, photo: CapturedPhoto) => {
    e.stopPropagation();
    const res = await downloadPhotoBlob(
      photo.processedDataUrl,
      `optica-dual-${photo.width}x${photo.height}-${photo.id.slice(0, 6)}.jpg`
    );
    setToast({ ok: res.ok, text: res.message });
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setToast(null), 3000);
  };

  if (photos.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-6 text-center safe-pb">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-[#141418] text-zinc-400">
          <ImageIcon className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="font-display mt-4 text-xl font-semibold text-white">Tu galería está vacía</h1>
        <p className="mt-1.5 max-w-sm text-sm text-zinc-400">
          Toma una foto con la cámara o desde el control remoto para verla aquí en su resolución real.
        </p>
        <button
          type="button"
          onClick={onGoToCamera}
          className="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
        >
          <Camera className="h-4 w-4" aria-hidden="true" />
          <span>Abrir Cámara</span>
        </button>
      </div>
    );
  }

  return (
    <div className="relative min-h-0 flex-1 overflow-y-auto px-3 py-4 safe-pb sm:px-6 sm:py-6">
      {toast && (
        <div
          role="status"
          className={`fixed bottom-16 left-1/2 z-40 flex max-w-[90vw] -translate-x-1/2 items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium shadow-xl md:bottom-5 ${
            toast.ok
              ? 'border-emerald-400/45 bg-[#111312]/95 text-emerald-300'
              : 'border-rose-400/45 bg-[#171112]/95 text-rose-300'
          }`}
        >
          {toast.ok && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span className="truncate">{toast.text}</span>
        </div>
      )}

      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/10 pb-3 sm:pb-4">
          <div>
            <h1 className="font-display text-xl font-semibold text-white sm:text-2xl">Galería</h1>
            <p className="mt-0.5 text-xs text-zinc-400">
              {photos.length} {photos.length === 1 ? 'foto guardada' : 'fotos guardadas'} · Toca para editar o guardar en el teléfono
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:mt-6 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
          {photos.map((photo) => {
            const preset = getPresetById(photo.presetId);
            const dateLabel = new Date(photo.createdAt).toLocaleTimeString('es-ES', {
              hour: '2-digit',
              minute: '2-digit',
            });
            const mpLabel = formatMegapixels(photo.width, photo.height);
            const sizeLabel = formatBytes(photo.sizeBytes);

            return (
              <div
                key={photo.id}
                className="group overflow-hidden rounded-xl border border-white/10 bg-[#141418] transition-colors hover:border-white/25 sm:rounded-2xl"
              >
                <button
                  type="button"
                  onClick={() => onSelectPhoto(photo)}
                  className="relative block aspect-[4/3] w-full overflow-hidden bg-black text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  aria-label={`Abrir editor para foto ${preset.name} tomada a las ${dateLabel}`}
                >
                  <img
                    src={photo.thumbDataUrl || photo.processedDataUrl}
                    alt={`Fotografía ${preset.name}`}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  {photo.enhanceStatus === 'enhancing' && (
                    <span className="absolute right-1.5 top-1.5 rounded-md bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300 sm:right-2 sm:top-2 sm:text-[10px]">
                      Mejorando…
                    </span>
                  )}
                  {photo.enhanceStatus === 'done' && (
                    <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-amber-500 px-1.5 py-0.5 text-[9px] font-bold text-zinc-950 sm:right-2 sm:top-2 sm:text-[10px]">
                      <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                      IA
                    </span>
                  )}
                </button>

                <div className="flex items-center justify-between gap-2 px-2.5 py-2 sm:px-3.5 sm:py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-white sm:text-sm">
                      {photo.enhanceStatus === 'done'
                        ? `${getEnhancePresetById(photo.enhanceStyleId ?? 'pro_hdr').label} IA`
                        : preset.name}
                    </div>
                    <div className="mt-0.5 truncate font-mono-tech text-[10px] text-zinc-400 sm:text-[11px]">
                      {mpLabel} · {sizeLabel}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => void handleQuickDownload(e, photo)}
                    className="flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-zinc-200 transition-colors hover:bg-white/15 hover:text-white sm:min-h-[42px] sm:min-w-[42px] sm:rounded-xl"
                    aria-label="Guardar fotografía en el teléfono"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
