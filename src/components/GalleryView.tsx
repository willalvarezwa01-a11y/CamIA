import React from 'react';
import { Camera, Download, Image as ImageIcon, Sparkles } from 'lucide-react';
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
  const handleQuickDownload = (e: React.MouseEvent, photo: CapturedPhoto) => {
    e.stopPropagation();
    void downloadPhotoBlob(
      photo.processedDataUrl,
      `optica-dual-${photo.width}x${photo.height}-${photo.id.slice(0, 6)}.jpg`
    );
  };

  if (photos.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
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
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/10 pb-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-white">Galería</h1>
            <p className="mt-1 text-xs text-zinc-400">
              {photos.length} {photos.length === 1 ? 'foto guardada' : 'fotos guardadas'} · Toca cualquier foto para editar o descargar en calidad original
            </p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
                className="group overflow-hidden rounded-2xl border border-white/10 bg-[#141418] transition-colors hover:border-white/25"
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
                    <span className="absolute right-2 top-2 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                      Mejorando…
                    </span>
                  )}
                  {photo.enhanceStatus === 'done' && (
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-zinc-950">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      IA
                    </span>
                  )}
                </button>

                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-white truncate">
                      <span>
                        {photo.enhanceStatus === 'done'
                          ? `${getEnhancePresetById(photo.enhanceStyleId ?? 'pro_hdr').label} IA`
                          : preset.name}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono-tech text-[11px] text-zinc-400 truncate">
                      {mpLabel} · {photo.width}×{photo.height} · {sizeLabel}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => handleQuickDownload(e, photo)}
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-200 transition-colors hover:bg-white/15 hover:text-white"
                    aria-label="Descargar fotografía"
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
