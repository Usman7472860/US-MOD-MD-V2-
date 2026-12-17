import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { COMMAND_CATALOG, COMMAND_CATEGORIES } from './src/shared/commandCatalog.ts';
import type { PairingMethod } from './src/shared/types.ts';
import { waManager } from './server/waManager.ts';
import { fetchAllMedia, searchYouTubeSong } from './server/downloader.ts';
import { createProjectZipBuffer } from './server/zipBuilder.ts';

// Prioritize Bot-Hosting.net / Pterodactyl SERVER_PORT first, then PORT, then local 3000
const PORT = Number(process.env.SERVER_PORT) || Number(process.env.PORT) || 3000;
const app = express();

app.set('trust proxy', 1);
app.use(express.json({ limit: '512kb' }));

// Lightweight in-memory rate limiters
const rateBuckets = new Map<string, number[]>();
function checkRateLimit(bucketKey: string, maxPerMin: number): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const recent = (rateBuckets.get(bucketKey) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxPerMin) return false;
  recent.push(now);
  rateBuckets.set(bucketKey, recent);
  return true;
}

// ==================== API ROUTES ====================

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'US MOD MD V2 Multi-Session WhatsApp Bot',
    ...waManager.getKeepAliveStatus(),
  });
});

// Live SSE stream for real-time QR, Pair Code, connection states, statuses, and logs
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (payload: unknown) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  send({
    type: 'init',
    data: {
      sessions: waManager.listSessions(),
      disabledCommands: waManager.getDisabledCommands(),
      logs: waManager.getLogs(),
      statuses: waManager.getRecentStatuses(),
      keepAlive: waManager.getKeepAliveStatus(),
    },
  });

  const listener = (evt: unknown) => send(evt);
  waManager.on('update', listener);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    waManager.off('update', listener);
  });
});

// List all multi-pair sessions
app.get('/api/sessions', (_req, res) => {
  res.json({
    sessions: waManager.listSessions(),
    keepAlive: waManager.getKeepAliveStatus(),
  });
});

// Public pairing endpoint (8-digit Pairing Code or QR Code)
app.post('/api/sessions/pair', async (req, res) => {
  try {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`pair:${clientIp}`, 12)) {
      res.status(429).json({ error: 'Too many pairing requests. Wait a minute before trying again.' });
      return;
    }

    const body = req.body as {
      label?: string;
      phoneNumber?: string;
      method?: PairingMethod;
      deviceProfile?: 'android' | 'web';
      prefix?: string;
      botName?: string;
    };

    const method: PairingMethod = body.method === 'qr' ? 'qr' : 'pair_code';
    const deviceProfile = body.deviceProfile === 'android' ? 'android' : 'web';
    const session = await waManager.createAndPairSession({
      label: typeof body.label === 'string' ? body.label : undefined,
      phoneNumber: typeof body.phoneNumber === 'string' ? body.phoneNumber : undefined,
      method,
      deviceProfile,
      prefix: typeof body.prefix === 'string' ? body.prefix : '.',
      botName: typeof body.botName === 'string' ? body.botName : 'US MOD MD V2',
    });

    res.status(201).json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start pairing session.' });
  }
});

app.post('/api/sessions/:id/reconnect', async (req, res) => {
  try {
    const session = await waManager.connectSession(req.params.id, true);
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Reconnect failed.' });
  }
});

app.post('/api/sessions/:id/disconnect', async (req, res) => {
  try {
    const session = await waManager.disconnectSession(req.params.id);
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Disconnect failed.' });
  }
});

app.patch('/api/sessions/:id/settings', (req, res) => {
  try {
    const body = req.body as { label?: string; settings?: Record<string, unknown> };
    const session = waManager.updateSessionSettings(
      req.params.id,
      (body.settings || {}) as Record<string, never>,
      body.label,
    );
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Settings update failed.' });
  }
});

app.get('/api/sessions/:id/export', (req, res) => {
  try {
    const sessionIdToken = waManager.exportSessionId(req.params.id);
    res.json({ sessionIdToken });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Export failed.' });
  }
});

app.delete('/api/sessions/:id', async (req, res) => {
  try {
    await waManager.deleteSession(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Delete failed.' });
  }
});

// Recent cached WhatsApp statuses across connected sessions
app.get('/api/statuses', (_req, res) => {
  res.json({ statuses: waManager.getRecentStatuses() });
});

// All-in-One Media Downloader Studio endpoint (strictly allowlisted public media hosts)
app.post('/api/downloader/fetch', async (req, res) => {
  try {
    const clientIp = req.ip || 'local';
    if (!checkRateLimit(`dl:${clientIp}`, 20)) {
      res.status(429).json({ error: 'Rate limit reached. Wait a moment before fetching more links.' });
      return;
    }

    const body = req.body as {
      input?: string;
      format?: 'video' | 'audio';
      mode?: 'url' | 'search';
    };

    const rawInput = typeof body.input === 'string' ? body.input.trim() : '';
    if (!rawInput) {
      res.status(400).json({ error: 'Paste a public TikTok, YouTube, Instagram, Facebook, Pinterest, or X URL.' });
      return;
    }

    const preferredFormat = body.format === 'audio' ? 'audio' : 'video';
    const isUrl = /^https?:\/\//i.test(rawInput);

    const result =
      body.mode === 'search' || !isUrl
        ? await searchYouTubeSong(rawInput)
        : await fetchAllMedia(rawInput, preferredFormat);

    waManager.recordExternalLog({
      category: 'download',
      sessionId: 'web_studio',
      sessionLabel: 'Downloader Studio',
      sender: 'Web User',
      command: isUrl ? `.dl (${result.platform})` : '.play',
      args: rawInput.slice(0, 80),
      status: 'ok',
      preview: `${result.title} — ${result.downloads.length} media option(s)`,
      source: 'web',
    });

    res.json({ result });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not extract media from that URL.',
    });
  }
});

