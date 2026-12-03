export type AnalyticsPeriod = 'day' | 'week' | 'month' | 'year';

export interface SiteTrafficStat {
  site: string;
  requests: number;
  bytes: number;
  lastSeen: string;
}

export interface AssetTrafficStat {
  key: string;
  provider: 'jsdelivr' | 'imgbb' | 'imagekit' | 'cloudinary';
  label: string;
  requests: number;
  bytes: number;
  lastSeen: string;
  lastSite: string;
}

export interface TrafficEvent {
  id: string;
  timestamp: string;
  site: string;
  provider: 'jsdelivr' | 'imgbb' | 'imagekit' | 'cloudinary';
  asset: string;
  bytes: number;
  status: number;
}

export interface RealTimeAnalyticsSnapshot {
  startedAt: string;
  totalRequests: number;
  totalBytes: number;
  uniqueSites: number;
  sites: SiteTrafficStat[];
  assets: AssetTrafficStat[];
  recentEvents: TrafficEvent[];
}

export interface JsDelivrFileStat {
  name: string;
  version: string;
  hits: number;
  bandwidth: number;
}

export interface JsDelivrRepoStats {
  hitsTotal: number;
  bandwidthTotal: number;
  hitsDates: Record<string, number>;
  bandwidthDates: Record<string, number>;
  latestRecordedDate: string | null;
  versionsCount: number;
  topFiles: JsDelivrFileStat[];
}

export interface ImageKitUsageSummary {
  bandwidthBytes: number;
  mediaLibraryStorageBytes: number;
  videoProcessingUnitsCount: number;
  originalCacheStorageBytes: number;
  extensionUnitsCount: number;
}

export interface CloudinaryUsageSummary {
  plan: string;
  lastUpdated: string;
  bandwidthUsedBytes: number;
  bandwidthLimitBytes: number;
  storageUsedBytes: number;
  storageLimitBytes: number;
  requests: number;
  creditsUsed: number;
  creditsLimit: number;
}

export function buildTrackedGitHubUrl(
  origin: string,
  owner: string,
  repo: string,
  branch: string,
  filePath: string
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const encodedPath = filePath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${cleanOrigin}/cdn/gh/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodedPath}`;
}

export function buildTrackedExternalUrl(origin: string, url: string, label: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/cdn/ext?url=${encodeURIComponent(url)}&label=${encodeURIComponent(label)}`;
}

export async function fetchRealTimeAnalytics(): Promise<RealTimeAnalyticsSnapshot> {
  const res = await fetch('/api/analytics/realtime', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Unable to load live analytics (${res.status})`);
  }
  return (await res.json()) as RealTimeAnalyticsSnapshot;
}

export async function clearRealTimeAnalytics(): Promise<void> {
  const res = await fetch('/api/analytics/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Unable to reset trial logs (${res.status})`);
  }
}

export async function fetchJsDelivrRepoStats(
  owner: string,
  repo: string,
  period: AnalyticsPeriod
): Promise<JsDelivrRepoStats> {
  const base = `https://data.jsdelivr.com/v1/stats/packages/gh/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const [summaryRes, versionsRes] = await Promise.all([
    fetch(`${base}?period=${period}`),
    fetch(`${base}/versions?period=${period}`),
  ]);

  if (!summaryRes.ok) {
    throw new Error(`jsDelivr stats API returned HTTP ${summaryRes.status}`);
  }

  const summary = (await summaryRes.json()) as {
    hits?: { total?: number; dates?: Record<string, number> };
    bandwidth?: { total?: number; dates?: Record<string, number> };
  };

  type VersionEntry = {
    version?: string;
    hits?: { total?: number };
    bandwidth?: { total?: number };
  };

  const versionsList: VersionEntry[] = versionsRes.ok
    ? ((await versionsRes.json()) as VersionEntry[])
    : [];

  const topVersions = Array.isArray(versionsList)
    ? [...versionsList]
        .filter((v) => typeof v.version === 'string' && v.version.length > 0)
        .sort(
          (a, b) =>
            (b.bandwidth?.total ?? 0) - (a.bandwidth?.total ?? 0) ||
            (b.hits?.total ?? 0) - (a.hits?.total ?? 0)
        )
        .slice(0, 2)
    : [];

  const topFiles: JsDelivrFileStat[] = [];

  if (topVersions.length > 0) {
    const fileResponses = await Promise.all(
      topVersions.map(async (v) => {
        const ver = v.version!;
        const filesRes = await fetch(
          `${base}@${encodeURIComponent(ver)}/files?period=${period}`
        );
        if (!filesRes.ok) return [];
        const arr = (await filesRes.json()) as Array<{
          name?: string;
          hits?: { total?: number };
          bandwidth?: { total?: number };
        }>;
        if (!Array.isArray(arr)) return [];
        return arr.map((f) => ({
          name: f.name || '/',
          version: ver,
          hits: f.hits?.total ?? 0,
          bandwidth: f.bandwidth?.total ?? 0,
        }));
      })
    );

    for (const batch of fileResponses) {
      topFiles.push(...batch);
    }
    topFiles.sort((a, b) => b.bandwidth - a.bandwidth || b.hits - a.hits);
  }

  const dateKeys = Object.keys(summary.bandwidth?.dates ?? summary.hits?.dates ?? {}).sort();
  const latestRecordedDate = dateKeys.length > 0 ? dateKeys[dateKeys.length - 1] : null;

  return {
    hitsTotal: summary.hits?.total ?? 0,
    bandwidthTotal: summary.bandwidth?.total ?? 0,
    hitsDates: summary.hits?.dates ?? {},
    bandwidthDates: summary.bandwidth?.dates ?? {},
    latestRecordedDate,
    versionsCount: Array.isArray(versionsList) ? versionsList.length : 0,
    topFiles: topFiles.slice(0, 50),
  };
}

export async function fetchImageKitUsage(
  privateKey: string,
  startDate: string,
  endDate: string
): Promise<ImageKitUsageSummary> {
  const res = await fetch('/api/usage/imagekit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ privateKey, startDate, endDate }),
  });
  const payload = (await res.json()) as Partial<ImageKitUsageSummary> & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `ImageKit usage lookup failed (${res.status})`);
  }
  return payload as ImageKitUsageSummary;
}

export async function fetchCloudinaryUsage(
  cloudName: string,
  apiKey: string,
  apiSecret: string
): Promise<CloudinaryUsageSummary> {
  const res = await fetch('/api/usage/cloudinary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cloudName, apiKey, apiSecret }),
  });
  const payload = (await res.json()) as Partial<CloudinaryUsageSummary> & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Cloudinary usage lookup failed (${res.status})`);
  }
  return payload as CloudinaryUsageSummary;
}
