import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  Cloud,
  Copy,
  Globe,
  HardDrive,
  Info,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  EncryptedHostsVaultRecord,
  ExternalHostCredentials,
} from '../lib/cryptoVault';
import type { ExternalUploadRecord } from '../lib/externalHostsApi';
import type { RepoImageItem } from '../lib/githubApi';
import { formatBytes } from '../lib/imageUtils';
import {
  buildTrackedExternalUrl,
  buildTrackedGitHubUrl,
  clearRealTimeAnalytics,
  fetchCloudinaryUsage,
  fetchImageKitUsage,
  fetchJsDelivrRepoStats,
  fetchRealTimeAnalytics,
  type AnalyticsPeriod,
  type CloudinaryUsageSummary,
  type ImageKitUsageSummary,
  type JsDelivrRepoStats,
  type RealTimeAnalyticsSnapshot,
} from '../lib/analyticsApi';

interface BandwidthMonitorViewProps {
  owner: string;
  repo: string;
  branch: string;
  images: RepoImageItem[];
  externalHistory: ExternalUploadRecord[];
  hostsVaultMeta: EncryptedHostsVaultRecord | null;
  hostCredentials: ExternalHostCredentials | null;
  isHostsUnlocked: boolean;
  onUnlockHosts: (passphrase: string) => Promise<void>;
}

type MonitorSubTab = 'realtime' | 'jsdelivr' | 'hosts';

