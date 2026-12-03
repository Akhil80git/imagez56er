import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FolderPlus,
  Gauge,
  ImagePlus,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { uploadImageToGitHub, type RepoImageItem } from '../lib/githubApi';
import {
  formatBytes,
  getExtensionFromFilename,
  getStemFromFilename,
  JSDELIVR_MAX_BYTES,
  processImageForUpload,
  sanitizeFileStem,
  sanitizeFolderPath,
  type EnhanceOutputFormat,
  type ImageProcessMode,
  type ProcessImageOptions,
} from '../lib/imageUtils';

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getNextSafeStartNumber(
  folder: string,
  prefix: string,
  existingImages: RepoImageItem[],
  queueItems: QueuedUploadItem[]
): number {
  const cleanPref = sanitizeFileStem(prefix || folder.split('/').pop() || 'img');
  const pattern = new RegExp(`^${escapeRegExp(cleanPref)}-(\\d+)$`, 'i');
  let maxNum = 0;

  for (const img of existingImages) {
    if (img.folder !== folder) continue;
    const dotIdx = img.name.lastIndexOf('.');
    const stem = (dotIdx > 0 ? img.name.slice(0, dotIdx) : img.name).toLowerCase();
    const match = stem.match(pattern);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }

  for (const q of queueItems) {
    if (q.status === 'done' || q.status === 'uploading') {
      const uploadedFolder = q.uploadedPath ? q.uploadedPath.split('/').slice(0, -1).join('/') : folder;
      if (uploadedFolder !== folder) continue;
      const stem = sanitizeFileStem(q.stem);
      const match = stem.match(pattern);
      if (match) {
        const n = Number.parseInt(match[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
  }

  return maxNum + 1;
}

export interface QueuedUploadItem {
  id: string;
  file: File;
  previewUrl: string;
  stem: string;
  originalExt: string;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
  cdnUrl?: string;
  rawUrl?: string;
  uploadedPath?: string;
  finalBytes?: number;
  estimatedBytes?: number;
  estimatedDims?: string;
  isEstimating?: boolean;
}

interface BulkUploaderViewProps {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  canPush?: boolean;
  existingImages: RepoImageItem[];
  existingFolders: string[];
  recentFolders: string[];
  existingImageCountsByFolder: Record<string, number>;
  onUploadComplete: (uploadedFolder: string) => void;
  onNavigateRepo: () => void;
  onNavigateVault: () => void;
}

type NamingMode = 'prefix' | 'original';
type BatchCopyFormat = 'urls' | 'json' | 'markdown' | 'html';
type SizeUnit = 'KB' | 'MB';

const PRESET_CATEGORIES = ['shirt', 'pant', 'gift', 'shoes', 'accessories'];

export const BulkUploaderView: React.FC<BulkUploaderViewProps> = ({
  token,
  owner,
  repo,
  branch,
  canPush = true,
  existingImages,
  existingFolders,
  recentFolders,
  existingImageCountsByFolder,
  onUploadComplete,
  onNavigateRepo,
  onNavigateVault,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const queueRef = useRef<QueuedUploadItem[]>([]);

  const [folderInput, setFolderInput] = useState<string>('shirt');
  const [namingMode, setNamingMode] = useState<NamingMode>('prefix');
  const [prefixInput, setPrefixInput] = useState<string>('shirt');
  const [startNumber, setStartNumber] = useState<number>(1);
  const [zeroPad, setZeroPad] = useState<boolean>(false);

  // Image quality, resolution, and size controls
  const [processMode, setProcessMode] = useState<ImageProcessMode>('optimize-webp');
  const [webpQuality, setWebpQuality] = useState<number>(85);
  const [scaleFactor, setScaleFactor] = useState<number>(2);
  const [enhanceFormat, setEnhanceFormat] = useState<EnhanceOutputFormat>('png');
  const [sharpenAmount, setSharpenAmount] = useState<number>(40);
  const [useTargetSize, setUseTargetSize] = useState<boolean>(false);
  const [targetSizeValue, setTargetSizeValue] = useState<string>('5');
  const [targetSizeUnit, setTargetSizeUnit] = useState<SizeUnit>('MB');

  const [queue, setQueue] = useState<QueuedUploadItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedBatch, setCopiedBatch] = useState(false);
  const [batchFormat, setBatchFormat] = useState<BatchCopyFormat>('urls');

  queueRef.current = queue;

  useEffect(() => {
    return () => {
      for (const item of queueRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const cleanFolder = sanitizeFolderPath(folderInput) || 'assets';
  const suggestedFolders = Array.from(
    new Set([...existingFolders, ...recentFolders, ...PRESET_CATEGORIES])
  ).filter((f) => f && f !== 'root');

  const minSafeStart = getNextSafeStartNumber(cleanFolder, prefixInput, existingImages, queue);

  const usedStemsInFolder = new Set<string>();
  for (const img of existingImages) {
    if (img.folder === cleanFolder) {
      const dotIdx = img.name.lastIndexOf('.');
      const stem = (dotIdx > 0 ? img.name.slice(0, dotIdx) : img.name).toLowerCase();
      usedStemsInFolder.add(stem);
    }
  }
  for (const q of queue) {
    if (q.status === 'done' || q.status === 'uploading') {
      const uploadedFolder = q.uploadedPath ? q.uploadedPath.split('/').slice(0, -1).join('/') : cleanFolder;
      if (uploadedFolder === cleanFolder) {
        usedStemsInFolder.add(sanitizeFileStem(q.stem));
      }
    }
  }

  const doneOrUploadingCount = queue.filter((q) => q.status === 'done' || q.status === 'uploading').length;

  // Automatically advance startNumber & renumber pending queue items whenever folder, prefix, or repo files change
  useEffect(() => {
    const nextSafe = getNextSafeStartNumber(cleanFolder, prefixInput, existingImages, queueRef.current);
    setStartNumber(nextSafe);
    if (namingMode === 'prefix') {
      const pref = sanitizeFileStem(prefixInput || cleanFolder.split('/').pop() || 'img');
      let pendingIdx = 0;
      setQueue((prev) =>
        prev.map((item) => {
          if (item.status === 'done' || item.status === 'uploading') {
            return item;
          }
          const num = nextSafe + pendingIdx;
          pendingIdx += 1;
          return {
            ...item,
            stem: `${pref}-${zeroPad ? String(num).padStart(2, '0') : String(num)}`,
          };
        })
      );
    }
  }, [cleanFolder, prefixInput, existingImages, doneOrUploadingCount, namingMode, zeroPad]);

  const parsedTargetBytes = (() => {
    if (!useTargetSize) return null;
    const num = Number(targetSizeValue);
    if (!Number.isFinite(num) || num <= 0) return null;
    return targetSizeUnit === 'MB' ? Math.round(num * 1024 * 1024) : Math.round(num * 1024);
  })();

  const exceedsJsDelivrLimit = Boolean(parsedTargetBytes && parsedTargetBytes > JSDELIVR_MAX_BYTES);

  const buildProcessOptions = (): ProcessImageOptions => ({
    mode: processMode,
    quality: processMode === 'optimize-webp' ? webpQuality / 100 : 0.96,
    scaleFactor,
    outputFormat: enhanceFormat,
    sharpenAmount: sharpenAmount / 100,
    targetSizeBytes: processMode === 'enhance-upscale' ? parsedTargetBytes : null,
  });

  // Invalidate cached estimates when processing settings change
  useEffect(() => {
    setQueue((prev) =>
      prev.some((item) => item.estimatedBytes !== undefined)
        ? prev.map((item) => ({ ...item, estimatedBytes: undefined, estimatedDims: undefined }))
        : prev
    );
  }, [processMode, webpQuality, scaleFactor, enhanceFormat, sharpenAmount, useTargetSize, targetSizeValue, targetSizeUnit]);

  const computeBatchStem = (indexInBatch: number, file: File, baseStart?: number): string => {
    if (namingMode === 'original') {
      return getStemFromFilename(file.name);
    }
    const cleanPrefix = sanitizeFileStem(prefixInput || cleanFolder.split('/').pop() || 'img');
    const num = (baseStart ?? Math.max(startNumber, minSafeStart)) + indexInBatch;
    const numStr = zeroPad ? String(num).padStart(2, '0') : String(num);
    return `${cleanPrefix}-${numStr}`;
  };

  const handleCategorySelect = (category: string) => {
    setFolderInput(category);
    const leaf = category.split('/').pop() || category;
    setPrefixInput(leaf);
  };

  const applyBatchNamingToPending = (
    overrideMode?: NamingMode,
    overridePrefix?: string,
    overrideStart?: number,
    overridePad?: boolean
  ) => {
    const mode = overrideMode ?? namingMode;
    const rawPref = overridePrefix ?? prefixInput;
    const pref = sanitizeFileStem(rawPref || cleanFolder.split('/').pop() || 'img');
    const safeMin = getNextSafeStartNumber(cleanFolder, rawPref, existingImages, queueRef.current);
    const start = Math.max(safeMin, overrideStart ?? startNumber);
    const pad = overridePad ?? zeroPad;

    let pendingIdx = 0;
    setQueue((prev) =>
      prev.map((item) => {
        if (item.status === 'done' || item.status === 'uploading') {
          return item;
        }
        const nextStem =
          mode === 'original'
            ? getStemFromFilename(item.file.name)
            : `${pref}-${pad ? String(start + pendingIdx).padStart(2, '0') : String(start + pendingIdx)}`;
        pendingIdx += 1;
        return { ...item, stem: nextStem };
      })
    );
  };

  const addFilesToQueue = (files: FileList | File[]) => {
    const imageFiles = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)$/i.test(f.name)
    );
    if (imageFiles.length === 0) return;

    setQueue((prev) => {
      const safeStart = Math.max(
        startNumber,
        getNextSafeStartNumber(cleanFolder, prefixInput, existingImages, prev)
      );
      const existingPendingCount = prev.filter((q) => q.status === 'pending' || q.status === 'error').length;
      const additions: QueuedUploadItem[] = imageFiles.map((file, idx) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        stem: computeBatchStem(existingPendingCount + idx, file, safeStart),
        originalExt: getExtensionFromFilename(file.name),
        status: 'pending',
      }));
      return [...prev, ...additions];
    });
  };

  const removeQueueItem = (id: string) => {
    setQueue((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const clearCompleted = () => {
    setQueue((prev) => {
      for (const item of prev) {
        if (item.status === 'done') {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      return prev.filter((item) => item.status !== 'done');
    });
  };

  const clearAllQueue = () => {
    for (const item of queue) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setQueue([]);
  };

  const updateItemStem = (id: string, value: string) => {
    setQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, stem: value } : item))
    );
  };

  const getTargetExtension = (item: QueuedUploadItem): string => {
    if (item.originalExt === 'svg' || item.originalExt === 'gif') {
      return item.originalExt;
    }
    if (processMode === 'optimize-webp') {
      return 'webp';
    }
    if (processMode === 'enhance-upscale') {
      return enhanceFormat === 'jpeg' ? 'jpg' : enhanceFormat;
    }
    return item.originalExt;
  };

  const estimateSingleItem = async (id: string) => {
    const target = queue.find((item) => item.id === id);
    if (!target) return;

    setQueue((prev) =>
      prev.map((q) => (q.id === id ? { ...q, isEstimating: true } : q))
    );

    try {
      const processed = await processImageForUpload(target.file, buildProcessOptions());
      setQueue((prev) =>
        prev.map((q) =>
          q.id === id
            ? {
                ...q,
                isEstimating: false,
                estimatedBytes: processed.sizeBytes,
                estimatedDims:
                  processed.width > 0 && processed.height > 0
                    ? `${processed.width}×${processed.height}`
                    : undefined,
              }
            : q
        )
      );
    } catch {
      setQueue((prev) =>
        prev.map((q) => (q.id === id ? { ...q, isEstimating: false } : q))
      );
    }
  };

  const runUploadBatch = async (onlyFailed = false) => {
    if (!owner || !repo || isUploading) return;

    const targets = queue.filter((item) =>
      onlyFailed ? item.status === 'error' : item.status === 'pending' || item.status === 'error'
    );
    if (targets.length === 0) return;

    setIsUploading(true);
    let anySuccess = false;
    const processOpts = buildProcessOptions();

    const seenInBatch = new Set<string>(usedStemsInFolder);

    // GitHub Contents API commits sequentially to avoid branch ref conflicts
    for (const target of targets) {
      const safeStem = sanitizeFileStem(target.stem);
      if (seenInBatch.has(safeStem)) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === target.id
              ? {
                  ...q,
                  status: 'error',
                  error: `Filename "${safeStem}" already exists in ${cleanFolder}/. Rename it or click Prefix + Number to auto-assign #${minSafeStart}+.`,
                }
              : q
          )
        );
        continue;
      }
      seenInBatch.add(safeStem);

      setQueue((prev) =>
        prev.map((q) => (q.id === target.id ? { ...q, status: 'uploading', error: undefined } : q))
      );

      try {
        const processed = await processImageForUpload(target.file, processOpts);
        const fileName = `${safeStem}.${processed.extension}`;
        const fullPath = `${cleanFolder}/${fileName}`;

        const res = await uploadImageToGitHub({
          token,
          owner,
          repo,
          branch,
          fullPath,
          base64Content: processed.base64,
          commitMessage: `Add ${fullPath} via GitCDN Studio`,
        });

        anySuccess = true;
        setQueue((prev) =>
          prev.map((q) =>
            q.id === target.id
              ? {
                  ...q,
                  status: 'done',
                  cdnUrl: res.cdnUrl,
                  rawUrl: res.rawUrl,
                  uploadedPath: fullPath,
                  finalBytes: processed.sizeBytes,
                  estimatedDims:
                    processed.width > 0 && processed.height > 0
                      ? `${processed.width}×${processed.height}`
                      : q.estimatedDims,
                }
              : q
          )
        );
      } catch (err) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === target.id
              ? {
                  ...q,
                  status: 'error',
                  error: err instanceof Error ? err.message : 'Upload failed',
                }
              : q
          )
        );
      }
    }

    setIsUploading(false);
    if (anySuccess) {
      onUploadComplete(cleanFolder);
    }
  };

  const copySingleUrl = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
  };

  const uploadedItems = queue.filter((q) => q.status === 'done' && q.cdnUrl);
  const pendingCount = queue.filter((q) => q.status === 'pending' || q.status === 'error').length;
  const errorCount = queue.filter((q) => q.status === 'error').length;

  const handleCopyBatchUrls = async () => {
    if (uploadedItems.length === 0) return;
    let payload = '';
    if (batchFormat === 'urls') {
      payload = uploadedItems.map((i) => i.cdnUrl).join('\n');
    } else if (batchFormat === 'json') {
      payload = JSON.stringify(
        uploadedItems.map((i) => ({
          name: i.stem,
          path: i.uploadedPath,
          cdnUrl: i.cdnUrl,
        })),
        null,
        2
      );
    } else if (batchFormat === 'markdown') {
      payload = uploadedItems.map((i) => `![${i.stem}](${i.cdnUrl})`).join('\n');
    } else {
      payload = uploadedItems
        .map((i) => `<img src="${i.cdnUrl}" alt="${i.stem}" loading="lazy" />`)
        .join('\n');
    }

    await navigator.clipboard.writeText(payload);
    setCopiedBatch(true);
    setTimeout(() => setCopiedBatch(false), 1800);
  };

  if (!owner || !repo) {
    return (
      <div className="max-w-2xl rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <UploadCloud className="mx-auto h-10 w-10 text-slate-400" />
        <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
          Select a GitHub Repository First
        </h3>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Choose an existing public repository or create a new MIT-licensed repository before uploading images.
        </p>
        <button
          type="button"
          onClick={onNavigateRepo}
          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          Configure Repository
        </button>
      </div>
    );
  }

  const previewExt =
    processMode === 'optimize-webp'
      ? 'webp'
      : processMode === 'enhance-upscale'
        ? enhanceFormat === 'jpeg'
          ? 'jpg'
          : enhanceFormat
        : 'jpg';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Bulk Image Uploader
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Upload 1, 8, or dozens of images into custom category folders like <span className="font-mono text-slate-900 dark:text-slate-200">shirt</span>, <span className="font-mono text-slate-900 dark:text-slate-200">pant</span>, or <span className="font-mono text-slate-900 dark:text-slate-200">gift</span> with instant jsDelivr CDN links.
          </p>
        </div>
      </div>

      {!canPush && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              Your current token only has <strong>read access</strong> to <span className="font-mono">{owner}/{repo}</span>. In GitHub Fine-grained PAT settings, set <strong>Repository access</strong> to &ldquo;All repositories&rdquo; (or select this repo) and set <strong>Contents</strong> permission to <strong>Read and write</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={onNavigateVault}
            className="rounded-lg bg-amber-900 px-3 py-1.5 font-medium text-white hover:bg-amber-800 whitespace-nowrap shrink-0 dark:bg-amber-600 dark:hover:bg-amber-500"
          >
            Update Token
          </button>
        </div>
      )}

      {/* Category Folder & Naming Rules Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Folder / Category */}
          <div className="lg:col-span-5 space-y-2.5">
            <label htmlFor="folder-category" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Category / Folder Path
            </label>
            <div className="relative">
              <FolderPlus className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="folder-category"
                type="text"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="e.g. shirt, pant, gift, summer/tees"
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {suggestedFolders.slice(0, 8).map((cat) => {
                const isActive = cleanFolder === cat;
                const count = existingImageCountsByFolder[cat] ?? 0;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => handleCategorySelect(cat)}
                    className={`rounded-md px-2.5 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-slate-900 text-white dark:bg-blue-600'
                        : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    {cat}
                    {count > 0 ? ` (${count})` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Batch Naming Mode */}
          <div className="lg:col-span-7 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                File Naming Strategy
              </span>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setNamingMode('prefix');
                    applyBatchNamingToPending('prefix');
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    namingMode === 'prefix'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Prefix + Number
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNamingMode('original');
                    applyBatchNamingToPending('original');
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    namingMode === 'original'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Original Names
                </button>
              </div>
            </div>

            {namingMode === 'prefix' ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="min-w-[140px] flex-1">
                  <input
                    type="text"
                    aria-label="Filename prefix"
                    value={prefixInput}
                    onChange={(e) => {
                      setPrefixInput(e.target.value);
                      applyBatchNamingToPending('prefix', e.target.value);
                    }}
                    placeholder="Prefix (e.g. shirt)"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <label htmlFor="start-num" className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    Start #
                  </label>
                  <input
                    id="start-num"
                    type="number"
                    min={minSafeStart}
                    value={Math.max(minSafeStart, startNumber)}
                    onChange={(e) => {
                      const raw = Number(e.target.value) || minSafeStart;
                      const val = Math.max(minSafeStart, raw);
                      setStartNumber(val);
                      applyBatchNamingToPending('prefix', prefixInput, val);
                    }}
                    className="w-16 rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:text-slate-300 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={zeroPad}
                    onChange={(e) => {
                      setZeroPad(e.target.checked);
                      applyBatchNamingToPending('prefix', prefixInput, startNumber, e.target.checked);
                    }}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>01, 02</span>
                </label>
                {queue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => applyBatchNamingToPending()}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Re-apply Names
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                Each file keeps its original name converted to a clean URL-safe slug (editable per row below).
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Target path preview:{' '}
                <code className="font-mono text-slate-900 dark:text-slate-200">
                  {cleanFolder}/{namingMode === 'prefix' ? `${sanitizeFileStem(prefixInput || 'img')}-${zeroPad ? String(Math.max(minSafeStart, startNumber)).padStart(2, '0') : Math.max(minSafeStart, startNumber)}` : 'my-image'}.{previewExt}
                </code>
              </span>
              {namingMode === 'prefix' && minSafeStart > 1 && (
                <span className="font-mono text-[11px] font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
                  1–{minSafeStart - 1} already used · locked min #{minSafeStart}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Quality, Upscaling & Target Size Controls */}
        <div className="border-t border-slate-200 pt-4 space-y-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
              <span>Resolution, Quality & File Size Mode</span>
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {(
                [
                  { id: 'optimize-webp', label: 'Optimize WebP (Smaller)' },
                  { id: 'enhance-upscale', label: 'Enhance & Upscale (Higher)' },
                  { id: 'original', label: 'Original File' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setProcessMode(opt.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    processMode === opt.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {processMode === 'optimize-webp' && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-950">
              <span className="text-slate-600 dark:text-slate-400">
                Compresses images to lightweight WebP for fast ecommerce page loads.
              </span>
              <div className="flex items-center gap-2.5">
                <label htmlFor="webp-quality" className="font-medium text-slate-700 dark:text-slate-300">
                  Quality
                </label>
                <input
                  id="webp-quality"
                  type="range"
                  min={50}
                  max={98}
                  value={webpQuality}
                  onChange={(e) => setWebpQuality(Number(e.target.value))}
                  className="h-1.5 w-28 accent-blue-600"
                />
                <span className="w-9 text-right font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                  {webpQuality}%
                </span>
              </div>
            </div>
          )}

          {processMode === 'enhance-upscale' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-4 dark:border-slate-800 dark:bg-slate-950">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {/* Upscale Multiplier */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Resolution Upscale
                  </div>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 6].map((factor) => (
                      <button
                        key={factor}
                        type="button"
                        onClick={() => setScaleFactor(factor)}
                        className={`flex-1 rounded-md py-1.5 font-mono text-xs font-medium transition-colors ${
                          scaleFactor === factor
                            ? 'bg-slate-900 text-white dark:bg-blue-600'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {factor}x
                      </button>
                    ))}
                  </div>
                </div>

                {/* Output Format */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Output Format
                  </div>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'png', label: 'PNG Lossless' },
                        { id: 'jpeg', label: 'JPEG Max' },
                        { id: 'webp', label: 'WebP Max' },
                      ] as const
                    ).map((fmt) => (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setEnhanceFormat(fmt.id)}
                        className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          enhanceFormat === fmt.id
                            ? 'bg-slate-900 text-white dark:bg-blue-600'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Edge Sharpening */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Edge Crispness (Sharpen)
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {sharpenAmount}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sharpenAmount}
                    onChange={(e) => setSharpenAmount(Number(e.target.value))}
                    aria-label="Edge crispness sharpening"
                    className="h-1.5 w-full accent-blue-600"
                  />
                </div>
              </div>

              {/* Custom Target Size */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={useTargetSize}
                      onChange={(e) => setUseTargetSize(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>Custom Target Size</span>
                  </label>

                  {useTargetSize && (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                        <input
                          type="number"
                          min={50}
                          step={targetSizeUnit === 'MB' ? 0.5 : 50}
                          value={targetSizeValue}
                          onChange={(e) => setTargetSizeValue(e.target.value)}
                          aria-label="Target file size"
                          className="w-20 px-2.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                        />
                        <select
                          aria-label="Size unit"
                          value={targetSizeUnit}
                          onChange={(e) => setTargetSizeUnit(e.target.value as SizeUnit)}
                          className="border-l border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <option value="KB">KB</option>
                          <option value="MB">MB</option>
                        </select>
                      </div>

                      <div className="flex items-center gap-1">
                        {[
                          { v: '500', u: 'KB' as const, label: '500 KB' },
                          { v: '2', u: 'MB' as const, label: '2 MB' },
                          { v: '5', u: 'MB' as const, label: '5 MB' },
                          { v: '10', u: 'MB' as const, label: '10 MB' },
                          { v: '20', u: 'MB' as const, label: '20 MB' },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              setTargetSizeValue(preset.v);
                              setTargetSizeUnit(preset.u);
                            }}
                            className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Max 6400px canvas upscale · jsDelivr serves up to 20 MB per file
                </span>
              </div>

              {exceedsJsDelivrLimit && (
                <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Target exceeds 20 MB: jsDelivr CDN does not cache files larger than 20 MB (you would have to use GitHub Raw URL instead).
                  </span>
                </div>
              )}
            </div>
          )}

          {processMode === 'original' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              Uploads the exact original image file untouched without resizing or recompression.
            </div>
          )}
        </div>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files?.length) {
            addFilesToQueue(e.dataTransfer.files);
          }
        }}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
          isDragging
            ? 'border-blue-600 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/30'
            : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50/60 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600 dark:hover:bg-slate-900/80'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              addFilesToQueue(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
          <ImagePlus className="h-5 w-5" />
        </div>
        <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
          Drop 1, 8, or any number of images here, or click to browse
        </div>
        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Supports PNG, JPG, WebP, GIF, SVG, AVIF · Uploading into{' '}
          <span className="font-mono text-slate-700 dark:text-slate-300">
            {owner}/{repo}/{cleanFolder}
          </span>
        </div>
      </div>

      {/* Queue List & Batch Controls */}
      {queue.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          {/* Action Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div className="flex items-center gap-3 text-sm">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Upload Queue <span className="font-mono text-xs font-normal text-slate-500 tabular-nums">({queue.length})</span>
              </span>
              {uploadedItems.length > 0 && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="text-xs font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
                    {uploadedItems.length} live on jsDelivr
                  </span>
                </>
              )}
              {errorCount > 0 && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="text-xs font-medium text-red-600 tabular-nums dark:text-red-400">
                    {errorCount} failed
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {uploadedItems.length > 0 && (
                <div className="flex items-center overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
                  <select
                    aria-label="Copy format"
                    value={batchFormat}
                    onChange={(e) => setBatchFormat(e.target.value as BatchCopyFormat)}
                    className="bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value="urls">URLs</option>
                    <option value="json">JSON</option>
                    <option value="html">HTML &lt;img&gt;</option>
                    <option value="markdown">Markdown</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleCopyBatchUrls}
                    className="inline-flex items-center gap-1.5 border-l border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    {copiedBatch ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedBatch ? 'Copied All' : `Copy All (${uploadedItems.length})`}
                  </button>
                </div>
              )}

              {errorCount > 0 && !isUploading && (
                <button
                  type="button"
                  onClick={() => void runUploadBatch(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 whitespace-nowrap shrink-0 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry Failed
                </button>
              )}

              {uploadedItems.length > 0 && !isUploading && (
                <button
                  type="button"
                  onClick={clearCompleted}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Clear Uploaded
                </button>
              )}

              {!isUploading && (
                <button
                  type="button"
                  onClick={clearAllQueue}
                  aria-label="Clear queue"
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void runUploadBatch(false)}
                disabled={isUploading || pendingCount === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Uploading...
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-3.5 w-3.5" />
                    Upload {pendingCount > 0 ? `(${pendingCount})` : 'All'}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Queue Rows */}
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {queue.map((item, idx) => {
              const targetExt = getTargetExtension(item);
              const safeStem = sanitizeFileStem(item.stem);
              const previewPath = `${cleanFolder}/${safeStem}.${targetExt}`;
              const collidesWithExisting =
                item.status !== 'done' &&
                item.status !== 'uploading' &&
                (usedStemsInFolder.has(safeStem) ||
                  queue.some(
                    (other, otherIdx) =>
                      otherIdx < idx &&
                      other.status !== 'done' &&
                      sanitizeFileStem(other.stem) === safeStem
                  ));

              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <img
                      src={item.previewUrl}
                      alt={item.stem}
                      className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      {item.status === 'done' && item.cdnUrl ? (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                              {item.uploadedPath}
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Live
                            </span>
                          </div>
                          <div className="font-mono text-xs text-blue-600 truncate dark:text-blue-400">
                            {item.cdnUrl}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs text-slate-400">{cleanFolder}/</span>
                            <input
                              type="text"
                              value={item.stem}
                              disabled={item.status === 'uploading'}
                              onChange={(e) => updateItemStem(item.id, e.target.value)}
                              aria-label={`Filename for ${item.file.name}`}
                              className={`min-w-[160px] rounded border px-2 py-1 font-mono text-xs font-medium focus:outline-none ${
                                collidesWithExisting
                                  ? 'border-red-400 bg-red-50 text-red-900 focus:border-red-600 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200'
                                  : 'border-slate-200 bg-white text-slate-900 focus:border-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'
                              }`}
                            />
                            <span className="font-mono text-xs text-slate-500">.{targetExt}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="truncate max-w-[180px]">{item.file.name}</span>
                            <span>·</span>
                            <span className="font-mono tabular-nums">
                              {formatBytes(item.file.size)}
                              {item.estimatedBytes !== undefined && (
                                <span className="text-slate-900 dark:text-slate-100">
                                  {' → '}
                                  {formatBytes(item.estimatedBytes)}
                                  {item.estimatedDims ? ` (${item.estimatedDims})` : ''}
                                </span>
                              )}
                            </span>
                            <span>·</span>
                            <span className="font-mono truncate">{previewPath}</span>
                          </div>
                          {collidesWithExisting && (
                            <div className="flex items-center gap-2 text-xs text-red-600 dark:text-red-400">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                &ldquo;{safeStem}&rdquo; already exists in {cleanFolder}/. Rename it to avoid duplicate conflict.
                              </span>
                            </div>
                          )}
                        </>
                      )}

                      {item.status === 'error' && item.error && (
                        <div className="space-y-1.5">
                          <div className="flex items-start gap-1.5 text-xs text-red-600 dark:text-red-400">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{item.error}</span>
                          </div>
                          {/personal access token|403|write|permission/i.test(item.error) && (
                            <div className="flex flex-wrap items-center gap-2 pl-5">
                              <button
                                type="button"
                                onClick={onNavigateVault}
                                className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                              >
                                Update Token in Vault
                              </button>
                              <a
                                href="https://github.com/settings/tokens/new?description=GitCDN%20Studio&scopes=public_repo"
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                              >
                                Create Classic Token (public_repo pre-selected) →
                              </a>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    {item.status !== 'done' && item.status !== 'uploading' && processMode !== 'original' && (
                      <button
                        type="button"
                        disabled={item.isEstimating}
                        onClick={() => void estimateSingleItem(item.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <Gauge className="h-3.5 w-3.5" />
                        {item.isEstimating ? 'Testing...' : 'Test Size'}
                      </button>
                    )}

                    {item.status === 'uploading' && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Uploading
                      </span>
                    )}

                    {item.status === 'done' && item.cdnUrl && (
                      <>
                        <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                          {item.finalBytes ? formatBytes(item.finalBytes) : ''}
                          {item.estimatedDims ? ` · ${item.estimatedDims}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copySingleUrl(item.id, item.cdnUrl!)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                        >
                          {copiedId === item.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy jsDelivr
                            </>
                          )}
                        </button>
                      </>
                    )}

                    {item.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => removeQueueItem(item.id)}
                        aria-label={`Remove ${item.stem}`}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
