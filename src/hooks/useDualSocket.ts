import { useCallback, useEffect, useRef, useState } from 'react';
import Peer, { type DataConnection } from 'peerjs';
import { DEFAULT_CAMERA_SETTINGS, type CameraSettings } from '../utils/cameraMath.ts';
import { MqttRelayClient } from '../utils/mqttRelay.ts';
import {
  buildP2PCameraPeerId,
  generateRoomCode,
  normalizeRoomCode,
  type DeviceRole,
} from '../utils/pairingLogic.ts';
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

const PEER_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

function roomC2RTopic(code: string): string {
  return `optica-dual/v1/room-${code}/c2r`;
}

function roomR2CTopic(code: string): string {
  return `optica-dual/v1/room-${code}/r2c`;
}

export function useDualSocket(options: UseDualSocketOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const currentRoomRef = useRef<{ code: string; role: 'camera' | 'remote' } | null>(null);
  const pendingCreateRef = useRef(false);
  const intentionallyUnmountedRef = useRef(false);

  // Zero-server WebRTC P2P refs (PeerJS)
  const peerRef = useRef<Peer | null>(null);
  const p2pHostConnsRef = useRef<Set<DataConnection>>(new Set());
  const p2pRemoteConnRef = useRef<DataConnection | null>(null);
  const wsRemoteCountRef = useRef(0);
  const latestCameraSettingsRef = useRef<CameraSettings>({ ...DEFAULT_CAMERA_SETTINGS });
  const latestFrameRef = useRef<string | null>(null);
  const p2pRetryCountRef = useRef(0);
  const p2pActiveRef = useRef(false);

  // Zero-server TLS WSS Relay fallback refs (works across 4G/5G CGNAT & firewalls)
  const relayClientRef = useRef<MqttRelayClient | null>(null);
  const relayReadyRef = useRef(false);
  const relayJoinedRef = useRef(false);
  const relayRemotesRef = useRef<Map<string, number>>(new Map());
  const relayClientIdRef = useRef<string>(
    `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  );
  const relayTimerRef = useRef<number | null>(null);
  const relayJoinTimeoutRef = useRef<number | null>(null);
  const relayHostPruneTimerRef = useRef<number | null>(null);
  const lastRelayFrameSentAtRef = useRef(0);

  // Deduplication guards when P2P + Relay + WS overlap
  const lastCapturedTimestampRef = useRef<number>(0);
  const lastRemoteShutterSeqRef = useRef<number>(0);

  const [serverUrl, setServerUrlState] = useState<string | null>(() => getSavedServerUrl());
  const isBundledApk = isBundledApkRuntime();
  const needsServerUrl = isBundledApk && !serverUrl;
  const [wsOpen, setWsOpen] = useState(false);
  const [p2pActive, setP2pActive] = useState(false);
  const [relayActive, setRelayActive] = useState(false);
  const [p2pConnecting, setP2pConnecting] = useState(false);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [role, setRole] = useState<DeviceRole>('solo');
  const [cameraOnline, setCameraOnline] = useState(false);
  const [remoteCount, setRemoteCount] = useState(0);
  const [remoteFrame, setRemoteFrame] = useState<string | null>(null);
  const [remoteSceneSource, setRemoteSceneSource] = useState<string>('camera');
  const [pairingError, setPairingError] = useState<string | null>(null);

  const syncHostRemoteCount = useCallback(() => {
    const now = Date.now();
    for (const [id, ts] of relayRemotesRef.current.entries()) {
      if (now - ts > 16_000) relayRemotesRef.current.delete(id);
    }
    setRemoteCount(
      wsRemoteCountRef.current + p2pHostConnsRef.current.size + relayRemotesRef.current.size
    );
  }, []);

  const destroyRelay = useCallback(() => {
    if (relayTimerRef.current !== null) {
      window.clearInterval(relayTimerRef.current);
      relayTimerRef.current = null;
    }
    if (relayJoinTimeoutRef.current !== null) {
      window.clearTimeout(relayJoinTimeoutRef.current);
      relayJoinTimeoutRef.current = null;
    }
    if (relayHostPruneTimerRef.current !== null) {
      window.clearInterval(relayHostPruneTimerRef.current);
      relayHostPruneTimerRef.current = null;
    }
    if (relayClientRef.current) {
      relayClientRef.current.close();
      relayClientRef.current = null;
    }
    relayRemotesRef.current.clear();
    relayReadyRef.current = false;
    relayJoinedRef.current = false;
    setRelayActive(false);
  }, []);

  const destroyP2P = useCallback(() => {
    for (const conn of p2pHostConnsRef.current) {
      try {
        conn.close();
      } catch {
        // Ignore
      }
    }
    p2pHostConnsRef.current.clear();
    if (p2pRemoteConnRef.current) {
      try {
        p2pRemoteConnRef.current.close();
      } catch {
        // Ignore
      }
      p2pRemoteConnRef.current = null;
    }
    if (peerRef.current) {
      try {
        peerRef.current.destroy();
      } catch {
        // Ignore
      }
      peerRef.current = null;
    }
    p2pActiveRef.current = false;
    setP2pActive(false);
  }, []);

  const destroyZeroServerTransports = useCallback(() => {
    destroyP2P();
    destroyRelay();
    setP2pConnecting(false);
  }, [destroyP2P, destroyRelay]);

  const handlePacket = useCallback(
    (msg: Record<string, unknown>, sourceConn?: DataConnection) => {
      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'room:joined') {
        const code = String(msg.roomCode);
        const joinedRole = msg.role === 'camera' ? 'camera' : 'remote';
        currentRoomRef.current = { code, role: joinedRole };
        setRoomCode(code);
        setRole(joinedRole);
        setCameraOnline(Boolean(msg.cameraOnline));
        setRemoteCount(Number(msg.remoteCount ?? 1));
        if (typeof msg.lastFrame === 'string') {
          setRemoteFrame(msg.lastFrame);
        }
        if (msg.settings && joinedRole === 'remote') {
          optionsRef.current.onCameraSettings?.(msg.settings as CameraSettings);
        }
        setPairingError(null);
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
          const ts = Number(msg.timestamp ?? Date.now());
          if (ts && ts === lastCapturedTimestampRef.current) return;
          lastCapturedTimestampRef.current = ts;
          optionsRef.current.onCameraCaptured?.({
            photoDataUrl: msg.photoDataUrl,
            presetId: typeof msg.presetId === 'string' ? msg.presetId : undefined,
            width: typeof msg.width === 'number' ? msg.width : undefined,
            height: typeof msg.height === 'number' ? msg.height : undefined,
            timestamp: ts,
          });
        }
      } else if (type === 'camera:countdown') {
        optionsRef.current.onCountdown?.(Number(msg.secondsLeft ?? 0));
      } else if (type === 'remote:shutter') {
        const seq = typeof msg.seq === 'number' ? msg.seq : 0;
        if (seq && seq === lastRemoteShutterSeqRef.current) return;
        if (seq) lastRemoteShutterSeqRef.current = seq;

        optionsRef.current.onRemoteShutter?.(
          typeof msg.timerSeconds === 'number' ? msg.timerSeconds : undefined
        );
        const ack = { type: 'remote:shutter:ack', ok: true, timestamp: Date.now() };
        if (sourceConn && sourceConn.open) {
          sourceConn.send(ack);
        } else if (currentRoomRef.current && relayClientRef.current?.isOpen()) {
          relayClientRef.current.publish(roomC2RTopic(currentRoomRef.current.code), ack);
        }
      } else if (type === 'remote:shutter:ack') {
        optionsRef.current.onShutterAck?.(Boolean(msg.ok), Number(msg.timestamp ?? Date.now()));
      } else if (type === 'remote:settings') {
        if (msg.settings) {
          optionsRef.current.onRemoteSettings?.(msg.settings as Partial<CameraSettings>);
        }
      } else if (type === 'remote:action') {
        if (typeof msg.action === 'string') {
          optionsRef.current.onRemoteAction?.(msg.action);
        }
      }
    },
    []
  );

  const startRelayCameraHost = useCallback(
    (code: string) => {
      destroyRelay();
      const client = new MqttRelayClient({
        subscribeTopic: roomR2CTopic(code),
        onReady: () => {
          if (relayClientRef.current !== client) return;
          relayReadyRef.current = true;
          setRelayActive(true);
          setP2pConnecting(false);
          currentRoomRef.current = { code, role: 'camera' };
          setRoomCode(code);
          setRole('camera');
          setCameraOnline(true);
          syncHostRemoteCount();
        },
        onMessage: (msg) => {
          if (relayClientRef.current !== client) return;
          const type = typeof msg.type === 'string' ? msg.type : '';
          const cid = typeof msg.clientId === 'string' ? msg.clientId : '';

          if (type === 'relay:hello' || type === 'relay:ping') {
            if (cid) {
              relayRemotesRef.current.set(cid, Date.now());
              syncHostRemoteCount();
            }
            if (type === 'relay:hello') {
              client.publish(roomC2RTopic(code), {
                type: 'room:joined',
                roomCode: code,
                role: 'remote',
                cameraOnline: true,
                remoteCount:
                  wsRemoteCountRef.current +
                  p2pHostConnsRef.current.size +
                  relayRemotesRef.current.size,
                settings: latestCameraSettingsRef.current,
                lastFrame: latestFrameRef.current,
              });
            }
            return;
          }
          if (type === 'relay:bye') {
            if (cid) {
              relayRemotesRef.current.delete(cid);
              syncHostRemoteCount();
            }
            return;
          }
          handlePacket(msg);
        },
        onError: () => {
          if (relayClientRef.current !== client) return;
          relayReadyRef.current = false;
          setRelayActive(false);
          if (!p2pActiveRef.current && !buildWebSocketUrl()) {
            setP2pConnecting(false);
            setPairingError(
              'No se pudo iniciar la conexión. Verifica tu conexión a internet o Wi-Fi.'
            );
          }
        },
      });
      relayClientRef.current = client;
      relayHostPruneTimerRef.current = window.setInterval(() => {
        syncHostRemoteCount();
      }, 6000);
    },
    [destroyRelay, handlePacket, syncHostRemoteCount]
  );

  const startP2PCameraHost = useCallback(
    (desiredCode?: string, allowErrorReport = true) => {
      destroyP2P();
      const code = normalizeRoomCode(desiredCode ?? '') ?? generateRoomCode();
      const peerId = buildP2PCameraPeerId(code);
      const peer = new Peer(peerId, { config: PEER_ICE_CONFIG });
      peerRef.current = peer;

      peer.on('open', () => {
        if (peerRef.current !== peer) return;
        p2pRetryCountRef.current = 0;
        p2pActiveRef.current = true;
        setP2pConnecting(false);
        setP2pActive(true);
        currentRoomRef.current = { code, role: 'camera' };
        setRoomCode(code);
        setRole('camera');
        setCameraOnline(true);
        syncHostRemoteCount();
      });

      peer.on('connection', (conn) => {
        if (peerRef.current !== peer) {
          conn.close();
          return;
        }
        conn.on('open', () => {
          p2pHostConnsRef.current.add(conn);
          syncHostRemoteCount();
          conn.send({
            type: 'room:joined',
            roomCode: code,
            role: 'remote',
            cameraOnline: true,
            remoteCount:
              wsRemoteCountRef.current +
              p2pHostConnsRef.current.size +
              relayRemotesRef.current.size,
            settings: latestCameraSettingsRef.current,
            lastFrame: latestFrameRef.current,
          });
        });

        conn.on('data', (raw) => {
          if (raw && typeof raw === 'object') {
            handlePacket(raw as Record<string, unknown>, conn);
          }
        });

        conn.on('close', () => {
          p2pHostConnsRef.current.delete(conn);
          syncHostRemoteCount();
        });

        conn.on('error', () => {
          p2pHostConnsRef.current.delete(conn);
          syncHostRemoteCount();
        });
      });

      peer.on('error', (err) => {
        if (peerRef.current !== peer) return;
        const type = (err as { type?: string })?.type;
        if (type === 'unavailable-id' && !desiredCode && p2pRetryCountRef.current < 3) {
          p2pRetryCountRef.current += 1;
          startP2PCameraHost(undefined, allowErrorReport);
          return;
        }
        p2pActiveRef.current = false;
        setP2pActive(false);
        if (allowErrorReport && !relayReadyRef.current && !buildWebSocketUrl()) {
          setP2pConnecting(false);
          setPairingError(
            'No se pudo iniciar la conexión P2P. Verifica que el teléfono tenga conexión a internet o Wi-Fi.'
          );
        }
      });

      return code;
    },
    [destroyP2P, handlePacket, syncHostRemoteCount]
  );

  const startZeroServerCameraHost = useCallback(
    (desiredCode?: string) => {
      setPairingError(null);
      setP2pConnecting(true);
      const code = normalizeRoomCode(desiredCode ?? '') ?? generateRoomCode();
      startRelayCameraHost(code);
      startP2PCameraHost(code, false);
    },
    [startP2PCameraHost, startRelayCameraHost]
  );

  const joinP2PRoom = useCallback(
    (code: string, manageErrors = true) => {
      destroyP2P();

      const peer = new Peer({ config: PEER_ICE_CONFIG });
      peerRef.current = peer;

      peer.on('open', () => {
        if (peerRef.current !== peer) return;
        const conn = peer.connect(buildP2PCameraPeerId(code), { reliable: true });
        p2pRemoteConnRef.current = conn;

        const connectTimeout = window.setTimeout(() => {
          if (!conn.open && peerRef.current === peer) {
            if (manageErrors && !relayJoinedRef.current) {
              setP2pConnecting(false);
              setPairingError(
                'No respondió la cámara. Asegúrate de que el otro teléfono siga en modo Cámara con este código.'
              );
            }
          }
        }, 9000);

        conn.on('open', () => {
          window.clearTimeout(connectTimeout);
          if (peerRef.current !== peer) return;
          p2pActiveRef.current = true;
          if (relayClientRef.current?.isOpen()) {
            relayClientRef.current.publish(roomR2CTopic(code), {
              type: 'relay:bye',
              clientId: relayClientIdRef.current,
            });
          }
          setP2pConnecting(false);
          setP2pActive(true);
          currentRoomRef.current = { code, role: 'remote' };
          setRoomCode(code);
          setRole('remote');
          setCameraOnline(true);
          setPairingError(null);
        });

        conn.on('data', (raw) => {
          if (raw && typeof raw === 'object') {
            handlePacket(raw as Record<string, unknown>);
          }
        });

        conn.on('close', () => {
          window.clearTimeout(connectTimeout);
          if (peerRef.current !== peer) return;
          p2pActiveRef.current = false;
          setP2pActive(false);
          if (!relayJoinedRef.current) {
            setCameraOnline(false);
          }
        });

        conn.on('error', () => {
          window.clearTimeout(connectTimeout);
          if (peerRef.current !== peer) return;
          p2pActiveRef.current = false;
          setP2pActive(false);
          if (manageErrors && !relayJoinedRef.current) {
            setP2pConnecting(false);
            setCameraOnline(false);
            setPairingError('Se perdió la conexión P2P con la cámara.');
          }
        });
      });

      peer.on('error', (err) => {
        if (peerRef.current !== peer) return;
        p2pActiveRef.current = false;
        setP2pActive(false);
        if (manageErrors && !relayJoinedRef.current) {
          setP2pConnecting(false);
          const type = (err as { type?: string })?.type;
          if (type === 'peer-unavailable') {
            setPairingError(
              'Sala no encontrada. Verifica el código de 6 dígitos en el otro teléfono.'
            );
          } else {
            setPairingError(
              'Error de red al conectar P2P. Revisa tu conexión en ambos teléfonos.'
            );
          }
        }
      });
    },
    [destroyP2P, handlePacket]
  );

  const joinZeroServerRoom = useCallback(
    (code: string) => {
      destroyZeroServerTransports();
      setPairingError(null);
      setP2pConnecting(true);

      // Start both direct WebRTC P2P and automatic WSS Relay in parallel:
      // P2P gives zero-latency frames on Wi-Fi; WSS Relay works seamlessly across 4G/5G NATs.
      joinP2PRoom(code, false);

      const client = new MqttRelayClient({
        subscribeTopic: roomC2RTopic(code),
        onReady: () => {
          if (relayClientRef.current !== client) return;
          relayReadyRef.current = true;
          setRelayActive(true);

          const sendHello = () => {
            if (!client.isOpen()) return;
            client.publish(roomR2CTopic(code), {
              type: 'relay:hello',
              clientId: relayClientIdRef.current,
            });
          };
          sendHello();

          if (relayTimerRef.current !== null) window.clearInterval(relayTimerRef.current);
          relayTimerRef.current = window.setInterval(() => {
            if (!client.isOpen()) return;
            if (!relayJoinedRef.current && !p2pActiveRef.current) {
              sendHello();
            } else if (relayJoinedRef.current && !p2pActiveRef.current) {
              client.publish(roomR2CTopic(code), {
                type: 'relay:ping',
                clientId: relayClientIdRef.current,
              });
            }
          }, 1800);

          if (relayJoinTimeoutRef.current !== null) window.clearTimeout(relayJoinTimeoutRef.current);
          relayJoinTimeoutRef.current = window.setTimeout(() => {
            if (
              relayClientRef.current === client &&
              !relayJoinedRef.current &&
              !p2pActiveRef.current
            ) {
              setP2pConnecting(false);
              setPairingError(
                'No respondió la cámara. Asegúrate de que el otro teléfono siga en modo Cámara con este código.'
              );
            }
          }, 9000);
        },
        onMessage: (msg) => {
          if (relayClientRef.current !== client) return;
          const type = typeof msg.type === 'string' ? msg.type : '';
          if (!relayJoinedRef.current && (type === 'room:joined' || type === 'camera:frame')) {
            relayJoinedRef.current = true;
            if (relayJoinTimeoutRef.current !== null) {
              window.clearTimeout(relayJoinTimeoutRef.current);
              relayJoinTimeoutRef.current = null;
            }
            setP2pConnecting(false);
            setRelayActive(true);
            currentRoomRef.current = { code, role: 'remote' };
            setRoomCode(code);
            setRole('remote');
            setCameraOnline(true);
            setPairingError(null);
          }
          handlePacket(msg);
        },
        onError: () => {
          if (relayClientRef.current !== client) return;
          relayReadyRef.current = false;
          setRelayActive(false);
          if (!p2pActiveRef.current) {
            setP2pConnecting(false);
            setPairingError(
              'No se pudo conectar. Verifica que ambos teléfonos tengan internet o Wi-Fi.'
            );
          }
        },
      });
      relayClientRef.current = client;
    },
    [destroyZeroServerTransports, handlePacket, joinP2PRoom]
  );

  const joinZeroServerRoomRef = useRef(joinZeroServerRoom);
  joinZeroServerRoomRef.current = joinZeroServerRoom;
  const startZeroServerCameraHostRef = useRef(startZeroServerCameraHost);
  startZeroServerCameraHostRef.current = startZeroServerCameraHost;

  const connectSocket = useCallback(
    (originOverride?: string | null) => {
      if (intentionallyUnmountedRef.current) return;
      const wsUrl = buildWebSocketUrl(originOverride);
      if (!wsUrl) {
        setWsOpen(false);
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
      let didOpen = false;

      ws.onopen = () => {
        didOpen = true;
        setWsOpen(true);
        setPairingError(null);
        if (pendingCreateRef.current) {
          pendingCreateRef.current = false;
          ws.send(JSON.stringify({ type: 'room:create' }));
        } else if (currentRoomRef.current && !p2pActiveRef.current && !relayJoinedRef.current) {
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
            wsRemoteCountRef.current = Number(msg.remoteCount ?? 0);
            setRoomCode(code);
            setRole('camera');
            setCameraOnline(true);
            syncHostRemoteCount();
            setPairingError(null);
            // Also register zero-server P2P + WSS Relay under the exact same 6-digit code
            // so bundled APKs with 0 server configuration can pair seamlessly!
            startZeroServerCameraHostRef.current(code);
          } else if (type === 'room:left') {
            currentRoomRef.current = null;
            wsRemoteCountRef.current = 0;
            setRoomCode(null);
            setRole('solo');
            setRemoteCount(0);
            setCameraOnline(false);
            setRemoteFrame(null);
            setPairingError(null);
          } else if (type === 'room:error') {
            const target = currentRoomRef.current;
            if (target && target.role === 'remote') {
              joinZeroServerRoomRef.current(target.code);
            } else {
              currentRoomRef.current = null;
              setPairingError(String(msg.message ?? 'Error al vincular sala.'));
            }
          } else if (type === 'peer:status' && currentRoomRef.current?.role === 'camera') {
            wsRemoteCountRef.current = Number(msg.remoteCount ?? 0);
            setCameraOnline(Boolean(msg.cameraOnline));
            syncHostRemoteCount();
          } else {
            handlePacket(msg);
          }
        } catch {
          // Ignore malformed packets
        }
      };

      ws.onclose = () => {
        setWsOpen(false);
        if (intentionallyUnmountedRef.current) return;
        if (!didOpen && !p2pActiveRef.current && !relayJoinedRef.current) {
          if (pendingCreateRef.current) {
            pendingCreateRef.current = false;
            startZeroServerCameraHostRef.current();
            return;
          }
          if (currentRoomRef.current) {
            const { code, role: targetRole } = currentRoomRef.current;
            if (targetRole === 'camera') {
              startZeroServerCameraHostRef.current(code);
            } else {
              joinZeroServerRoomRef.current(code);
            }
            return;
          }
        }
        if (!buildWebSocketUrl()) return;
        if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = window.setTimeout(() => {
          connectSocket();
        }, 1600);
      };
    },
    [handlePacket, syncHostRemoteCount]
  );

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
      setWsOpen(false);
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
      destroyZeroServerTransports();
    };
  }, [connectSocket, destroyZeroServerTransports]);

  const sendRaw = useCallback((payload: Record<string, unknown>): boolean => {
    let sent = false;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      sent = true;
    }

    let p2pSent = false;
    if (p2pRemoteConnRef.current?.open) {
      p2pRemoteConnRef.current.send(payload);
      p2pSent = true;
      sent = true;
    }
    for (const conn of p2pHostConnsRef.current) {
      if (conn.open) {
        conn.send(payload);
        p2pSent = true;
        sent = true;
      }
    }

    const room = currentRoomRef.current;
    if (room && relayClientRef.current?.isOpen()) {
      if (room.role === 'camera' && relayRemotesRef.current.size > 0) {
        const type = payload.type;
        if (type === 'camera:frame') {
          const now = Date.now();
          if (now - lastRelayFrameSentAtRef.current >= 420) {
            lastRelayFrameSentAtRef.current = now;
            relayClientRef.current.publish(roomC2RTopic(room.code), payload);
            sent = true;
          }
        } else {
          relayClientRef.current.publish(roomC2RTopic(room.code), payload);
          sent = true;
        }
      } else if (room.role === 'remote' && !p2pSent) {
        relayClientRef.current.publish(roomR2CTopic(room.code), payload);
        sent = true;
      }
    }

    return sent;
  }, []);

  const createCameraRoom = useCallback(() => {
    setPairingError(null);
    const hasWsServer = Boolean(buildWebSocketUrl());
    if (!hasWsServer) {
      startZeroServerCameraHost();
      return;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:create' }));
    } else {
      pendingCreateRef.current = true;
      connectSocket();
    }
  }, [connectSocket, startZeroServerCameraHost]);

  const joinRoom = useCallback(
    (code: string, targetRole: 'camera' | 'remote') => {
      const clean = normalizeRoomCode(code);
      if (!clean) {
        setPairingError('Código inválido. Ingresa 6 dígitos.');
        return;
      }
      setPairingError(null);
      pendingCreateRef.current = false;
      currentRoomRef.current = { code: clean, role: targetRole };

      const hasWsServer = Boolean(buildWebSocketUrl());
      if (!hasWsServer) {
        if (targetRole === 'camera') {
          startZeroServerCameraHost(clean);
        } else {
          joinZeroServerRoom(clean);
        }
        return;
      }

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'room:join', roomCode: clean, role: targetRole }));
      } else {
        connectSocket();
      }
    },
    [connectSocket, joinZeroServerRoom, startZeroServerCameraHost]
  );

  const leaveRoom = useCallback(() => {
    const prev = currentRoomRef.current;
    if (prev?.role === 'remote' && relayClientRef.current?.isOpen()) {
      relayClientRef.current.publish(roomR2CTopic(prev.code), {
        type: 'relay:bye',
        clientId: relayClientIdRef.current,
      });
    }
    pendingCreateRef.current = false;
    currentRoomRef.current = null;
    wsRemoteCountRef.current = 0;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:leave' }));
    }
    destroyZeroServerTransports();
    setRoomCode(null);
    setRole('solo');
    setRemoteCount(0);
    setCameraOnline(false);
    setRemoteFrame(null);
    setPairingError(null);
  }, [destroyZeroServerTransports]);

  const sendFrame = useCallback(
    (frame: string, settings: CameraSettings, sceneSource: string) => {
      latestFrameRef.current = frame;
      latestCameraSettingsRef.current = settings;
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
      latestCameraSettingsRef.current = { ...latestCameraSettingsRef.current, ...settings };
      sendRaw({ type: 'camera:settings', settings });
    },
    [sendRaw]
  );

  const triggerRemoteShutter = useCallback(
    (timerSeconds?: number) => {
      return sendRaw({
        type: 'remote:shutter',
        timerSeconds,
        seq: Date.now(),
      });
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

  const wsConnected = wsOpen || p2pActive || relayActive;

  return {
    serverUrl,
    isBundledApk,
    needsServerUrl,
    wsConnected,
    p2pActive,
    p2pConnecting,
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
