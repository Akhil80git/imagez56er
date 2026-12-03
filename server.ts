import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const ANALYTICS_CACHE_FILE = path.join(os.tmpdir(), 'gitcdn-trial-analytics.json');

const ALLOWED_CDN_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'raw.githubusercontent.com',
  'i.ibb.co',
  'ibb.co',
  'ik.imagekit.io',
  'res.cloudinary.com',
]);

interface SiteTrafficStat {
  site: string;
  requests: number;
  bytes: number;
  lastSeen: string;
}

interface AssetTrafficStat {
  key: string;
  provider: 'jsdelivr' | 'imgbb' | 'imagekit' | 'cloudinary';
  label: string;
  requests: number;
  bytes: number;
  lastSeen: string;
  lastSite: string;
}

interface TrafficEvent {
  id: string;
  timestamp: string;
  site: string;
  provider: 'jsdelivr' | 'imgbb' | 'imagekit' | 'cloudinary';
  asset: string;
  bytes: number;
  status: number;
}

const trafficStore = {
  startedAt: new Date().toISOString(),
  totalRequests: 0,
  totalBytes: 0,
  bySite: new Map<string, SiteTrafficStat>(),
  byAsset: new Map<string, AssetTrafficStat>(),
  recentEvents: [] as TrafficEvent[],
};

function loadPersistedTraffic(): void {
  try {
    if (!fs.existsSync(ANALYTICS_CACHE_FILE)) return;
    const raw = fs.readFileSync(ANALYTICS_CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as {
      startedAt?: string;
      totalRequests?: number;
      totalBytes?: number;
      sites?: SiteTrafficStat[];
      assets?: AssetTrafficStat[];
      recentEvents?: TrafficEvent[];
    };
    if (parsed.startedAt) trafficStore.startedAt = parsed.startedAt;
    if (typeof parsed.totalRequests === 'number') trafficStore.totalRequests = parsed.totalRequests;
    if (typeof parsed.totalBytes === 'number') trafficStore.totalBytes = parsed.totalBytes;
    if (Array.isArray(parsed.sites)) {
      for (const s of parsed.sites) trafficStore.bySite.set(s.site, s);
    }
    if (Array.isArray(parsed.assets)) {
      for (const a of parsed.assets) trafficStore.byAsset.set(a.key, a);
    }
    if (Array.isArray(parsed.recentEvents)) {
      trafficStore.recentEvents = parsed.recentEvents.slice(0, 120);
    }
  } catch {
    // Ignore corrupt cache file
  }
}

function savePersistedTraffic(): void {
  try {
    const payload = {
      startedAt: trafficStore.startedAt,
      totalRequests: trafficStore.totalRequests,
      totalBytes: trafficStore.totalBytes,
      sites: Array.from(trafficStore.bySite.values()),
      assets: Array.from(trafficStore.byAsset.values()),
      recentEvents: trafficStore.recentEvents.slice(0, 120),
    };
    fs.writeFileSync(ANALYTICS_CACHE_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // Ignore temp write errors
  }
}

loadPersistedTraffic();

function extractRequestSite(req: Request): string {
  const candidate = req.get('referer') || req.get('origin') || '';
  if (!candidate) return 'Direct / Embedded Test';
  try {
    const parsed = new URL(candidate);
    return parsed.host || 'Direct / Embedded Test';
  } catch {
    return 'Direct / Embedded Test';
  }
}

function detectProviderFromHost(hostname: string): 'jsdelivr' | 'imgbb' | 'imagekit' | 'cloudinary' {
  if (hostname === 'i.ibb.co' || hostname === 'ibb.co') return 'imgbb';
  if (hostname === 'ik.imagekit.io') return 'imagekit';
  if (hostname === 'res.cloudinary.com') return 'cloudinary';
  return 'jsdelivr';
}

function recordTrafficEvent(params: {
  site: string;
  provider: 'jsdelivr' | 'imgbb' | 'imagekit' | 'cloudinary';
  assetKey: string;
  assetLabel: string;
  bytes: number;
  status: number;
}): void {
  const now = new Date().toISOString();
  trafficStore.totalRequests += 1;
  trafficStore.totalBytes += params.bytes;

  const existingSite = trafficStore.bySite.get(params.site);
  if (existingSite) {
    existingSite.requests += 1;
    existingSite.bytes += params.bytes;
    existingSite.lastSeen = now;
  } else if (trafficStore.bySite.size < 500) {
    trafficStore.bySite.set(params.site, {
      site: params.site,
      requests: 1,
      bytes: params.bytes,
      lastSeen: now,
    });
  }

  const existingAsset = trafficStore.byAsset.get(params.assetKey);
  if (existingAsset) {
    existingAsset.requests += 1;
    existingAsset.bytes += params.bytes;
    existingAsset.lastSeen = now;
    existingAsset.lastSite = params.site;
  } else if (trafficStore.byAsset.size < 1000) {
    trafficStore.byAsset.set(params.assetKey, {
      key: params.assetKey,
      provider: params.provider,
      label: params.assetLabel,
      requests: 1,
      bytes: params.bytes,
      lastSeen: now,
      lastSite: params.site,
    });
  }

  trafficStore.recentEvents.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: now,
    site: params.site,
    provider: params.provider,
    asset: params.assetLabel,
    bytes: params.bytes,
    status: params.status,
  });
  if (trafficStore.recentEvents.length > 120) {
    trafficStore.recentEvents.length = 120;
  }

  savePersistedTraffic();
}

