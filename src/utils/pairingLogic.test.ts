import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildP2PCameraPeerId,
  buildRemoteJoinUrl,
  extractRoomCodeFromScan,
  generateRoomCode,
  normalizeRoomCode,
  parsePairingQuery,
  RoomRegistry,
} from './pairingLogic.ts';

test('generateRoomCode and normalizeRoomCode handle 6-digit codes', () => {
  const code = generateRoomCode(() => 0.5);
  assert.equal(code.length, 6);
  assert.equal(normalizeRoomCode(' 482-910 '), '482910');
  assert.equal(normalizeRoomCode('12345'), null);
});

test('buildRemoteJoinUrl, extractRoomCodeFromScan, and buildP2PCameraPeerId work cleanly', () => {
  const url = buildRemoteJoinUrl('https://optica.example.com/', '482910');
  assert.equal(url, 'https://optica.example.com/?pair=482910&role=remote');
  assert.equal(extractRoomCodeFromScan(url), '482910');
  assert.equal(extractRoomCodeFromScan('482910'), '482910');
  assert.equal(buildP2PCameraPeerId('482910'), 'optica-dual-cam-v1-482910');

  const parsed = parsePairingQuery('?pair=482910&role=remote&autostart=1');
  assert.equal(parsed.roomCode, '482910');
  assert.equal(parsed.role, 'remote');
  assert.equal(parsed.autostart, true);
});

test('RoomRegistry manages camera, remote peers, settings, and cleanup', () => {
  const registry = new RoomRegistry<string>();
  const room = registry.createRoom('cam-1', 1000, () => 0.123456);
  assert.equal(room.cameraClient, 'cam-1');
  assert.equal(room.remoteClients.size, 0);

  const joined = registry.joinRoom(room.code, 'rem-1', 'remote', 2000);
  assert.equal(joined.ok, true);
  assert.equal(room.remoteClients.size, 1);

  const badJoin = registry.joinRoom('000000', 'rem-2', 'remote', 2000);
  assert.equal(badJoin.ok, false);

  const updated = registry.updateSettings(room.code, { zoom: 2.5 }, 3000);
  assert.equal(updated?.zoom, 2.5);

  registry.leaveClient('rem-1');
  assert.equal(room.remoteClients.size, 0);
  assert.equal(registry.size(), 1);

  registry.leaveClient('cam-1');
  assert.equal(registry.size(), 0);
});
