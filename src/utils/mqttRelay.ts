/**
 * Lightweight MQTT 3.1.1 over WebSocket client (zero external dependencies).
 * Provides an automatic, zero-server TLS (wss:// port 443) pairing & signaling
 * relay fallback so two Android APKs or web browsers can connect even across
 * strict 4G/5G CGNAT carriers where STUN-only WebRTC P2P cannot punch through.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const DEFAULT_RELAY_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

const MAX_RELAY_CHUNK_CHARS = 36_000;

export function encodeRemainingLength(length: number): Uint8Array<ArrayBuffer> {
  const bytes: number[] = [];
  let x = Math.max(0, Math.floor(length));
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encodedByte |= 0x80;
    bytes.push(encodedByte);
  } while (x > 0);
  return new Uint8Array(bytes);
}

export function decodeRemainingLength(
  buf: Uint8Array,
  offset: number
): { value: number; bytes: number } | null {
  let multiplier = 1;
  let value = 0;
  let idx = offset;
  let count = 0;
  while (idx < buf.length) {
    const encodedByte = buf[idx];
    value += (encodedByte & 0x7f) * multiplier;
    count += 1;
    idx += 1;
    if ((encodedByte & 0x80) === 0) {
      return { value, bytes: count };
    }
    multiplier *= 128;
    if (count >= 4) {
      throw new Error('Malformed MQTT remaining length');
    }
  }
  return null;
}

export function encodeMqttString(value: string): Uint8Array<ArrayBuffer> {
  const utf8 = textEncoder.encode(value);
  const out = new Uint8Array(2 + utf8.length);
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

export function concatUint8Arrays(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function buildConnectPacket(clientId: string, keepAliveSec = 25): Uint8Array<ArrayBuffer> {
  // Variable header: Protocol Name "MQTT" (0x00 0x04 M Q T T), Level 4, Clean Session (0x02), KeepAlive
  const variableHeader = new Uint8Array([
    0x00,
    0x04,
    0x4d,
    0x51,
    0x54,
    0x54,
    0x04,
    0x02,
    (keepAliveSec >> 8) & 0xff,
    keepAliveSec & 0xff,
  ]);
  const payload = encodeMqttString(clientId);
  const remaining = encodeRemainingLength(variableHeader.length + payload.length);
  return concatUint8Arrays([new Uint8Array([0x10]), remaining, variableHeader, payload]);
}

export function buildSubscribePacket(packetId: number, topic: string): Uint8Array<ArrayBuffer> {
  const variableHeader = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const topicBytes = encodeMqttString(topic);
  const qosByte = new Uint8Array([0x00]); // QoS 0
  const remaining = encodeRemainingLength(
    variableHeader.length + topicBytes.length + qosByte.length
  );
  return concatUint8Arrays([new Uint8Array([0x82]), remaining, variableHeader, topicBytes, qosByte]);
}

export function buildPublishPacket(
  topic: string,
  payload: Uint8Array | string
): Uint8Array<ArrayBuffer> {
  const topicBytes = encodeMqttString(topic);
  const payloadBytes = typeof payload === 'string' ? textEncoder.encode(payload) : payload;
  const remaining = encodeRemainingLength(topicBytes.length + payloadBytes.length);
  return concatUint8Arrays([new Uint8Array([0x30]), remaining, topicBytes, payloadBytes]);
}

export function buildPingReqPacket(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([0xc0, 0x00]);
}

export function buildDisconnectPacket(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([0xe0, 0x00]);
}

export interface ParsedMqttPacket {
  packetType: number;
  topic?: string;
  payload: Uint8Array;
}

export function parseMqttPackets(buffer: Uint8Array): {
  packets: ParsedMqttPacket[];
  rest: Uint8Array<ArrayBuffer>;
} {
  const packets: ParsedMqttPacket[] = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const header = buffer[offset];
    const packetType = (header >> 4) & 0x0f;
    const decodedLen = decodeRemainingLength(buffer, offset + 1);
    if (!decodedLen) break;

    const frameStart = offset + 1 + decodedLen.bytes;
    const frameEnd = frameStart + decodedLen.value;
    if (frameEnd > buffer.length) break;

    const body = buffer.subarray(frameStart, frameEnd);

    if (packetType === 3) {
      // PUBLISH (QoS 0 has no packet identifier)
      if (body.length >= 2) {
        const topicLen = (body[0] << 8) | body[1];
        const topicEnd = 2 + topicLen;
        if (topicEnd <= body.length) {
          const topic = textDecoder.decode(body.subarray(2, topicEnd));
          const qos = (header >> 1) & 0x03;
          const payloadStart = qos > 0 ? topicEnd + 2 : topicEnd;
          const payload = body.subarray(Math.min(payloadStart, body.length));
          packets.push({ packetType, topic, payload });
        }
      }
    } else {
      packets.push({ packetType, payload: body });
    }

    offset = frameEnd;
  }

  return {
    packets,
    rest: new Uint8Array(buffer.subarray(offset)),
  };
}

export function encodeRelayPayloads(message: unknown, msgIdPrefix: string): string[] {
  const json = JSON.stringify(message);
  if (json.length <= MAX_RELAY_CHUNK_CHARS) {
    return [json];
  }
  const total = Math.ceil(json.length / MAX_RELAY_CHUNK_CHARS);
  const chunks: string[] = [];
  for (let idx = 0; idx < total; idx += 1) {
    chunks.push(
      JSON.stringify({
        __relayChunk: true,
        id: msgIdPrefix,
        idx,
        total,
        data: json.slice(idx * MAX_RELAY_CHUNK_CHARS, (idx + 1) * MAX_RELAY_CHUNK_CHARS),
      })
    );
  }
  return chunks;
}

export class RelayChunkAssembler {
  private pending = new Map<string, { total: number; parts: (string | undefined)[]; createdAt: number }>();

  accept(rawJson: string): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') return null;

      if (parsed.__relayChunk !== true) {
        return parsed;
      }

      const id = typeof parsed.id === 'string' ? parsed.id : '';
      const idx = typeof parsed.idx === 'number' ? parsed.idx : -1;
      const total = typeof parsed.total === 'number' ? parsed.total : 0;
      const data = typeof parsed.data === 'string' ? parsed.data : '';
      if (!id || idx < 0 || total <= 0 || idx >= total) return null;

      // Prune stale incomplete chunks (>15s)
      const now = Date.now();
      for (const [k, entry] of this.pending.entries()) {
        if (now - entry.createdAt > 15_000) this.pending.delete(k);
      }

      let bucket = this.pending.get(id);
      if (!bucket || bucket.total !== total) {
        bucket = { total, parts: new Array<string | undefined>(total).fill(undefined), createdAt: now };
        this.pending.set(id, bucket);
      }
      bucket.parts[idx] = data;

      if (bucket.parts.every((part) => typeof part === 'string')) {
        this.pending.delete(id);
        const full = JSON.parse((bucket.parts as string[]).join('')) as Record<string, unknown>;
        return full && typeof full === 'object' ? full : null;
      }
      return null;
    } catch {
      return null;
    }
  }
}

export interface MqttRelayClientOptions {
  subscribeTopic: string;
  onReady: () => void;
  onMessage: (msg: Record<string, unknown>) => void;
  onError?: () => void;
}

export class MqttRelayClient {
  private ws: WebSocket | null = null;
  private closed = false;
  private ready = false;
  private rxBuffer: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private pingTimer: number | null = null;
  private msgSeq = 0;
  private brokerIndex = 0;
  private assembler = new RelayChunkAssembler();
  private readonly clientId: string;
  private readonly options: MqttRelayClientOptions;

  constructor(options: MqttRelayClientOptions) {
    this.options = options;
    const rand = Math.random().toString(36).slice(2, 8);
    this.clientId = `optica_${Date.now().toString(36)}_${rand}`;
    this.connectBroker();
  }

  private connectBroker() {
    if (this.closed) return;
    const url = DEFAULT_RELAY_BROKERS[this.brokerIndex];
    if (!url) {
      this.options.onError?.();
      return;
    }

    let ws: WebSocket;
    try {
      ws = new WebSocket(url, 'mqtt');
    } catch {
      this.brokerIndex += 1;
      this.connectBroker();
      return;
    }

    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    let connackSeen = false;

    const handshakeTimeout = window.setTimeout(() => {
      if (!connackSeen && this.ws === ws && !this.closed) {
        try {
          ws.close();
        } catch {
          // Ignore
        }
      }
    }, 3500);

    ws.onopen = () => {
      if (this.ws !== ws || this.closed) return;
      ws.send(buildConnectPacket(this.clientId, 20));
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws || this.closed) return;
      if (!(event.data instanceof ArrayBuffer)) return;
      const chunk = new Uint8Array(event.data);
      this.rxBuffer = concatUint8Arrays([this.rxBuffer, chunk]);

      const { packets, rest } = parseMqttPackets(this.rxBuffer);
      this.rxBuffer = rest;

      for (const pkt of packets) {
        if (pkt.packetType === 2) {
          // CONNACK
          connackSeen = true;
          window.clearTimeout(handshakeTimeout);
          if (pkt.payload.length >= 2 && pkt.payload[1] === 0) {
            ws.send(buildSubscribePacket(1, this.options.subscribeTopic));
          } else {
            ws.close();
          }
        } else if (pkt.packetType === 9) {
          // SUBACK
          if (!this.ready) {
            this.ready = true;
            this.startKeepAlive();
            this.options.onReady();
          }
        } else if (pkt.packetType === 3) {
          // PUBLISH
          const rawStr = textDecoder.decode(pkt.payload);
          const msg = this.assembler.accept(rawStr);
          if (msg) {
            this.options.onMessage(msg);
          }
        }
      }
    };

    ws.onerror = () => {
      // onclose handles failover cleanly
    };

    ws.onclose = () => {
      window.clearTimeout(handshakeTimeout);
      if (this.ws !== ws || this.closed) return;
      this.stopKeepAlive();
      if (!connackSeen) {
        this.brokerIndex += 1;
        if (this.brokerIndex < DEFAULT_RELAY_BROKERS.length) {
          this.rxBuffer = new Uint8Array(0);
          this.connectBroker();
          return;
        }
        this.options.onError?.();
      } else {
        // Reconnect seamlessly to same broker after unexpected drop
        this.ready = false;
        this.rxBuffer = new Uint8Array(0);
        window.setTimeout(() => this.connectBroker(), 900);
      }
    };
  }

  private startKeepAlive() {
    this.stopKeepAlive();
    this.pingTimer = window.setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(buildPingReqPacket());
      }
    }, 15_000);
  }

  private stopKeepAlive() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  isOpen(): boolean {
    return !this.closed && this.ready && this.ws?.readyState === WebSocket.OPEN;
  }

  publish(topic: string, message: unknown): boolean {
    if (!this.isOpen() || !this.ws) return false;
    this.msgSeq += 1;
    const prefix = `${this.clientId}_${this.msgSeq}`;
    const chunks = encodeRelayPayloads(message, prefix);
    for (const chunk of chunks) {
      this.ws.send(buildPublishPacket(topic, chunk));
    }
    return true;
  }

  close() {
    this.closed = true;
    this.ready = false;
    this.stopKeepAlive();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(buildDisconnectPacket());
        }
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }
}
