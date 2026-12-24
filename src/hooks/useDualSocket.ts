import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraSettings } from '../utils/cameraMath.ts';
import type { DeviceRole } from '../utils/pairingLogic.ts';
import {
  buildWebSocketUrl,
  getSavedServerUrl,
  isBundledApkRuntime,
  saveServerUrl,
} from '../utils/serverUrl.ts';

export interface RemoteCapturedPayload {
  photoDataUrl: string;
  presetId?: string;
  width?: number;
  height?: number;
  timestamp: number;
}

interface UseDualSocketOptions {
  onRemoteShutter?: (timerSeconds?: number) => void;
  onRemoteSettings?: (partial: Partial<CameraSettings>) => void;
  onRemoteAction?: (action: string) => void;
  onCameraSettings?: (settings: CameraSettings) => void;
  onCameraCaptured?: (payload: RemoteCapturedPayload) => void;
  onCountdown?: (secondsLeft: number) => void;
  onShutterAck?: (ok: boolean, timestamp: number) => void;
}

export function useDualSocket(options: UseDualSocketOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const currentRoomRef = useRef<{ code: string; role: 'camera' | 'remote' } | null>(null);
  const pendingCreateRef = useRef(false);
  const intentionallyUnmountedRef = useRef(false);

  const [serverUrl, setServerUrlState] = useState<string | null>(() => getSavedServerUrl());
  const isBundledApk = isBundledApkRuntime();
  const needsServerUrl = isBundledApk && !serverUrl;
  const [wsConnected, setWsConnected] = useState(false);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [role, setRole] = useState<DeviceRole>('solo');
  const [cameraOnline, setCameraOnline] = useState(false);
  const [remoteCount, setRemoteCount] = useState(0);
  const [remoteFrame, setRemoteFrame] = useState<string | null>(null);
  const [remoteSceneSource, setRemoteSceneSource] = useState<string>('camera');
  const [pairingError, setPairingError] = useState<string | null>(null);

  const connectSocket = useCallback((originOverride?: string | null) => {
    if (intentionallyUnmountedRef.current) return;
    const wsUrl = buildWebSocketUrl(originOverride);
    if (!wsUrl) {
      setWsConnected(false);
      return;
    }
    if (
      wsRef.current &&
      (wsRef.current.readyState === WebSocket.OPEN ||
        wsRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      setPairingError(null);
      if (pendingCreateRef.current) {
        pendingCreateRef.current = false;
        ws.send(JSON.stringify({ type: 'room:create' }));
      } else if (currentRoomRef.current) {
        ws.send(
          JSON.stringify({
            type: 'room:join',
            roomCode: currentRoomRef.current.code,
            role: currentRoomRef.current.role,
          })
        );
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as Record<string, unknown>;
        const type = typeof msg.type === 'string' ? msg.type : '';

        if (type === 'room:created') {
          const code = String(msg.roomCode);
          currentRoomRef.current = { code, role: 'camera' };
          setRoomCode(code);
          setRole('camera');
          setCameraOnline(true);
          setRemoteCount(Number(msg.remoteCount ?? 0));
          setPairingError(null);
        } else if (type === 'room:joined') {
          const code = String(msg.roomCode);
          const joinedRole = msg.role === 'camera' ? 'camera' : 'remote';
          currentRoomRef.current = { code, role: joinedRole };
          setRoomCode(code);
          setRole(joinedRole);
          setCameraOnline(Boolean(msg.cameraOnline));
          setRemoteCount(Number(msg.remoteCount ?? 0));
          if (typeof msg.lastFrame === 'string') {
            setRemoteFrame(msg.lastFrame);
          }
          if (msg.settings && joinedRole === 'remote') {
            optionsRef.current.onCameraSettings?.(msg.settings as CameraSettings);
          }
          setPairingError(null);
        } else if (type === 'room:left') {
          currentRoomRef.current = null;
          setRoomCode(null);
          setRole('solo');
          setRemoteCount(0);
          setCameraOnline(false);
          setRemoteFrame(null);
          setPairingError(null);
        } else if (type === 'room:error') {
          currentRoomRef.current = null;
          setPairingError(String(msg.message ?? 'Error al vincular sala.'));
        } else if (type === 'peer:status') {
          setCameraOnline(Boolean(msg.cameraOnline));
          setRemoteCount(Number(msg.remoteCount ?? 0));
        } else if (type === 'camera:frame') {
          if (typeof msg.frame === 'string') {
            setRemoteFrame(msg.frame);
          }
          if (typeof msg.sceneSource === 'string') {
            setRemoteSceneSource(msg.sceneSource);
          }
          if (msg.settings) {
            optionsRef.current.onCameraSettings?.(msg.settings as CameraSettings);
          }
        } else if (type === 'camera:settings') {
          if (msg.settings) {
            optionsRef.current.onCameraSettings?.(msg.settings as CameraSettings);
          }
        } else if (type === 'camera:captured') {
          if (typeof msg.photoDataUrl === 'string') {
            optionsRef.current.onCameraCaptured?.({
              photoDataUrl: msg.photoDataUrl,
              presetId: typeof msg.presetId === 'string' ? msg.presetId : undefined,
              width: typeof msg.width === 'number' ? msg.width : undefined,
              height: typeof msg.height === 'number' ? msg.height : undefined,
              timestamp: Number(msg.timestamp ?? Date.now()),
            });
          }
        } else if (type === 'camera:countdown') {
          optionsRef.current.onCountdown?.(Number(msg.secondsLeft ?? 0));
        } else if (type === 'remote:shutter') {
          optionsRef.current.onRemoteShutter?.(
            typeof msg.timerSeconds === 'number' ? msg.timerSeconds : undefined
          );
        } else if (type === 'remote:shutter:ack') {
          optionsRef.current.onShutterAck?.(
            Boolean(msg.ok),
            Number(msg.timestamp ?? Date.now())
          );
        } else if (type === 'remote:settings') {
          if (msg.settings) {
            optionsRef.current.onRemoteSettings?.(msg.settings as Partial<CameraSettings>);
          }
        } else if (type === 'remote:action') {
          if (typeof msg.action === 'string') {
            optionsRef.current.onRemoteAction?.(msg.action);
          }
        }
      } catch {
        // Ignore malformed packets
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      if (intentionallyUnmountedRef.current) return;
      if (!buildWebSocketUrl()) return;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = window.setTimeout(() => {
        connectSocket();
      }, 1600);
    };
  }, []);

  const updateServerUrl = useCallback(
    (raw: string): string | null => {
      const saved = saveServerUrl(raw);
      setServerUrlState(saved);
      setPairingError(null);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // Ignore close errors
        }
        wsRef.current = null;
      }
      setWsConnected(false);
      if (saved) {
        connectSocket(saved);
      }
      return saved;
    },
    [connectSocket]
  );

  useEffect(() => {
    intentionallyUnmountedRef.current = false;
    connectSocket();
    return () => {
      intentionallyUnmountedRef.current = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [connectSocket]);

  const sendRaw = useCallback((payload: unknown): boolean => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const createCameraRoom = useCallback(() => {
    if (!buildWebSocketUrl()) {
      setPairingError('Configura primero la URL pública HTTPS del servidor.');
      return;
    }
    setPairingError(null);
    if (!sendRaw({ type: 'room:create' })) {
      pendingCreateRef.current = true;
      connectSocket();
    }
  }, [sendRaw, connectSocket]);

  const joinRoom = useCallback(
    (code: string, targetRole: 'camera' | 'remote') => {
      if (!buildWebSocketUrl()) {
        setPairingError('Configura primero la URL pública HTTPS del servidor.');
        return;
      }
      setPairingError(null);
      pendingCreateRef.current = false;
      currentRoomRef.current = { code, role: targetRole };
      if (!sendRaw({ type: 'room:join', roomCode: code, role: targetRole })) {
        connectSocket();
      }
    },
    [sendRaw, connectSocket]
  );

  const leaveRoom = useCallback(() => {
    pendingCreateRef.current = false;
    currentRoomRef.current = null;
    sendRaw({ type: 'room:leave' });
    setRoomCode(null);
    setRole('solo');
    setRemoteCount(0);
    setCameraOnline(false);
    setRemoteFrame(null);
    setPairingError(null);
  }, [sendRaw]);

  const sendFrame = useCallback(
    (frame: string, settings: CameraSettings, sceneSource: string) => {
      sendRaw({ type: 'camera:frame', frame, settings, sceneSource });
    },
    [sendRaw]
  );

  const sendCapturedPhoto = useCallback(
    (photoDataUrl: string, presetId: string, width?: number, height?: number) => {
      sendRaw({
        type: 'camera:captured',
        photoDataUrl,
        presetId,
        width,
        height,
        timestamp: Date.now(),
      });
    },
    [sendRaw]
  );

  const sendCountdown = useCallback(
    (secondsLeft: number) => {
      sendRaw({ type: 'camera:countdown', secondsLeft });
    },
    [sendRaw]
  );

  const sendCameraSettings = useCallback(
    (settings: Partial<CameraSettings>) => {
      sendRaw({ type: 'camera:settings', settings });
    },
    [sendRaw]
  );

  const triggerRemoteShutter = useCallback(
    (timerSeconds?: number) => {
      return sendRaw({ type: 'remote:shutter', timerSeconds });
    },
    [sendRaw]
  );

  const sendRemoteSettings = useCallback(
    (settings: Partial<CameraSettings>) => {
      sendRaw({ type: 'remote:settings', settings });
    },
    [sendRaw]
  );

  const sendRemoteAction = useCallback(
    (action: string) => {
      sendRaw({ type: 'remote:action', action });
    },
    [sendRaw]
  );

  return {
    serverUrl,
    isBundledApk,
    needsServerUrl,
    wsConnected,
    roomCode,
    role,
    cameraOnline,
    remoteCount,
    remoteFrame,
    remoteSceneSource,
    pairingError,
    updateServerUrl,
    createCameraRoom,
    joinRoom,
    leaveRoom,
    sendFrame,
    sendCapturedPhoto,
    sendCountdown,
    sendCameraSettings,
    triggerRemoteShutter,
    sendRemoteSettings,
    sendRemoteAction,
  };
}
