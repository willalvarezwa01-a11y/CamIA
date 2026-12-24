import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConnectPacket,
  buildPublishPacket,
  buildSubscribePacket,
  concatUint8Arrays,
  decodeRemainingLength,
  encodeRelayPayloads,
  encodeRemainingLength,
  parseMqttPackets,
  RelayChunkAssembler,
} from './mqttRelay';

test('encodeRemainingLength and decodeRemainingLength round-trip multi-byte values', () => {
  for (const len of [0, 1, 127, 128, 16383, 16384, 65535]) {
    const encoded = encodeRemainingLength(len);
    const decoded = decodeRemainingLength(encoded, 0);
    assert.ok(decoded);
    assert.equal(decoded.value, len);
    assert.equal(decoded.bytes, encoded.length);
  }
});

test('MQTT packets encode cleanly and parse back even when split or coalesced across frames', () => {
  const pkt1 = buildPublishPacket('optica-dual/v1/123456/c2r', JSON.stringify({ type: 'ping', n: 1 }));
  const pkt2 = buildPublishPacket(
    'optica-dual/v1/123456/c2r',
    JSON.stringify({ type: 'cámara', ok: true })
  );
  const combined = concatUint8Arrays([pkt1, pkt2]);

  // Feed half a byte stream first, then the rest
  const splitAt = Math.floor(pkt1.length / 2);
  const firstPass = parseMqttPackets(combined.subarray(0, splitAt));
  assert.equal(firstPass.packets.length, 0);
  assert.equal(firstPass.rest.length, splitAt);

  const secondPass = parseMqttPackets(
    concatUint8Arrays([firstPass.rest, combined.subarray(splitAt)])
  );
  assert.equal(secondPass.packets.length, 2);
  assert.equal(secondPass.rest.length, 0);

  const decoded1 = JSON.parse(new TextDecoder().decode(secondPass.packets[0].payload));
  const decoded2 = JSON.parse(new TextDecoder().decode(secondPass.packets[1].payload));
  assert.equal(decoded1.n, 1);
  assert.equal(decoded2.type, 'cámara');
});

test('CONNECT and SUBSCRIBE control packets build valid MQTT 3.1.1 headers', () => {
  const conn = buildConnectPacket('optica_client_1');
  assert.equal(conn[0], 0x10);
  const sub = buildSubscribePacket(7, 'optica-dual/v1/654321/r2c');
  assert.equal(sub[0], 0x82);
});

test('RelayChunkAssembler reassembles large photo payloads across chunks', () => {
  const bigPhoto = 'data:image/jpeg;base64,' + 'A'.repeat(90_000);
  const payload = { type: 'camera:captured', photoDataUrl: bigPhoto, timestamp: 12345 };
  const chunks = encodeRelayPayloads(payload, 'msg1');
  assert.ok(chunks.length >= 2);

  const assembler = new RelayChunkAssembler();
  let assembled: Record<string, unknown> | null = null;
  for (const chunk of chunks) {
    assembled = assembler.accept(chunk);
  }
  assert.ok(assembled);
  assert.equal(assembled.type, 'camera:captured');
  assert.equal(assembled.photoDataUrl, bigPhoto);
  assert.equal(assembled.timestamp, 12345);
});
