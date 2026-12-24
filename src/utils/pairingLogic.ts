import type { CameraSettings } from './cameraMath.ts';
import { DEFAULT_CAMERA_SETTINGS } from './cameraMath.ts';

export type DeviceRole = 'solo' | 'camera' | 'remote';

export interface PairingQuery {
  roomCode: string | null;
  role: DeviceRole | null;
  autostart: boolean;
}

export function generateRoomCode(randomFn: () => number = Math.random): string {
  const num = Math.floor(100000 + randomFn() * 900000);
  return String(Math.min(999999, Math.max(100000, num)));
}

export function normalizeRoomCode(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  if (digits.length !== 6) return null;
  return digits;
}

export function extractRoomCodeFromScan(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const url = new URL(trimmed);
      const pair = url.searchParams.get('pair');
      if (pair) return normalizeRoomCode(pair);
    }
  } catch {
    // Fall through to raw digit extraction
  }
  return normalizeRoomCode(trimmed);
}

export function buildP2PCameraPeerId(roomCode: string): string {
  const clean = normalizeRoomCode(roomCode) ?? roomCode.replace(/\W/g, '');
  return `optica-dual-cam-v1-${clean}`;
}

export function buildRemoteJoinUrl(origin: string, roomCode: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const code = normalizeRoomCode(roomCode) ?? roomCode;
  return `${cleanOrigin}/?pair=${encodeURIComponent(code)}&role=remote`;
}

export function parsePairingQuery(search: string): PairingQuery {
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const pairRaw = params.get('pair');
  const roleRaw = params.get('role');
  const autostart = params.get('autostart') === '1';

  const roomCode = pairRaw ? normalizeRoomCode(pairRaw) : null;
  const role: DeviceRole | null =
    roleRaw === 'remote' || roleRaw === 'camera' || roleRaw === 'solo' ? roleRaw : null;

  return { roomCode, role, autostart };
}

export interface RoomState<TClient = string> {
  code: string;
  createdAt: number;
  lastActiveAt: number;
  cameraClient: TClient | null;
  remoteClients: Set<TClient>;
  settings: CameraSettings;
  lastFrameDataUrl: string | null;
}

export class RoomRegistry<TClient = string> {
  private rooms = new Map<string, RoomState<TClient>>();

  createRoom(cameraClient: TClient, now = Date.now(), randomFn = Math.random): RoomState<TClient> {
    let code = generateRoomCode(randomFn);
    let attempts = 0;
    while (this.rooms.has(code) && attempts < 10) {
      code = generateRoomCode(randomFn);
      attempts += 1;
    }
    const room: RoomState<TClient> = {
      code,
      createdAt: now,
      lastActiveAt: now,
      cameraClient,
      remoteClients: new Set(),
      settings: { ...DEFAULT_CAMERA_SETTINGS },
      lastFrameDataUrl: null,
    };
    this.rooms.set(code, room);
    return room;
  }

  getRoom(code: string): RoomState<TClient> | undefined {
    const normalized = normalizeRoomCode(code);
    if (!normalized) return undefined;
    return this.rooms.get(normalized);
  }

  joinRoom(
    code: string,
    client: TClient,
    role: 'camera' | 'remote',
    now = Date.now()
  ): { ok: true; room: RoomState<TClient> } | { ok: false; reason: string } {
    const room = this.getRoom(code);
    if (!room) {
      return { ok: false, reason: 'Sala no encontrada o expirada.' };
    }
    room.lastActiveAt = now;
    if (role === 'camera') {
      room.cameraClient = client;
    } else {
      room.remoteClients.add(client);
    }
    return { ok: true, room };
  }

  leaveClient(client: TClient): Array<{ room: RoomState<TClient>; wasCamera: boolean }> {
    const affected: Array<{ room: RoomState<TClient>; wasCamera: boolean }> = [];
    for (const [code, room] of this.rooms.entries()) {
      let changed = false;
      let wasCamera = false;
      if (room.cameraClient === client) {
        room.cameraClient = null;
        wasCamera = true;
        changed = true;
      }
      if (room.remoteClients.delete(client)) {
        changed = true;
      }
      if (changed) {
        affected.push({ room, wasCamera });
        if (!room.cameraClient && room.remoteClients.size === 0) {
          this.rooms.delete(code);
        }
      }
    }
    return affected;
  }

  updateSettings(code: string, partial: Partial<CameraSettings>, now = Date.now()): CameraSettings | null {
    const room = this.getRoom(code);
    if (!room) return null;
    room.settings = { ...room.settings, ...partial };
    room.lastActiveAt = now;
    return room.settings;
  }

  pruneExpired(now = Date.now(), maxIdleMs = 1000 * 60 * 60): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.lastActiveAt > maxIdleMs && !room.cameraClient && room.remoteClients.size === 0) {
        this.rooms.delete(code);
        removed += 1;
      }
    }
    return removed;
  }

  size(): number {
    return this.rooms.size;
  }
}
