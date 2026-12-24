import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isNativeApk, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isNativeApk || isInstalled) {
    return null;
  }

  const handleAction = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleAction}
        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 sm:px-3.5 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 whitespace-nowrap shrink-0"
        aria-label="Instalar aplicación en tu teléfono"
      >
        <Download className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
        <span className="sm:hidden">Instalar</span>
        <span className="hidden sm:inline">Instalar App</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#141418] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                  <Smartphone className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 id="pwa-guide-title" className="font-display text-lg font-semibold text-white">
                    Descargar en tu teléfono
                  </h2>
                  <p className="text-xs text-zinc-400">Instalación directa sin tienda de apps</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
                aria-label="Cerrar guía de instalación"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 space-y-4 text-sm text-zinc-300">
              {isIOS ? (
                <div className="space-y-2 rounded-xl border border-white/10 bg-black/30 p-4">
                  <p className="font-medium text-white">En iPhone o iPad (Safari):</p>
                  <p className="text-zinc-300">
                    1. Toca el botón <strong className="text-white">Compartir</strong> en la barra inferior de Safari.
                  </p>
                  <p className="text-zinc-300">
                    2. Desliza hacia abajo y elige <strong className="text-white">Agregar a inicio</strong>.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 rounded-xl border border-white/10 bg-black/30 p-4">
                  <p className="font-medium text-white">En Android (Chrome) o Escritorio:</p>
                  <p className="text-zinc-300">
                    1. Abre el menú del navegador (<strong className="text-white">⋮</strong> arriba a la derecha).
                  </p>
                  <p className="text-zinc-300">
                    2. Selecciona <strong className="text-white">Instalar aplicación</strong> o{' '}
                    <strong className="text-white">Agregar a pantalla principal</strong>.
                  </p>
                  <p className="text-xs text-zinc-400">
                    En iPhone usa Safari → Compartir → Agregar a inicio.
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 min-h-[44px] w-full rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
};
