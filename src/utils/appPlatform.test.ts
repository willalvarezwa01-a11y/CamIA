import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSemver, detectNativeApp } from './appPlatform.ts';

test('detectNativeApp identifies Capacitor, APK user agent, TWA referrer, and preview flag', () => {
  assert.equal(detectNativeApp({ hasCapacitorNative: true }), true);
  assert.equal(detectNativeApp({ userAgent: 'Mozilla/5.0 OpticaDualAPK/1.0.0' }), true);
  assert.equal(detectNativeApp({ protocol: 'capacitor:' }), true);
  assert.equal(detectNativeApp({ referrer: 'android-app://com.opticadual.camera' }), true);
  assert.equal(detectNativeApp({ search: '?native=1' }), true);
});

test('detectNativeApp returns false on standard web browsers', () => {
  assert.equal(
    detectNativeApp({
      userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0',
      protocol: 'https:',
      referrer: 'https://example.com',
      search: '?autostart=1',
      hasCapacitorNative: false,
    }),
    false
  );
});

test('compareSemver accurately detects newer, equal, and older releases', () => {
  assert.equal(compareSemver('1.0.0', 'v1.0.1'), 1);
  assert.equal(compareSemver('1.0.0', '1.2.0'), 1);
  assert.equal(compareSemver('1.0.0', '2.0.0'), 1);
  assert.equal(compareSemver('1.0.0', 'v1.0.0'), 0);
  assert.equal(compareSemver('1.2.3', '1.1.9'), -1);
});
