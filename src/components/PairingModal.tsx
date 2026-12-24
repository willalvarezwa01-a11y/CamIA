import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Camera, Check, Copy, Link2, Loader2, Smartphone, Unlink, X } from 'lucide-react';
import { buildRemoteJoinUrl, normalizeRoomCode, type DeviceRole } from '../utils/pairingLogic.ts';
import { resolveBackendOrigin } from '../utils/serverUrl.ts';

interface PairingModalProps {
  isOpen: boolean;
  onClose: () => void;
  role: DeviceRole;
  roomCode: string | null;
  remoteCount: number;
  cameraOnline: boolean;
  pairingError: string | null;
  isConnecting?: boolean;
  onCreateCameraRoom: () => void;
  onJoinRemoteRoom: (code: string) => void;
  onLeaveRoom: () => void;
}

export const PairingModal: React.FC<PairingModalProps> = ({
  isOpen,
  onClose,
  role,
  roomCode,
  remoteCount,
  cameraOnline,
  pairingError,
  isConnecting,
  onCreateCameraRoom,
  onJoinRemoteRoom,
  onLeaveRoom,
}) => {
  const [tab, setTab] = useState<'host' | 'join'>(role === 'remote' ? 'join' : 'host');
  const [inputCode, setInputCode] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const shareOrigin = resolveBackendOrigin();
  const joinUrl = roomCode && shareOrigin ? buildRemoteJoinUrl(shareOrigin, roomCode) : '';
  const copyValue = joinUrl || roomCode || '';

  useEffect(() => {
    if (!isOpen) return;
    if (role === 'remote') {
      setTab('join');
    } else {
      setTab('host');
    }
  }, [isOpen, role]);

  useEffect(() => {
    if (!roomCode || !isOpen) {
      setQrDataUrl(null);
      return;
    }
    const qrPayload = shareOrigin ? buildRemoteJoinUrl(shareOrigin, roomCode) : roomCode;
    QRCode.toDataURL(qrPayload, {
      width: 240,
      margin: 2,
      color: { dark: '#F4F4F5', light: '#141418' },
    })
      .then((data) => setQrDataUrl(data))
      .catch(() => setQrDataUrl(null));
  }, [roomCode, isOpen, shareOrigin]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!copyValue) return;
    try {
      await navigator.clipboard.writeText(copyValue);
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
              Usa uno como cámara fija y toma la foto en vivo desde el otro (sin servidor propio).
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
            className={`min-h-[44px] rounded-lg px-2 py-2 text-[11px] font-semibold transition-colors whitespace-nowrap sm:px-3 sm:text-xs ${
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
            className={`min-h-[44px] rounded-lg px-2 py-2 text-[11px] font-semibold transition-colors whitespace-nowrap sm:px-3 sm:text-xs ${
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
                        : shareOrigin
                          ? 'Escanea el QR o ingresa este código en el segundo teléfono.'
                          : `Abre la app en el segundo teléfono → Remoto → escribe ${roomCode}.`}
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
                        <span>{joinUrl ? 'Enlace copiado' : 'Código copiado'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        <span>{joinUrl ? 'Copiar enlace directo' : 'Copiar código'}</span>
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
                    Coloca este teléfono en un trípode o superficie. Se generará una clave de 6 dígitos (conexión directa P2P) para ver el encuadre y disparar desde otro dispositivo.
                  </p>
                </div>
                {pairingError && (
                  <p className="text-xs text-rose-400" role="alert">
                    {pairingError}
                  </p>
                )}
                <button
                  type="button"
                  onClick={onCreateCameraRoom}
                  disabled={Boolean(isConnecting)}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-60"
                >
                  {isConnecting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>
                    {isConnecting ? 'Generando código en vivo…' : 'Activar modo Cámara y generar código'}
                  </span>
                </button>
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
                  disabled={!normalizeRoomCode(inputCode) || Boolean(isConnecting)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                >
                  {isConnecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Link2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{isConnecting ? 'Conectando…' : 'Conectar'}</span>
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
