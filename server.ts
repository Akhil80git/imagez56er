import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

interface LivePageRoom {
  id: string;
  innerHtml: string;
  pageBg: string;
  deviceWidth: number;
  count: number;
  title: string;
  version: number;
  updatedAt: number;
}

const livePages = new Map<string, LivePageRoom>();

function isValidRoomId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{4,48}$/.test(id);
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderLiveMobileViewerHtml(roomId: string, ghParam: string): string {
  const safeRoomId = JSON.stringify(roomId);
  const safeGh = JSON.stringify(ghParam);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>Live Mobile View</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      min-height: 100dvh;
      background: #ffffff;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-text-size-adjust: 100%;
      transition: background-color 180ms ease;
    }
    #live-root {
      width: 100%;
      min-height: 100dvh;
    }
    .gitcdn-mobile-canvas {
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 auto !important;
    }
    @media (min-width: 640px) {
      .gitcdn-mobile-canvas {
        max-width: var(--desktop-max-w, 390px) !important;
      }
    }
  </style>
</head>
<body>
  <div id="live-root"></div>
  <script>
    (function () {
      var roomId = ${safeRoomId};
      var ghRef = ${safeGh};
      var root = document.getElementById('live-root');
      var lastVersion = -1;
      var lastHash = '';
      var lastGhSha = '';
      var serverMissCount = 0;

      function applyState(state) {
        if (!state) return;
        if (state.pageBg) {
          document.documentElement.style.background = state.pageBg;
          document.body.style.background = state.pageBg;
        }
        if (state.deviceWidth) {
          document.documentElement.style.setProperty('--desktop-max-w', state.deviceWidth + 'px');
        }
        if (state.title) {
          document.title = state.title;
        }
        var nextHtml = state.count > 0 ? (state.innerHtml || '') : '';
        var sig = String(state.version || 0) + ':' + nextHtml.length + ':' + nextHtml.slice(0, 64);
        if (sig !== lastHash || state.version !== lastVersion) {
          lastHash = sig;
          lastVersion = state.version || 0;
          root.innerHTML = nextHtml;
        }
      }

      async function pollGitHubFallback() {
        if (!ghRef) return;
        var parts = ghRef.split('/');
        if (parts.length < 3) return;
        var owner = encodeURIComponent(parts[0]);
        var repo = encodeURIComponent(parts[1]);
        var branch = encodeURIComponent(parts.slice(2).join('/'));
        var apiUrl = 'https://api.github.com/repos/' + owner + '/' + repo + '/contents/live-page/index.html?ref=' + branch + '&_t=' + Date.now();
        var res = await fetch(apiUrl, { cache: 'no-store' });
        if (!res.ok) return;
        var json = await res.json();
        if (!json || !json.content || json.sha === lastGhSha) return;
        lastGhSha = json.sha;
        var clean = String(json.content).replace(/\\s+/g, '');
        var bin = atob(clean);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        var html = new TextDecoder().decode(bytes);
        var match = html.match(/<body[^>]*>([\\s\\S]*?)<\\/body>/i);
        var bodyContent = match ? match[1] : html;
        if (bodyContent.indexOf('<img') === -1) {
          root.innerHTML = '';
        } else {
          root.innerHTML = bodyContent;
        }
      }

      async function tick() {
        try {
          var res = await fetch('/api/live-page/' + encodeURIComponent(roomId) + '/state?_t=' + Date.now(), {
            cache: 'no-store'
          });
          if (res.ok) {
            var data = await res.json();
            if (data && data.exists) {
              serverMissCount = 0;
              applyState(data);
              return;
            }
          }
          serverMissCount++;
          if (serverMissCount >= 2 && ghRef) {
            await pollGitHubFallback();
          }
        } catch (err) {
          if (ghRef) {
            try { await pollGitHubFallback(); } catch (_) {}
          }
        }
      }

      tick();
      setInterval(tick, 1100);
    })();
  </script>
</body>
</html>`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/live-page/:id', (req, res) => {
    const id = req.params.id;
    if (!isValidRoomId(id)) {
      res.status(400).json({ error: 'Invalid room ID' });
      return;
    }

    const body = (req.body ?? {}) as {
      innerHtml?: string;
      pageBg?: string;
      deviceWidth?: number;
      count?: number;
      title?: string;
    };

    const existing = livePages.get(id);
    const nextVersion = (existing?.version ?? 0) + 1;
    const room: LivePageRoom = {
      id,
      innerHtml: typeof body.innerHtml === 'string' ? body.innerHtml : '',
      pageBg: typeof body.pageBg === 'string' ? body.pageBg : '#ffffff',
      deviceWidth: typeof body.deviceWidth === 'number' ? body.deviceWidth : 390,
      count: typeof body.count === 'number' ? body.count : 0,
      title: typeof body.title === 'string' ? body.title : 'Live Mobile View',
      version: nextVersion,
      updatedAt: Date.now(),
    };

    livePages.set(id, room);

    // Keep memory bounded cleanly
    if (livePages.size > 120) {
      const oldestKey = livePages.keys().next().value;
      if (oldestKey) livePages.delete(oldestKey);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, version: room.version, updatedAt: room.updatedAt });
  });

  app.get('/api/live-page/:id/state', (req, res) => {
    const id = req.params.id;
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (!isValidRoomId(id)) {
      res.status(400).json({ exists: false });
      return;
    }
    const room = livePages.get(id);
    if (!room) {
      res.json({ exists: false, version: 0, count: 0, pageBg: '#ffffff', innerHtml: '' });
      return;
    }
    res.json({
      exists: true,
      version: room.version,
      updatedAt: room.updatedAt,
      count: room.count,
      pageBg: room.pageBg,
      deviceWidth: room.deviceWidth,
      title: room.title,
      innerHtml: room.innerHtml,
    });
  });

  app.get('/live/:id', (req, res) => {
    const id = req.params.id;
    const safeId = isValidRoomId(id) ? id : 'default-live';
    const ghParam = typeof req.query.gh === 'string' ? req.query.gh : '';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(renderLiveMobileViewerHtml(escapeHtmlAttr(safeId), ghParam));
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GitCDN Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