export const BandwidthMonitorView: React.FC<BandwidthMonitorViewProps> = ({
  owner,
  repo,
  branch,
  images,
  externalHistory,
  hostsVaultMeta,
  hostCredentials,
  isHostsUnlocked,
  onUnlockHosts,
}) => {
  const [subTab, setSubTab] = useState<MonitorSubTab>('realtime');

  // Real-Time Relay State
  const [snapshot, setSnapshot] = useState<RealTimeAnalyticsSnapshot | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [isLoadingLive, setIsLoadingLive] = useState(false);
  const [autoPoll, setAutoPoll] = useState(true);
  const [isResetting, setIsResetting] = useState(false);

  // Tracked Link Tester State
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [customUrlInput, setCustomUrlInput] = useState<string>('');
  const [copiedType, setCopiedType] = useState<'url' | 'img' | null>(null);
  const [isTestingLoad, setIsTestingLoad] = useState(false);
  const [testPreviewUrl, setTestPreviewUrl] = useState<string | null>(null);
  const [testResultNote, setTestResultNote] = useState<string | null>(null);

  // jsDelivr Official Stats State
  const [jsdOwner, setJsdOwner] = useState(owner);
  const [jsdRepo, setJsdRepo] = useState(repo);
  const [jsdPeriod, setJsdPeriod] = useState<AnalyticsPeriod>('month');
  const [jsdStats, setJsdStats] = useState<JsDelivrRepoStats | null>(null);
  const [isLoadingJsd, setIsLoadingJsd] = useState(false);
  const [jsdError, setJsdError] = useState<string | null>(null);

  // ImageKit & Cloudinary Usage State
  const [ikUsage, setIkUsage] = useState<ImageKitUsageSummary | null>(null);
  const [ikError, setIkError] = useState<string | null>(null);
  const [isLoadingIk, setIsLoadingIk] = useState(false);
  const [ikUnlockPass, setIkUnlockPass] = useState('');
  const [isUnlockingVault, setIsUnlockingVault] = useState(false);

  const [cldCloud, setCldCloud] = useState(hostCredentials?.cloudinary?.cloudName || '');
  const [cldKey, setCldKey] = useState('');
  const [cldSecret, setCldSecret] = useState('');
  const [cldUsage, setCldUsage] = useState<CloudinaryUsageSummary | null>(null);
  const [cldError, setCldError] = useState<string | null>(null);
  const [isLoadingCld, setIsLoadingCld] = useState(false);

  useEffect(() => {
    if (owner && !jsdOwner) setJsdOwner(owner);
    if (repo && !jsdRepo) setJsdRepo(repo);
  }, [owner, repo, jsdOwner, jsdRepo]);

  useEffect(() => {
    if (hostCredentials?.cloudinary?.cloudName && !cldCloud) {
      setCldCloud(hostCredentials.cloudinary.cloudName);
    }
  }, [hostCredentials, cldCloud]);

  const loadLiveSnapshot = useCallback(async (quiet = false) => {
    if (!quiet) setIsLoadingLive(true);
    setLiveError(null);
    try {
      const data = await fetchRealTimeAnalytics();
      setSnapshot(data);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Unable to load live metrics.');
    } finally {
      if (!quiet) setIsLoadingLive(false);
    }
  }, []);

  useEffect(() => {
    void loadLiveSnapshot(false);
  }, [loadLiveSnapshot]);

  useEffect(() => {
    if (!autoPoll || subTab !== 'realtime') return;
    const timer = window.setInterval(() => {
      void loadLiveSnapshot(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [autoPoll, subTab, loadLiveSnapshot]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const availableAssets = useMemo(() => {
    const list: Array<{ id: string; label: string; trackedUrl: string; provider: string }> = [];
    for (const img of images) {
      list.push({
        id: `gh:${img.path}`,
        label: `[GitHub] ${img.path}`,
        trackedUrl: buildTrackedGitHubUrl(origin, owner, repo, branch || 'main', img.path),
        provider: 'jsDelivr',
      });
    }
    for (const ext of externalHistory) {
      list.push({
        id: `ext:${ext.id}`,
        label: `[${ext.provider.toUpperCase()}] ${ext.folder}/${ext.name}`,
        trackedUrl: buildTrackedExternalUrl(origin, ext.url, `${ext.folder}/${ext.name}`),
        provider: ext.provider,
      });
    }
    return list;
  }, [images, externalHistory, origin, owner, repo, branch]);

  useEffect(() => {
    if (!selectedAssetId && availableAssets.length > 0) {
      setSelectedAssetId(availableAssets[0].id);
    }
  }, [availableAssets, selectedAssetId]);

  const activeTrackedUrl = useMemo(() => {
    if (customUrlInput.trim()) {
      return buildTrackedExternalUrl(origin, customUrlInput.trim(), customUrlInput.trim());
    }
    const found = availableAssets.find((a) => a.id === selectedAssetId) ?? availableAssets[0];
    return found?.trackedUrl ?? '';
  }, [customUrlInput, availableAssets, selectedAssetId, origin]);

  const handleCopyTracked = async (mode: 'url' | 'img') => {
    if (!activeTrackedUrl) return;
    const text =
      mode === 'img'
        ? `<img src="${activeTrackedUrl}" alt="Tracked CDN Image" loading="lazy" />`
        : activeTrackedUrl;
    await navigator.clipboard.writeText(text);
    setCopiedType(mode);
    setTimeout(() => setCopiedType(null), 1600);
  };

  const handleTestLoadNow = async () => {
    if (!activeTrackedUrl || isTestingLoad) return;
    setIsTestingLoad(true);
    setTestResultNote(null);
    setLiveError(null);
    try {
      const bustUrl = `${activeTrackedUrl}${activeTrackedUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
      const res = await fetch(bustUrl);
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Relay returned HTTP ${res.status}`);
      }
      const blob = await res.blob();
      if (testPreviewUrl) URL.revokeObjectURL(testPreviewUrl);
      setTestPreviewUrl(URL.createObjectURL(blob));
      setTestResultNote(`Loaded ${formatBytes(blob.size)} through live relay and recorded site usage.`);
      await loadLiveSnapshot(true);
    } catch (err) {
      setTestResultNote(err instanceof Error ? err.message : 'Test fetch failed.');
    } finally {
      setIsTestingLoad(false);
    }
  };

  const handleResetTrial = async () => {
    setIsResetting(true);
    try {
      await clearRealTimeAnalytics();
      await loadLiveSnapshot(false);
    } finally {
      setIsResetting(false);
    }
  };

  const handleLoadJsDelivrStats = useCallback(async () => {
    const o = jsdOwner.trim();
    const r = jsdRepo.trim();
    if (!o || !r) return;
    setIsLoadingJsd(true);
    setJsdError(null);
    try {
      const stats = await fetchJsDelivrRepoStats(o, r, jsdPeriod);
      setJsdStats(stats);
    } catch (err) {
      setJsdError(err instanceof Error ? err.message : 'Failed to load jsDelivr stats.');
    } finally {
      setIsLoadingJsd(false);
    }
  }, [jsdOwner, jsdRepo, jsdPeriod]);

  useEffect(() => {
    if (subTab === 'jsdelivr' && jsdOwner && jsdRepo) {
      void handleLoadJsDelivrStats();
    }
  }, [subTab, jsdPeriod, handleLoadJsDelivrStats, jsdOwner, jsdRepo]);

  const handleFetchImageKitUsage = async () => {
    const privateKey = hostCredentials?.imagekit?.privateKey;
    if (!privateKey) {
      setIkError('Unlock ImageKit with your Private Key first.');
      return;
    }
    setIsLoadingIk(true);
    setIkError(null);
    try {
      // ImageKit endDate is exclusive, so use tomorrow UTC to include today's usage
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const start = new Date(tomorrow.getTime() - 30 * 24 * 60 * 60 * 1000);
      const fmt = (d: Date) => d.toISOString().slice(0, 10);
      const data = await fetchImageKitUsage(privateKey, fmt(start), fmt(tomorrow));
      setIkUsage(data);
    } catch (err) {
      setIkError(err instanceof Error ? err.message : 'Unable to fetch ImageKit usage.');
    } finally {
      setIsLoadingIk(false);
    }
  };

  const handleInlineUnlockHosts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ikUnlockPass) return;
    setIsUnlockingVault(true);
    setIkError(null);
    try {
      await onUnlockHosts(ikUnlockPass);
      setIkUnlockPass('');
    } catch (err) {
      setIkError(err instanceof Error ? err.message : 'Incorrect vault passphrase.');
    } finally {
      setIsUnlockingVault(false);
    }
  };

  const handleFetchCloudinaryUsage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cldCloud.trim() || !cldKey.trim() || !cldSecret.trim()) {
      setCldError('Enter Cloud Name, API Key, and API Secret.');
      return;
    }
    setIsLoadingCld(true);
    setCldError(null);
    try {
      const data = await fetchCloudinaryUsage(cldCloud.trim(), cldKey.trim(), cldSecret.trim());
      setCldUsage(data);
    } catch (err) {
      setCldError(err instanceof Error ? err.message : 'Unable to fetch Cloudinary usage.');
    } finally {
      setIsLoadingCld(false);
    }
  };

  const dailyJsDelivrBars = useMemo(() => {
    if (!jsdStats) return [];
    const entries = Object.entries(jsdStats.bandwidthDates).sort(([a], [b]) => a.localeCompare(b));
    const recent = entries.slice(-14);
    const maxVal = Math.max(1, ...recent.map(([, v]) => v));
    return recent.map(([date, bytes]) => ({
      date,
      bytes,
      hits: jsdStats.hitsDates[date] ?? 0,
      pct: Math.max(4, Math.round((bytes / maxVal) * 100)),
    }));
  }, [jsdStats]);

  return (
    <div className="space-y-6">
      {/* Header + Sub-tabs */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Bandwidth & Traffic Monitor (Trial)
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Track live per-site and per-image bandwidth through the built-in CDN relay, or check official jsDelivr, ImageKit, and Cloudinary usage.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {(
            [
              { id: 'realtime', label: 'Live Site Relay' },
              { id: 'jsdelivr', label: 'jsDelivr Stats (48h)' },
              { id: 'hosts', label: 'ImageKit / Cloudinary' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: REAL-TIME PER-SITE RELAY MONITOR */}
      {subTab === 'realtime' && (
        <div className="space-y-6">
          {liveError && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{liveError}</span>
            </div>
          )}

          {/* KPI Bar */}
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
                <Activity className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>
                  Tracking active since{' '}
                  <span className="font-mono text-slate-900 dark:text-slate-200">
                    {snapshot ? new Date(snapshot.startedAt).toLocaleTimeString() : '—'}
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoPoll}
                    onChange={(e) => setAutoPoll(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Auto-refresh (3s)</span>
                </label>

                <button
                  type="button"
                  onClick={() => void loadLiveSnapshot(false)}
                  disabled={isLoadingLive}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isLoadingLive ? 'animate-spin' : ''}`} />
                  Refresh
                </button>

                <button
                  type="button"
                  onClick={() => void handleResetTrial()}
                  disabled={isResetting}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-slate-700 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Reset Trial
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-y divide-slate-200 sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-slate-800">
              <div className="px-5 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Live Bandwidth Served</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatBytes(snapshot?.totalBytes ?? 0)}
                </div>
              </div>
              <div className="px-5 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Live Requests</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {(snapshot?.totalRequests ?? 0).toLocaleString()}
                </div>
              </div>
              <div className="px-5 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Websites Detected</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {snapshot?.uniqueSites ?? 0}
                </div>
              </div>
              <div className="px-5 py-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">Tracked Images</div>
                <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {snapshot?.assets.length ?? 0}
                </div>
              </div>
            </div>
          </div>

          {typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-') && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                <strong>Why external websites can&rsquo;t reach this Dev Preview URL:</strong> You are currently on a private AI Studio dev sandbox (<code className="font-mono">ais-dev-...</code>) which requires your Google login. <strong>Test Load Now</strong> works live right inside this dashboard, and for external websites you must use a publicly deployed/shared server URL.
              </span>
            </div>
          )}

          {/* Tracked URL Generator & Live Test Tool */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Tracked Monitor URLs (Real-Time Per-Site Measurement)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Routes image requests through <code className="font-mono">/cdn/gh/...</code> or <code className="font-mono">/cdn/ext?url=...</code> to measure exact bytes and website referrers live.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setCustomUrlInput(
                    'https://cdn.jsdelivr.net/gh/twbs/bootstrap@v5.3.3/site/static/docs/5.3/assets/brand/bootstrap-logo-shadow.png'
                  )
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Use Sample CDN Image
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div>
                <label
                  htmlFor="pick-tracked-asset"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Pick an Uploaded Image
                </label>
                <select
                  id="pick-tracked-asset"
                  value={selectedAssetId}
                  onChange={(e) => {
                    setSelectedAssetId(e.target.value);
                    setCustomUrlInput('');
                  }}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {availableAssets.length === 0 ? (
                    <option value="">Unlock GitHub or paste any CDN URL on the right</option>
                  ) : (
                    availableAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label
                  htmlFor="custom-cdn-url"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Or Paste Any Direct CDN URL (jsDelivr, ImgBB, ImageKit, Cloudinary)
                </label>
                <input
                  id="custom-cdn-url"
                  type="url"
                  value={customUrlInput}
                  onChange={(e) => setCustomUrlInput(e.target.value)}
                  placeholder="https://cdn.jsdelivr.net/gh/user/repo@main/shirt/shirt-1.webp"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            {activeTrackedUrl ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <code className="max-w-full truncate font-mono text-xs text-blue-600 dark:text-blue-400">
                    {activeTrackedUrl}
                  </code>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyTracked('url')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {copiedType === 'url' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedType === 'url' ? 'Copied' : 'Copy Tracked URL'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyTracked('img')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {copiedType === 'img' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedType === 'img' ? 'Copied HTML' : 'Copy <img> Tag'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleTestLoadNow()}
                      disabled={isTestingLoad}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      {isTestingLoad ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      Test Load Now
                    </button>
                  </div>
                </div>

                {(testResultNote || testPreviewUrl) && (
                  <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-800">
                    {testPreviewUrl && (
                      <img
                        src={testPreviewUrl}
                        alt="Relay preview"
                        className="h-10 w-10 rounded border border-slate-200 object-cover dark:border-slate-700"
                      />
                    )}
                    {testResultNote && (
                      <span className="text-slate-700 dark:text-slate-300">{testResultNote}</span>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Click <strong>Use Sample CDN Image</strong> above or paste any jsDelivr / ImgBB / ImageKit / Cloudinary image URL to generate a Tracked URL and test live bandwidth immediately.
              </div>
            )}
          </div>

          {/* Site-by-Site & Image-by-Image Tables */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* By Website */}
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Globe className="h-4 w-4 text-slate-500" />
                  <span>Bandwidth by Website (Referer)</span>
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {snapshot?.sites.length ?? 0} sites
                </span>
              </div>

              {!snapshot || snapshot.sites.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No tracked requests yet. Click <strong>Test Load Now</strong> above or embed a Tracked URL on any site to watch live usage appear here.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {snapshot.sites.map((s) => {
                    const pct =
                      snapshot.totalBytes > 0
                        ? Math.max(2, Math.round((s.bytes / snapshot.totalBytes) * 100))
                        : 0;
                    return (
                      <div key={s.site} className="px-5 py-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-mono font-medium text-slate-900 dark:text-slate-100">
                            {s.site}
                          </span>
                          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatBytes(s.bytes)} · {s.requests} req
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className="h-full bg-blue-600 dark:bg-blue-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* By Image Asset */}
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <HardDrive className="h-4 w-4 text-slate-500" />
                  <span>Bandwidth by Image</span>
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {snapshot?.assets.length ?? 0} images
                </span>
              </div>

              {!snapshot || snapshot.assets.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Per-image request counts and transferred MB will populate automatically as tracked images load.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {snapshot.assets.slice(0, 20).map((a) => (
                    <div key={a.key} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-mono font-medium text-slate-900 dark:text-slate-100">
                          {a.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {a.provider} · last site: {a.lastSite}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {formatBytes(a.bytes)}
                        </div>
                        <div className="text-[11px] text-slate-500">{a.requests} hits</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Live Recent Requests Log */}
          {snapshot && snapshot.recentEvents.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                Live Request Feed
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Time</th>
                      <th className="px-4 py-2.5 font-medium">Website (Referer)</th>
                      <th className="px-4 py-2.5 font-medium">Image Asset</th>
                      <th className="px-4 py-2.5 font-medium">Host</th>
                      <th className="px-4 py-2.5 text-right font-medium">Bandwidth</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {snapshot.recentEvents.slice(0, 25).map((ev) => (
                      <tr key={ev.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </td>
                        <td className="px-4 py-2 font-mono text-slate-900 dark:text-slate-100">
                          {ev.site}
                        </td>
                        <td className="max-w-xs truncate px-4 py-2 font-mono text-slate-700 dark:text-slate-300">
                          {ev.asset}
                        </td>
                        <td className="px-4 py-2 font-mono text-slate-500">{ev.provider}</td>
                        <td className="px-4 py-2 text-right font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                          {formatBytes(ev.bytes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: JSDELIVR OFFICIAL STATS */}
      {subTab === 'jsdelivr' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="jsd-owner"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    GitHub Owner / Username
                  </label>
                  <input
                    id="jsd-owner"
                    type="text"
                    value={jsdOwner}
                    onChange={(e) => setJsdOwner(e.target.value)}
                    placeholder="e.g. octocat"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="jsd-repo"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Repository Name
                  </label>
                  <input
                    id="jsd-repo"
                    type="text"
                    value={jsdRepo}
                    onChange={(e) => setJsdRepo(e.target.value)}
                    placeholder="e.g. cdn-images"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                  {(['day', 'week', 'month', 'year'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setJsdPeriod(p)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-medium capitalize ${
                        jsdPeriod === p
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => void handleLoadJsDelivrStats()}
                  disabled={isLoadingJsd || !jsdOwner.trim() || !jsdRepo.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  {isLoadingJsd ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BarChart3 className="h-3.5 w-3.5" />
                  )}
                  Fetch Stats
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pulled live from <code className="font-mono">data.jsdelivr.com</code>. Official jsDelivr stats lag by ~24–48 hours, so images uploaded today will appear later.
              </p>
              <button
                type="button"
                onClick={() => {
                  setJsdOwner('twbs');
                  setJsdRepo('bootstrap');
                }}
                className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 dark:text-blue-400"
              >
                Demo with twbs/bootstrap
              </button>
            </div>
          </div>

          {jsdError && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{jsdError}</span>
            </div>
          )}

          {jsdStats && (
            <>
              {jsdStats.hitsTotal === 0 && (
                <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                  <span>
                    jsDelivr currently reports <strong>0 hits</strong> for <code className="font-mono">{jsdOwner}/{jsdRepo}</code> up through{' '}
                    <code className="font-mono">{jsdStats.latestRecordedDate || 'yesterday'}</code>. Because jsDelivr batches stats every 24–48 hours, newly created repositories or today&rsquo;s uploads don&rsquo;t appear until the next daily batch. Click <strong>Demo with twbs/bootstrap</strong> above to see live populated charts.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                <div className="px-5 py-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Total Bandwidth ({jsdPeriod})
                  </div>
                  <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(jsdStats.bandwidthTotal)}
                  </div>
                </div>
                <div className="px-5 py-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Total CDN Hits ({jsdPeriod})
                  </div>
                  <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {jsdStats.hitsTotal.toLocaleString()}
                  </div>
                </div>
                <div className="px-5 py-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Files with Recorded Hits
                  </div>
                  <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {jsdStats.topFiles.length}
                  </div>
                </div>
              </div>

              {dailyJsDelivrBars.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Recent Daily Bandwidth Trend
                  </div>
                  <div className="flex h-36 items-end gap-1.5 pt-2">
                    {dailyJsDelivrBars.map((bar) => (
                      <div
                        key={bar.date}
                        title={`${bar.date}: ${formatBytes(bar.bytes)} (${bar.hits.toLocaleString()} hits)`}
                        className="flex flex-1 flex-col items-center gap-1.5"
                      >
                        <div className="flex h-28 w-full items-end">
                          <div
                            className="w-full rounded-t bg-blue-600/85 hover:bg-blue-600 dark:bg-blue-500/85"
                            style={{ height: `${bar.pct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[10px] text-slate-400">
                          {bar.date.slice(5)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                  Top Repository Files on jsDelivr
                </div>
                {jsdStats.topFiles.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No jsDelivr traffic recorded yet for this repository in the selected {jsdPeriod}.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">File Path</th>
                          <th className="px-4 py-2.5 font-medium">Branch / Ref</th>
                          <th className="px-4 py-2.5 text-right font-medium">Hits</th>
                          <th className="px-4 py-2.5 text-right font-medium">Bandwidth</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {jsdStats.topFiles.map((f) => (
                          <tr
                            key={`${f.version}:${f.name}`}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="px-4 py-2 font-mono text-slate-900 dark:text-slate-100">
                              {f.name}
                            </td>
                            <td className="px-4 py-2 font-mono text-slate-500">@{f.version}</td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {f.hits.toLocaleString()}
                            </td>
                            <td className="px-4 py-2 text-right font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                              {formatBytes(f.bandwidth)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: IMAGEKIT & CLOUDINARY ACCOUNT USAGE */}
      {subTab === 'hosts' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* ImageKit Usage Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  ImageKit 30-Day Account Usage
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Queries ImageKit Account Usage API via server proxy using your Private Key.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleFetchImageKitUsage()}
                disabled={isLoadingIk || !isHostsUnlocked || !hostCredentials?.imagekit?.privateKey}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {isLoadingIk ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Fetch Usage
              </button>
            </div>

            {!isHostsUnlocked && hostsVaultMeta && (
              <form
                onSubmit={handleInlineUnlockHosts}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950"
              >
                <Lock className="h-4 w-4 shrink-0 text-slate-400" />
                <input
                  type="password"
                  value={ikUnlockPass}
                  onChange={(e) => setIkUnlockPass(e.target.value)}
                  placeholder="Enter vault passphrase to unlock ImageKit key"
                  className="min-w-[180px] flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={isUnlockingVault}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600"
                >
                  <Unlock className="h-3 w-3" />
                  {isUnlockingVault ? 'Unlocking...' : 'Unlock'}
                </button>
              </form>
            )}

            {((!hostsVaultMeta && !hostCredentials?.imagekit?.privateKey) ||
              (isHostsUnlocked && !hostCredentials?.imagekit?.privateKey)) && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                Save your ImageKit Public &amp; Private keys in the <strong>ImageKit CDN</strong> sidebar tab first.
              </div>
            )}

            {ikError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {ikError}
              </div>
            )}

            {ikUsage && (
              <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Bandwidth Used (30d)
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(ikUsage.bandwidthBytes)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Media Library Storage
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(ikUsage.mediaLibraryStorageBytes)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Origin Cache Storage
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(ikUsage.originalCacheStorageBytes)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Extension / Video Units
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {ikUsage.extensionUnitsCount + ikUsage.videoProcessingUnitsCount}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Cloudinary Usage Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-2.5">
              <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Cloudinary Plan Usage Lookup
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Cloudinary Admin Usage API requires your API Key &amp; API Secret (held only in memory during this lookup, never saved).
                </p>
              </div>
            </div>

            <form onSubmit={handleFetchCloudinaryUsage} className="space-y-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={cldCloud}
                  onChange={(e) => setCldCloud(e.target.value)}
                  placeholder="Cloud Name"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={cldKey}
                  onChange={(e) => setCldKey(e.target.value)}
                  placeholder="API Key"
                  autoComplete="off"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="password"
                  value={cldSecret}
                  onChange={(e) => setCldSecret(e.target.value)}
                  placeholder="API Secret"
                  autoComplete="off"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <button
                type="submit"
                disabled={isLoadingCld}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {isLoadingCld ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Check Cloudinary Usage
              </button>
            </form>

            {cldError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                {cldError}
              </div>
            )}

            {cldUsage && (
              <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Bandwidth ({cldUsage.plan})
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(cldUsage.bandwidthUsedBytes)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Storage Used</div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(cldUsage.storageUsedBytes)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Requests</div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {cldUsage.requests.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Monthly Credits</div>
                  <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {cldUsage.creditsUsed.toFixed(2)} / {cldUsage.creditsLimit || '—'}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
