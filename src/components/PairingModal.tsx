import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Camera, Check, Copy, Link2, Smartphone, Unlink, X } from 'lucide-react';
import { buildRemoteJoinUrl, normalizeRoomCode, type DeviceRole } from '../utils/pairingLogic.ts';
import { isPreviewAuthUrl, normalizeServerUrl, resolveBackendOrigin } from '../utils/serverUrl.ts';

interface PairingModalProps {
  isOpen: boolean;
  onClose: () => void;
  role: DeviceRole;
  roomCode: string | null;
  remoteCount: number;
  cameraOnline: boolean;
  pairingError: string | null;
  onCreateCameraRoom: () => void;
  onJoinRemoteRoom: (code: string) => void;
  onLeaveRoom: () => void;
  isBundledApk?: boolean;
  serverUrl?: string | null;
  needsServerUrl?: boolean;
  onSaveServerUrl?: (raw: string) => string | null;
}

export const PairingModal: React.FC<PairingModalProps> = ({
  isOpen,
  onClose,
  role,
  roomCode,
  remoteCount,
  cameraOnline,
  pairingError,
  onCreateCameraRoom,
  onJoinRemoteRoom,
  onLeaveRoom,
  isBundledApk,
  serverUrl,
  needsServerUrl,
  onSaveServerUrl,
}) => {
  const [tab, setTab] = useState<'host' | 'join'>(role === 'remote' ? 'join' : 'host');
  const [inputCode, setInputCode] = useState('');
  const [serverDraft, setServerDraft] = useState(serverUrl ?? '');
  const [serverError, setServerError] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const shareOrigin = resolveBackendOrigin();
  const joinUrl = roomCode && shareOrigin ? buildRemoteJoinUrl(shareOrigin, roomCode) : '';

  useEffect(() => {
    if (!isOpen) return;
    setServerDraft(serverUrl ?? '');
    setServerError(null);
    if (role === 'remote') {
      setTab('join');
    } else {
      setTab('host');
    }
  }, [isOpen, role, serverUrl]);

  useEffect(() => {
    if (!roomCode || !isOpen || !shareOrigin) {
      setQrDataUrl(null);
      return;
    }
    const url = buildRemoteJoinUrl(shareOrigin, roomCode);
    QRCode.toDataURL(url, {
      width: 240,
      margin: 2,
      color: { dark: '#F4F4F5', light: '#141418' },
    })
      .then((data) => setQrDataUrl(data))
      .catch(() => setQrDataUrl(null));
  }, [roomCode, isOpen, shareOrigin]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeRoomCode(inputCode);
    if (!clean) return;
    onJoinRemoteRoom(clean);
  };

  return (
    <div
      className="safe-pt safe-pb safe-px fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pairing-modal-title"
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#141418] p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="pairing-modal-title" className="font-display text-xl font-semibold text-white">
              Vincular dos teléfonos
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              Usa uno como cámara fija y toma la foto en vivo desde el otro.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Cerrar ventana de vinculación"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
          <button
            type="button"
            onClick={() => setTab('host')}
            className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'host'
                ? 'bg-zinc-800 text-white shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Este teléfono es Cámara
          </button>
          <button
            type="button"
            onClick={() => setTab('join')}
            className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'join'
                ? 'bg-zinc-800 text-white shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Este teléfono es Control
          </button>
        </div>

        {tab === 'host' ? (
          <div className="mt-5 space-y-5">
            {role === 'camera' && roomCode ? (
              <div className="space-y-4">
                <div className="flex flex-col items-center gap-4 rounded-xl border border-white/10 bg-black/30 p-5 sm:flex-row">
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt={`Código QR para sala ${roomCode}`}
                      className="h-32 w-32 shrink-0 rounded-lg border border-white/10"
                    />
                  )}
                  <div className="flex-1 text-center sm:text-left">
                    <p className="text-xs text-zinc-400">Código de sala en vivo</p>
                    <p
                      className="font-mono-tech mt-1 text-3xl font-semibold tracking-[0.18em] text-amber-400"
                      data-testid="room-code-display"
                    >
                      {roomCode}
                    </p>
                    <p className="mt-2 text-xs text-zinc-300">
                      {remoteCount > 0
                        ? `Conectado: ${remoteCount} ${remoteCount === 1 ? 'control remoto activo' : 'controles remotos activos'}`
                        : 'Escanea el QR o ingresa este código en el segundo teléfono.'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/10"
                  >
                    {copied ? (
                      <>
                        <Check className="h-4 w-4 text-amber-400" aria-hidden="true" />
                        <span>Enlace copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        <span>Copiar enlace directo</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onLeaveRoom}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm font-medium text-rose-200 transition-colors hover:bg-rose-500/20"
                  >
                    <Unlink className="h-4 w-4" aria-hidden="true" />
                    <span>Desvincular</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-white/10 bg-black/30 p-5">
                <div className="flex items-start gap-3">
                  <Camera className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
                  <p className="text-sm text-zinc-300">
                    Coloca este teléfono en un trípode o superficie. Se generará un código QR y una clave de 6 dígitos para ver el encuadre y disparar desde otro dispositivo.
                  </p>
                </div>
                {isBundledApk && needsServerUrl && onSaveServerUrl ? (
                  <div className="space-y-2.5 border-t border-white/10 pt-3">
                    <label
                      htmlFor="pairing-server-url"
                      className="block text-xs font-medium text-zinc-200"
                    >
                      Servidor HTTPS público para enlazar teléfonos
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="pairing-server-url"
                        type="url"
                        value={serverDraft}
                        onChange={(e) => {
                          setServerDraft(e.target.value);
                          setServerError(null);
                        }}
                        placeholder="https://tu-servidor-optica.run.app"
                        className="font-mono-tech min-h-[40px] flex-1 rounded-lg border border-white/15 bg-[#0A0A0C] px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (isPreviewAuthUrl(serverDraft)) {
                            setServerError('Las URLs ais-pre-/ais-dev- requieren login y fallan en APK.');
                            return;
                          }
                          if (!normalizeServerUrl(serverDraft)) {
                            setServerError('Ingresa una URL HTTPS válida.');
                            return;
                          }
                          setServerError(null);
                          onSaveServerUrl(serverDraft);
                        }}
                        className="min-h-[40px] rounded-lg bg-amber-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
                      >
                        Guardar
                      </button>
                    </div>
                    {serverError && (
                      <p className="text-[11px] text-rose-400" role="alert">
                        {serverError}
                      </p>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onCreateCameraRoom}
                    className="min-h-[44px] w-full rounded-xl bg-amber-500 px-4 py-3 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
                  >
                    Activar modo Cámara y generar código
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleJoinSubmit} className="mt-5 space-y-4">
            <div className="rounded-xl border border-white/10 bg-black/30 p-5">
              <label htmlFor="remote-room-code" className="block text-sm font-medium text-zinc-200">
                Código de 6 dígitos de la cámara
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="remote-room-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={inputCode}
                  onChange={(e) => setInputCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="482910"
                  className="font-mono-tech min-h-[44px] flex-1 rounded-xl border border-white/15 bg-[#0A0A0C] px-4 py-2.5 text-center text-xl font-semibold tracking-[0.25em] text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!normalizeRoomCode(inputCode)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  <span>Conectar</span>
                </button>
              </div>
              {pairingError && (
                <p className="mt-2 text-xs text-rose-400" role="alert">
                  {pairingError}
                </p>
              )}
              {role === 'remote' && roomCode && (
                <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-xs text-zinc-300">
                  <span className="flex items-center gap-2">
                    <Smartphone className="h-4 w-4 text-amber-400" aria-hidden="true" />
                    Conectado a sala <strong className="font-mono-tech text-white">{roomCode}</strong>{' '}
                    · {cameraOnline ? 'Cámara en línea' : 'Esperando cámara'}
                  </span>
                  <button
                    type="button"
                    onClick={onLeaveRoom}
                    className="font-medium text-rose-300 hover:text-rose-200"
                  >
                    Salir
                  </button>
                </div>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