function sanitizeSlug(value: string): string | null {
  if (!value || value.length > 100 || !/^[a-zA-Z0-9._-]+$/.test(value)) {
    return null;
  }
  return value;
}

function sanitizeImagePath(rawPath: string): string | null {
  const segments = rawPath
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0 || segments.length > 12) return null;
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || seg.includes('\\') || /[\x00-\x1f]/.test(seg)) {
      return null;
    }
  }
  return segments.map((seg) => encodeURIComponent(seg)).join('/');
}

async function fetchAllowlistedUpstream(
  initialUrl: string,
  signal: AbortSignal
): Promise<globalThis.Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 3; hop++) {
    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      const nextParsed = new URL(location, currentUrl);
      if (
        nextParsed.protocol !== 'https:' ||
        nextParsed.username ||
        nextParsed.password ||
        !ALLOWED_CDN_HOSTS.has(nextParsed.hostname.toLowerCase())
      ) {
        throw new Error('Upstream redirect points outside allowlisted image hosts.');
      }
      currentUrl = nextParsed.toString();
      continue;
    }

    return res;
  }
  throw new Error('Too many upstream redirects.');
}

async function relayAndMeasureImage(
  upstreamUrl: string,
  req: Request,
  res: Response,
  provider: 'jsdelivr' | 'imgbb' | 'imagekit' | 'cloudinary',
  assetKey: string,
  assetLabel: string
): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const upstreamRes = await fetchAllowlistedUpstream(upstreamUrl, controller.signal);

    if (!upstreamRes.ok) {
      res.status(upstreamRes.status).json({
        error: `Upstream CDN returned HTTP ${upstreamRes.status}`,
      });
      return;
    }

    const rawContentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isImageMime = rawContentType.startsWith('image/');
    const safeContentType = isImageMime ? rawContentType : 'application/octet-stream';

    const arrayBuf = await upstreamRes.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    const site = extractRequestSite(req);

    recordTrafficEvent({
      site,
      provider,
      assetKey,
      assetLabel,
      bytes: buf.byteLength,
      status: upstreamRes.status,
    });

    res.setHeader('Content-Type', safeContentType);
    res.setHeader('Content-Length', String(buf.byteLength));
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (safeContentType.includes('svg')) {
      res.setHeader('Content-Security-Policy', 'sandbox');
    }
    res.status(200).send(buf);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch upstream image',
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // Real-time tracked GitHub/jsDelivr relay: /cdn/gh/:owner/:repo/:branch/*
  app.get('/cdn/gh/:owner/:repo/:branch/*', async (req: Request, res: Response) => {
    const owner = sanitizeSlug(String(req.params.owner || ''));
    const repo = sanitizeSlug(String(req.params.repo || ''));
    const branch = sanitizeSlug(String(req.params.branch || ''));
    const wildcard = String((req.params as Record<string, unknown>)[0] || '');
    const safePath = sanitizeImagePath(wildcard);

    if (!owner || !repo || !branch || !safePath) {
      res.status(400).json({ error: 'Invalid repository or image path.' });
      return;
    }

    const upstreamUrl = `https://cdn.jsdelivr.net/gh/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}@${encodeURIComponent(branch)}/${safePath}`;
    const decodedPath = wildcard.replace(/^\/+/, '');
    await relayAndMeasureImage(
      upstreamUrl,
      req,
      res,
      'jsdelivr',
      `gh:${owner}/${repo}/${decodedPath}`,
      `${owner}/${repo}/${decodedPath}`
    );
  });

  // Real-time tracked External Host relay: /cdn/ext?url=https://i.ibb.co/...&label=shirt-1.webp
  app.get('/cdn/ext', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawLabel = typeof req.query.label === 'string' ? req.query.label.trim().slice(0, 140) : '';

    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url query parameter.' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Malformed target URL.' });
      return;
    }

    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      !ALLOWED_CDN_HOSTS.has(parsed.hostname.toLowerCase())
    ) {
      res.status(403).json({
        error: 'Target host is not in the allowlisted CDN providers (jsDelivr, ImgBB, ImageKit, Cloudinary).',
      });
      return;
    }

    const provider = detectProviderFromHost(parsed.hostname.toLowerCase());
    const label = rawLabel || `${parsed.hostname}${parsed.pathname}`.slice(0, 140);
    await relayAndMeasureImage(
      parsed.toString(),
      req,
      res,
      provider,
      `${provider}:${parsed.pathname}`,
      label
    );
  });

  // Real-time analytics snapshot endpoint
  app.get('/api/analytics/realtime', (_req: Request, res: Response) => {
    const sites = Array.from(trafficStore.bySite.values()).sort((a, b) => b.bytes - a.bytes);
    const assets = Array.from(trafficStore.byAsset.values()).sort((a, b) => b.bytes - a.bytes);

    res.json({
      startedAt: trafficStore.startedAt,
      totalRequests: trafficStore.totalRequests,
      totalBytes: trafficStore.totalBytes,
      uniqueSites: sites.length,
      sites,
      assets,
      recentEvents: trafficStore.recentEvents.slice(0, 50),
    });
  });

  // Reset trial analytics (same-origin verified if Origin header is present)
  app.post('/api/analytics/clear', (req: Request, res: Response) => {
    const origin = req.get('origin');
    const host = req.get('host');
    if (origin && host) {
      try {
        if (new URL(origin).host !== host) {
          res.status(403).json({ error: 'Cross-origin reset rejected.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid origin.' });
        return;
      }
    }

    trafficStore.startedAt = new Date().toISOString();
    trafficStore.totalRequests = 0;
    trafficStore.totalBytes = 0;
    trafficStore.bySite.clear();
    trafficStore.byAsset.clear();
    trafficStore.recentEvents = [];
    savePersistedTraffic();

    res.json({ ok: true, startedAt: trafficStore.startedAt });
  });

  // ImageKit Account Usage Proxy (avoids browser CORS restriction on api.imagekit.io/v1/accounts/usage)
  app.post('/api/usage/imagekit', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const privateKey = typeof body.privateKey === 'string' ? body.privateKey.trim() : '';
    const startDate = typeof body.startDate === 'string' ? body.startDate.trim() : '';
    const endDate = typeof body.endDate === 'string' ? body.endDate.trim() : '';

    if (!privateKey || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      res.status(400).json({ error: 'Valid privateKey, startDate, and endDate (YYYY-MM-DD) are required.' });
      return;
    }

    try {
      const auth = Buffer.from(`${privateKey}:`).toString('base64');
      const url = `https://api.imagekit.io/v1/accounts/usage?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`;
      const ikRes = await fetch(url, {
        headers: {
          Authorization: `Basic ${auth}`,
          Accept: 'application/json',
        },
      });
      const data = (await ikRes.json()) as Record<string, unknown>;
      if (!ikRes.ok) {
        res.status(ikRes.status).json({
          error: typeof data.message === 'string' ? data.message : `ImageKit API error (${ikRes.status})`,
        });
        return;
      }

      res.json({
        bandwidthBytes: Number(data.bandwidthBytes) || 0,
        mediaLibraryStorageBytes: Number(data.mediaLibraryStorageBytes) || 0,
        videoProcessingUnitsCount: Number(data.videoProcessingUnitsCount) || 0,
        originalCacheStorageBytes: Number(data.originalCacheStorageBytes) || 0,
        extensionUnitsCount: Number(data.extensionUnitsCount) || 0,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach ImageKit usage API.',
      });
    }
  });

  // Cloudinary Account Usage Proxy (avoids browser CORS restriction on api.cloudinary.com/v1_1/:cloud/usage)
  app.post('/api/usage/cloudinary', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const cloudName = typeof body.cloudName === 'string' ? body.cloudName.trim() : '';
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const apiSecret = typeof body.apiSecret === 'string' ? body.apiSecret.trim() : '';

    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cloudName) || !apiKey || !apiSecret) {
      res.status(400).json({ error: 'Valid cloudName, apiKey, and apiSecret are required.' });
      return;
    }

    try {
      const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
      const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/usage`;
      const cldRes = await fetch(url, {
        headers: {
          Authorization: `Basic ${auth}`,
          Accept: 'application/json',
        },
      });
      const data = (await cldRes.json()) as Record<string, any>;
      if (!cldRes.ok) {
        res.status(cldRes.status).json({
          error: data?.error?.message || `Cloudinary API error (${cldRes.status})`,
        });
        return;
      }

      res.json({
        plan: String(data.plan || 'Free'),
        lastUpdated: String(data.last_updated || ''),
        bandwidthUsedBytes: Number(data.bandwidth?.usage) || 0,
        bandwidthLimitBytes: Number(data.bandwidth?.limit) || 0,
        storageUsedBytes: Number(data.storage?.usage) || 0,
        storageLimitBytes: Number(data.storage?.limit) || 0,
        requests: Number(data.requests) || 0,
        creditsUsed: Number(data.credits?.usage) || 0,
        creditsLimit: Number(data.credits?.limit) || 0,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach Cloudinary usage API.',
      });
    }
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
