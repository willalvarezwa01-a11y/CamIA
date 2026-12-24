import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWebSocketUrl, isPreviewAuthUrl, normalizeServerUrl } from './serverUrl.ts';

test('normalizeServerUrl accepts HTTPS/bare domains and rejects empty or bare localhost', () => {
  assert.equal(normalizeServerUrl('https://mi-camara.run.app/'), 'https://mi-camara.run.app');
  assert.equal(normalizeServerUrl('mi-camara.run.app'), 'https://mi-camara.run.app');
  assert.equal(normalizeServerUrl('http://192.168.1.25:3000/'), 'http://192.168.1.25:3000');
  assert.equal(normalizeServerUrl('https://localhost'), null);
  assert.equal(normalizeServerUrl(''), null);
});

test('buildWebSocketUrl converts HTTPS/HTTP origins cleanly to wss:// and ws://', () => {
  assert.equal(buildWebSocketUrl('https://mi-camara.run.app'), 'wss://mi-camara.run.app/ws');
  assert.equal(buildWebSocketUrl('http://192.168.1.25:3000'), 'ws://192.168.1.25:3000/ws');
});

test('isPreviewAuthUrl detects auth-gated AI Studio preview and dev links', () => {
  assert.equal(
    isPreviewAuthUrl('https://ais-pre-naxrhomtk6zpgo3abt6nkm-800205625901.us-west2.run.app/'),
    true
  );
  assert.equal(
    isPreviewAuthUrl('https://ais-dev-naxrhomtk6zpgo3abt6nkm-800205625901.us-west2.run.app'),
    true
  );
  assert.equal(isPreviewAuthUrl('https://optica-dual.mi-dominio.app'), false);
});
