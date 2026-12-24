import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import {
  clampAdjustments,
  type CameraSettings,
  type OpticalAdjustments,
} from './src/utils/cameraMath.ts';
import { clampEnhanceRecipe, type EnhanceRecipe } from './src/utils/computationalPhoto.ts';
import { RoomRegistry, normalizeRoomCode } from './src/utils/pairingLogic.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function parseDataUrl(input: string): { mimeType: string; base64: string } | null {
  if (!input) return null;
  const match = input.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], base64: match[2] };
  }
  return { mimeType: 'image/jpeg', base64: input };
}

interface WsMeta {
  id: string;
  role: 'camera' | 'remote' | null;
  roomCode: string | null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const registry = new RoomRegistry<WebSocket>();
  const clientMeta = new WeakMap<WebSocket, WsMeta>();

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  function sendJson(ws: WebSocket | null | undefined, payload: unknown) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  wss.on('connection', (ws) => {
    const id = Math.random().toString(36).slice(2, 10);
    clientMeta.set(ws, { id, role: null, roomCode: null });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        const type = typeof msg.type === 'string' ? msg.type : '';
        const meta = clientMeta.get(ws);
        if (!meta) return;

        if (type === 'room:create') {
          registry.leaveClient(ws);
          const room = registry.createRoom(ws);
          meta.role = 'camera';
          meta.roomCode = room.code;
          sendJson(ws, {
            type: 'room:created',
            roomCode: room.code,
            settings: room.settings,
            remoteCount: room.remoteClients.size,
          });
          return;
        }

        if (type === 'room:join') {
          const code = normalizeRoomCode(String(msg.roomCode ?? ''));
          const role = msg.role === 'camera' ? 'camera' : 'remote';
          if (!code) {
            sendJson(ws, { type: 'room:error', message: 'Código inválido. Ingresa 6 dígitos.' });
            return;
          }
          registry.leaveClient(ws);
          const result = registry.joinRoom(code, ws, role);
          if (!result.ok) {
            sendJson(ws, { type: 'room:error', message: result.reason });
            return;
          }
          meta.role = role;
          meta.roomCode = code;
          const { room } = result;

          sendJson(ws, {
            type: 'room:joined',
            roomCode: room.code,
            role,
            settings: room.settings,
            cameraOnline: Boolean(room.cameraClient && room.cameraClient.readyState === WebSocket.OPEN),
            remoteCount: room.remoteClients.size,
            lastFrame: room.lastFrameDataUrl,
          });

          if (role === 'remote' && room.cameraClient) {
            sendJson(room.cameraClient, {
              type: 'peer:status',
              remoteCount: room.remoteClients.size,
              cameraOnline: true,
            });
          } else if (role === 'camera') {
            for (const remote of room.remoteClients) {
              sendJson(remote, {
                type: 'peer:status',
                remoteCount: room.remoteClients.size,
                cameraOnline: true,
              });
            }
          }
          return;
        }

        if (type === 'room:leave') {
          const affected = registry.leaveClient(ws);
          meta.role = null;
          meta.roomCode = null;
          for (const { room, wasCamera } of affected) {
            if (wasCamera) {
              for (const remote of room.remoteClients) {
                sendJson(remote, {
                  type: 'peer:status',
                  cameraOnline: false,
                  remoteCount: room.remoteClients.size,
                });
              }
            } else if (room.cameraClient) {
              sendJson(room.cameraClient, {
                type: 'peer:status',
                cameraOnline: true,
                remoteCount: room.remoteClients.size,
              });
            }
          }
          sendJson(ws, { type: 'room:left' });
          return;
        }

        const roomCode = meta.roomCode;
        if (!roomCode) return;
        const room = registry.getRoom(roomCode);
        if (!room) return;

        if (type === 'camera:frame' && meta.role === 'camera') {
          const frame = typeof msg.frame === 'string' ? msg.frame : null;
          if (frame) {
            room.lastFrameDataUrl = frame;
            room.lastActiveAt = Date.now();
            for (const remote of room.remoteClients) {
              sendJson(remote, {
                type: 'camera:frame',
                frame,
                settings: msg.settings ?? room.settings,
                sceneSource: msg.sceneSource ?? 'camera',
              });
            }
          }
          return;
        }

        if (type === 'camera:captured' && meta.role === 'camera') {
          const photoDataUrl = typeof msg.photoDataUrl === 'string' ? msg.photoDataUrl : null;
          if (photoDataUrl) {
            for (const remote of room.remoteClients) {
              sendJson(remote, {
                type: 'camera:captured',
                photoDataUrl,
                presetId: msg.presetId,
                width: typeof msg.width === 'number' ? msg.width : undefined,
                height: typeof msg.height === 'number' ? msg.height : undefined,
                timestamp: msg.timestamp ?? Date.now(),
              });
            }
          }
          return;
        }

        if (type === 'camera:countdown' && meta.role === 'camera') {
          for (const remote of room.remoteClients) {
            sendJson(remote, {
              type: 'camera:countdown',
              secondsLeft: msg.secondsLeft,
            });
          }
          return;
        }

        if (type === 'remote:shutter' && meta.role === 'remote') {
          const delivered = Boolean(
            room.cameraClient && room.cameraClient.readyState === WebSocket.OPEN
          );
          if (delivered) {
            sendJson(room.cameraClient, {
              type: 'remote:shutter',
              timerSeconds: typeof msg.timerSeconds === 'number' ? msg.timerSeconds : undefined,
            });
          }
          sendJson(ws, {
            type: 'remote:shutter:ack',
            ok: delivered,
            timestamp: Date.now(),
          });
          return;
        }

        if (type === 'remote:settings' && meta.role === 'remote') {
          const partial = (msg.settings ?? {}) as Partial<CameraSettings>;
          const updated = registry.updateSettings(room.code, partial);
          if (updated && room.cameraClient) {
            sendJson(room.cameraClient, {
              type: 'remote:settings',
              settings: partial,
            });
          }
          return;
        }

        if (type === 'remote:action' && meta.role === 'remote') {
          if (room.cameraClient) {
            sendJson(room.cameraClient, {
              type: 'remote:action',
              action: msg.action,
            });
          }
          return;
        }

        if (type === 'camera:settings' && meta.role === 'camera') {
          const partial = (msg.settings ?? {}) as Partial<CameraSettings>;
          const updated = registry.updateSettings(room.code, partial);
          if (updated) {
            for (const remote of room.remoteClients) {
              sendJson(remote, {
                type: 'camera:settings',
                settings: updated,
              });
            }
          }
          return;
        }

        if (type === 'webrtc:signal') {
          if (meta.role === 'camera') {
            for (const remote of room.remoteClients) {
              sendJson(remote, { type: 'webrtc:signal', from: 'camera', signal: msg.signal });
            }
          } else if (meta.role === 'remote' && room.cameraClient) {
            sendJson(room.cameraClient, { type: 'webrtc:signal', from: 'remote', signal: msg.signal });
          }
        }
      } catch {
        // Ignore malformed socket frames
      }
    });

    ws.on('close', () => {
      const affected = registry.leaveClient(ws);
      for (const { room, wasCamera } of affected) {
        if (wasCamera) {
          for (const remote of room.remoteClients) {
            sendJson(remote, {
              type: 'peer:status',
              cameraOnline: false,
              remoteCount: room.remoteClients.size,
            });
          }
        } else if (room.cameraClient) {
          sendJson(room.cameraClient, {
            type: 'peer:status',
            cameraOnline: true,
            remoteCount: room.remoteClients.size,
          });
        }
      }
    });
  });

  setInterval(() => {
    registry.pruneExpired();
  }, 1000 * 60 * 10);

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: registry.size() });
  });

  // App version & optional GitHub Releases APK updater endpoint (cached 5 min)
  let releaseCache: {
    expiresAt: number;
    payload: {
      version: string;
      apkUrl: string | null;
      releaseUrl: string | null;
      notes: string | null;
      publishedAt: string | null;
    };
  } | null = null;

  app.get('/api/app/version', async (_req, res) => {
    let pkgVersion = '1.0.0';
    try {
      const pkgRaw = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');
      const pkg = JSON.parse(pkgRaw) as { version?: string };
      if (pkg.version) pkgVersion = pkg.version;
    } catch {
      // Fallback to 1.0.0 if unreadable
    }

    const githubRepo = (process.env.GITHUB_REPO || '').trim().replace(/^\/+|\/+$/g, '');
    if (!githubRepo || !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(githubRepo)) {
      res.json({
        version: pkgVersion,
        apkUrl: null,
        releaseUrl: null,
        notes: null,
        publishedAt: null,
      });
      return;
    }

    if (releaseCache && releaseCache.expiresAt > Date.now()) {
      res.json(releaseCache.payload);
      return;
    }

    try {
      const ghResp = await fetch(`https://api.github.com/repos/${githubRepo}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'OpticaDual-Updater',
        },
      });
      if (!ghResp.ok) {
        res.json({
          version: pkgVersion,
          apkUrl: null,
          releaseUrl: null,
          notes: null,
          publishedAt: null,
        });
        return;
      }
      const ghData = (await ghResp.json()) as {
        tag_name?: string;
        html_url?: string;
        body?: string;
        published_at?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const apkAsset = ghData.assets?.find((a) => (a.name ?? '').toLowerCase().endsWith('.apk'));
      const payload = {
        version: (ghData.tag_name || pkgVersion).replace(/^v/i, ''),
        apkUrl: apkAsset?.browser_download_url ?? null,
        releaseUrl: ghData.html_url ?? null,
        notes: ghData.body ? ghData.body.slice(0, 220) : null,
        publishedAt: ghData.published_at ?? null,
      };
      releaseCache = {
        expiresAt: Date.now() + 5 * 60 * 1000,
        payload,
      };
      res.json(payload);
    } catch {
      res.json({
        version: pkgVersion,
        apkUrl: null,
        releaseUrl: null,
        notes: null,
        publishedAt: null,
      });
    }
  });

  // AI Live Scene Coach & iPhone-Grade Photonic Parameter Advisor
  app.post('/api/ai/analyze', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'La clave de Gemini no está configurada en el servidor. Configura GEMINI_API_KEY para activar el director de fotografía IA.',
      });
      return;
    }

    const { imageDataUrl } = req.body as { imageDataUrl?: string };
    const parsed = parseDataUrl(imageDataUrl ?? '');
    if (!parsed) {
      res.status(400).json({ error: 'Se requiere una imagen válida del visor para analizar.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Eres un fotógrafo profesional conciso. Analiza la escena de la cámara y entrega un consejo práctico en español (máximo 18 palabras) más ajustes sutiles y naturales de color y exposición que respeten la calidad real de la foto sin sobreprocesarla.',
        input: [
          {
            type: 'image',
            mime_type: parsed.mimeType,
            data: parsed.base64,
          },
          {
            type: 'text',
            text: 'Evalúa luz, contraste y encuadre. Recomienda el mejor estilo y ajustes sutiles (exposure, contrast, saturation, warmth, highlights, shadows, vignette).',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              sceneType: {
                type: 'string',
                description: 'Tipo de escena en 2-4 palabras en español.',
              },
              lightingNote: {
                type: 'string',
                description: 'Nota breve de luz en 3-5 palabras.',
              },
              coachingTip: {
                type: 'string',
                description: 'Consejo práctico de encuadre o luz en español (máximo 18 palabras).',
              },
              recommendedPresetId: {
                type: 'string',
                enum: ['original', 'natural', 'vivid_pop', 'warm_film', 'cool_clean', 'mono_classic'],
              },
              adjustments: {
                type: 'object',
                properties: {
                  exposure: { type: 'number' },
                  contrast: { type: 'number' },
                  saturation: { type: 'number' },
                  warmth: { type: 'number' },
                  highlights: { type: 'number' },
                  shadows: { type: 'number' },
                  vignette: { type: 'number' },
                },
                required: [
                  'exposure',
                  'contrast',
                  'saturation',
                  'warmth',
                  'highlights',
                  'shadows',
                  'vignette',
                ],
              },
            },
            required: [
              'sceneType',
              'lightingNote',
              'coachingTip',
              'recommendedPresetId',
              'adjustments',
            ],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: 'La IA no devolvió un análisis legible.' });
        return;
      }

      const data = JSON.parse(rawJson) as {
        sceneType: string;
        lightingNote: string;
        coachingTip: string;
        recommendedPresetId: string;
        adjustments: Partial<OpticalAdjustments>;
      };

      res.json({
        sceneType: data.sceneType,
        lightingNote: data.lightingNote,
        coachingTip: data.coachingTip,
        recommendedPresetId: data.recommendedPresetId,
        adjustments: clampAdjustments(data.adjustments),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al consultar el servicio de IA.';
      res.status(500).json({ error: message });
    }
  });

  // AI Post-Capture Real Computational Photography Recipe (free-tier gemini-helium)
  app.post('/api/ai/enhance', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Configura GEMINI_API_KEY en el servidor para habilitar el análisis IA de cada foto.',
      });
      return;
    }

    const { imageDataUrl, styleGoal } = req.body as {
      imageDataUrl?: string;
      styleGoal?: string;
    };
    const parsed = parseDataUrl(imageDataUrl ?? '');
    if (!parsed) {
      res.status(400).json({ error: 'Imagen inválida para revelado IA.' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'Eres un ingeniero de fotografía computacional profesional. Analiza esta foto real (sombras, contraluz, altas luces quemadas, ruido nocturno, balance de blancos, piel y nitidez) y devuelve una receta precisa de revelado HDR para que se vea notablemente más limpia, nítida, equilibrada y profesional — nunca plástica ni exagerada.',
        input: [
          {
            type: 'image',
            mime_type: parsed.mimeType,
            data: parsed.base64,
          },
          {
            type: 'text',
            text: `Calcula la mejor receta real de mejora (shadowLift 0..1, highlightRecover 0..1, autoLevels 0..1, contrast 0..1, localHdr 0..1, autoWb 0..1, warmth -30..30, vibrance 0..1, clarity 0..1, denoise 0..1, vignette 0..0.4) para objetivo: ${styleGoal || 'Smart HDR equilibrado y nítido'}.`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: {
                type: 'string',
                description: 'Diagnóstico breve en español de qué se corrigió en la foto (máximo 20 palabras).',
              },
              recipe: {
                type: 'object',
                properties: {
                  shadowLift: { type: 'number' },
                  highlightRecover: { type: 'number' },
                  autoLevels: { type: 'number' },
                  contrast: { type: 'number' },
                  localHdr: { type: 'number' },
                  autoWb: { type: 'number' },
                  warmth: { type: 'number' },
                  vibrance: { type: 'number' },
                  clarity: { type: 'number' },
                  denoise: { type: 'number' },
                  vignette: { type: 'number' },
                },
                required: [
                  'shadowLift',
                  'highlightRecover',
                  'autoLevels',
                  'contrast',
                  'localHdr',
                  'autoWb',
                  'warmth',
                  'vibrance',
                  'clarity',
                  'denoise',
                  'vignette',
                ],
              },
            },
            required: ['summary', 'recipe'],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: 'No se pudo generar la receta de mejora.' });
        return;
      }

      const data = JSON.parse(rawJson) as {
        summary: string;
        recipe: Partial<EnhanceRecipe>;
      };

      res.json({
        summary: data.summary,
        recipe: clampEnhanceRecipe(data.recipe),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error en análisis IA.';
      res.status(500).json({ error: message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server, path: '/__vite_hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Óptica Dual server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