// Command Catalog + Disabled state
app.get('/api/commands', (_req, res) => {
  res.json({
    total: COMMAND_CATALOG.length,
    categories: COMMAND_CATEGORIES,
    commands: COMMAND_CATALOG,
    disabledCommands: waManager.getDisabledCommands(),
  });
});

app.post('/api/commands/toggle', (req, res) => {
  const body = req.body as { name?: string; names?: string[]; disabled?: boolean };
  if (typeof body.disabled !== 'boolean') {
    res.status(400).json({ error: 'Invalid toggle payload.' });
    return;
  }
  if (Array.isArray(body.names)) {
    waManager.setCommandsBulk(body.names, body.disabled);
    res.json({ disabledCommands: waManager.getDisabledCommands() });
    return;
  }
  if (typeof body.name === 'string') {
    waManager.setCommandDisabled(body.name, body.disabled);
    res.json({ disabledCommands: waManager.getDisabledCommands() });
    return;
  }
  res.status(400).json({ error: 'Invalid toggle payload.' });
});

app.post('/api/sessions/:id/commands/toggle', (req, res) => {
  try {
    const body = req.body as { name?: string; names?: string[]; disabled?: boolean };
    if (typeof body.disabled !== 'boolean') {
      res.status(400).json({ error: 'Invalid command toggle payload.' });
      return;
    }
    const list = Array.isArray(body.names)
      ? body.names
      : typeof body.name === 'string'
        ? [body.name]
        : [];
    if (list.length === 0) {
      res.status(400).json({ error: 'Provide a command name or list of command names.' });
      return;
    }
    const session = waManager.setSessionCommandsBulk(req.params.id, list, body.disabled);
    res.json({ session });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to toggle session command.' });
  }
});

app.post('/api/commands/test', async (req, res) => {
  try {
    const body = req.body as { sessionId?: string; input?: string };
    if (typeof body.input !== 'string' || !body.input.trim()) {
      res.status(400).json({ error: 'Enter a command to test (e.g. .menu, .alive, or .ping).' });
      return;
    }
    const result = await waManager.testCommand(body.sessionId, body.input);
    res.json({ result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Command execution error.' });
  }
});

app.get('/api/logs', (_req, res) => {
  res.json({ logs: waManager.getLogs() });
});

app.get('/api/keepalive', (_req, res) => {
  res.json({ keepAlive: waManager.getKeepAliveStatus() });
});

app.post('/api/keepalive/config', (req, res) => {
  try {
    const body = req.body as { selfPingEnabled?: boolean; externalPingUrl?: string };
    const keepAlive = waManager.updateKeepAliveConfig(body);
    res.json({ keepAlive });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid keep-alive configuration.' });
  }
});

app.post('/api/keepalive/ping', async (_req, res) => {
  const keepAlive = await waManager.triggerKeepAlivePing();
  res.json({ keepAlive });
});

// Download complete ultra-lean US MOD MD V2 deployable ZIP (pre-built dist + 6 tiny deps for Bot-Hosting.net)
app.get('/api/download-zip', (_req, res) => {
  try {
    const leanPackageJson = JSON.stringify(
      {
        name: 'us-mod-md-v2',
        private: true,
        version: '2.0.0',
        type: 'module',
        description: 'US MOD MD V2 — Fast Lite Multi-Session WhatsApp Bot by M Usman Chachar',
        engines: {
          node: '>=20.0.0',
        },
        scripts: {
          start: 'node server.ts',
        },
        dependencies: {
          '@hapi/boom': '^10.0.1',
          '@whiskeysockets/baileys': '^7.2.1',
          dotenv: '^17.2.3',
          express: '^4.21.2',
          pino: '^10.4.0',
          qrcode: '^1.5.4',
        },
      },
      null,
      2,
    );

    const zipBuffer = createProjectZipBuffer(
      process.cwd(),
      '',
      [
        'tsconfig.json',
        'vite.config.ts',
        'index.html',
        'metadata.json',
        '.env.example',
        '.gitignore',
        'README.md',
        'server.ts',
        'firebase-blueprint.json',
        'firestore.rules',
      ],
      ['dist', 'server', 'src', 'public'],
      [{ relPath: 'package.json', content: `${leanPackageJson}\n` }],
    );
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="us-mod-md-v2.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch {
    res.status(500).json({ error: 'Failed to generate ZIP archive.' });
  }
});

// ==================== VITE / STATIC MOUNT ====================

async function bootstrap() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const hasViteInstalled = fs.existsSync(path.resolve(process.cwd(), 'node_modules/vite'));
  const useStaticDist =
    fs.existsSync(distIndex) &&
    (process.env.NODE_ENV === 'production' ||
      Boolean(process.env.SERVER_PORT) ||
      !hasViteInstalled);

  if (useStaticDist) {
    app.use(express.static(distDir, { maxAge: '1d' }));
    app.use('/assets', express.static(path.resolve(process.cwd(), 'public/assets'), { maxAge: '7d' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(distIndex);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `US MOD MD V2 listening on http://0.0.0.0:${PORT} (${useStaticDist ? 'static production' : 'vite dev'})`,
    );
    waManager.autoRestoreSavedSessions().catch(() => {});
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[US MOD MD V2 Guard] Handled rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[US MOD MD V2 Guard] Handled exception:', err.message);
});

bootstrap();
