import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchVolumeShutterKey,
  shouldFireVolumeShutter,
  VOLUME_SHUTTER_DEBOUNCE_MS,
} from './volumeShutter.ts';

test('matchVolumeShutterKey recognizes volume up/down across browsers and Android keyCodes', () => {
  assert.equal(matchVolumeShutterKey({ key: 'AudioVolumeUp' }), 'up');
  assert.equal(matchVolumeShutterKey({ key: 'VolumeUp' }), 'up');
  assert.equal(matchVolumeShutterKey({ code: 'VolumeUp' }), 'up');
  assert.equal(matchVolumeShutterKey({ keyCode: 24 }), 'up');

  assert.equal(matchVolumeShutterKey({ key: 'AudioVolumeDown' }), 'down');
  assert.equal(matchVolumeShutterKey({ key: 'VolumeDown' }), 'down');
  assert.equal(matchVolumeShutterKey({ keyCode: 25 }), 'down');

  assert.equal(matchVolumeShutterKey({ key: 'Camera' }), 'camera');
  assert.equal(matchVolumeShutterKey({ keyCode: 27 }), 'camera');
});

test('matchVolumeShutterKey ignores repeats, modifier combos, typing inputs, and unrelated keys', () => {
  assert.equal(matchVolumeShutterKey({ key: 'AudioVolumeUp', repeat: true }), null);
  assert.equal(matchVolumeShutterKey({ key: 'AudioVolumeUp', ctrlKey: true }), null);
  assert.equal(matchVolumeShutterKey({ key: 'AudioVolumeUp', targetTagName: 'INPUT' }), null);
  assert.equal(matchVolumeShutterKey({ key: 'AudioVolumeDown', targetTagName: 'TEXTAREA' }), null);
  assert.equal(
    matchVolumeShutterKey({ key: 'AudioVolumeUp', targetIsContentEditable: true }),
    null
  );
  assert.equal(matchVolumeShutterKey({ key: 'a' }), null);
  assert.equal(matchVolumeShutterKey({ key: 'Enter' }), null);
});

test('shouldFireVolumeShutter debounces rapid physical bounces', () => {
  assert.equal(shouldFireVolumeShutter(0, 1000), true);
  assert.equal(shouldFireVolumeShutter(1000, 1000 + VOLUME_SHUTTER_DEBOUNCE_MS - 1), false);
  assert.equal(shouldFireVolumeShutter(1000, 1000 + VOLUME_SHUTTER_DEBOUNCE_MS), true);
});
