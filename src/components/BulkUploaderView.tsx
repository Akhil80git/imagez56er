import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FolderPlus,
  ImagePlus,
  Loader2,
  RotateCcw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { uploadImageToGitHub } from '../lib/githubApi';
import {
  formatBytes,
  getExtensionFromFilename,
  getStemFromFilename,
  processImageForUpload,
  sanitizeFileStem,
  sanitizeFolderPath,
} from '../lib/imageUtils';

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
}

interface BulkUploaderViewProps {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  canPush?: boolean;
  existingFolders: string[];
  recentFolders: string[];
  existingImageCountsByFolder: Record<string, number>;
  onUploadComplete: (uploadedFolder: string) => void;
  onNavigateRepo: () => void;
  onNavigateVault: () => void;
}

type NamingMode = 'prefix' | 'original';
type BatchCopyFormat = 'urls' | 'json' | 'markdown' | 'html';

const PRESET_CATEGORIES = ['shirt', 'pant', 'gift', 'shoes', 'accessories'];

export const BulkUploaderView: React.FC<BulkUploaderViewProps> = ({
  token,
  owner,
  repo,
  branch,
  canPush = true,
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
  const [convertToWebp, setConvertToWebp] = useState<boolean>(true);
  const [webpQuality, setWebpQuality] = useState<number>(85);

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

  const computeBatchStem = (indexInBatch: number, file: File): string => {
    if (namingMode === 'original') {
      return getStemFromFilename(file.name);
    }
    const cleanPrefix = sanitizeFileStem(prefixInput || cleanFolder.split('/').pop() || 'img');
    const num = startNumber + indexInBatch;
    const numStr = zeroPad ? String(num).padStart(2, '0') : String(num);
    return `${cleanPrefix}-${numStr}`;
  };

  const handleCategorySelect = (category: string) => {
    setFolderInput(category);
    const leaf = category.split('/').pop() || category;
    setPrefixInput(leaf);
    const existingCount = existingImageCountsByFolder[category] ?? 0;
    setStartNumber(existingCount + 1);
  };

  const applyBatchNamingToPending = (
    overrideMode?: NamingMode,
    overridePrefix?: string,
    overrideStart?: number,
    overridePad?: boolean
  ) => {
    const mode = overrideMode ?? namingMode;
    const pref = sanitizeFileStem(overridePrefix ?? (prefixInput || cleanFolder.split('/').pop() || 'img'));
    const start = overrideStart ?? startNumber;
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
      const existingPendingCount = prev.filter((q) => q.status !== 'done').length;
      const additions: QueuedUploadItem[] = imageFiles.map((file, idx) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        stem: computeBatchStem(existingPendingCount + idx, file),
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
    if (
      convertToWebp &&
      item.originalExt !== 'svg' &&
      item.originalExt !== 'gif'
    ) {
      return 'webp';
    }
    return item.originalExt;
  };

  const runUploadBatch = async (onlyFailed = false) => {
    if (!owner || !repo || isUploading) return;

    const targets = queue.filter((item) =>
      onlyFailed ? item.status === 'error' : item.status === 'pending' || item.status === 'error'
    );
    if (targets.length === 0) return;

    setIsUploading(true);
    let anySuccess = false;

    // GitHub Contents API commits sequentially to avoid branch ref conflicts
    for (const target of targets) {
      setQueue((prev) =>
        prev.map((q) => (q.id === target.id ? { ...q, status: 'uploading', error: undefined } : q))
      );

      try {
        const processed = await processImageForUpload(target.file, {
          convertToWebp,
          quality: webpQuality / 100,
        });

        const safeStem = sanitizeFileStem(target.stem);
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
                    min={1}
                    value={startNumber}
                    onChange={(e) => {
                      const val = Math.max(1, Number(e.target.value) || 1);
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

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Target path preview:{' '}
                <code className="font-mono text-slate-900 dark:text-slate-200">
                  {cleanFolder}/{namingMode === 'prefix' ? `${sanitizeFileStem(prefixInput || 'img')}-${zeroPad ? String(startNumber).padStart(2, '0') : startNumber}` : 'my-image'}.{convertToWebp ? 'webp' : 'jpg'}
                </code>
              </span>

              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={convertToWebp}
                    onChange={(e) => setConvertToWebp(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  Optimize to WebP
                </label>
                {convertToWebp && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="range"
                      min={55}
                      max={98}
                      value={webpQuality}
                      onChange={(e) => setWebpQuality(Number(e.target.value))}
                      aria-label="WebP compression quality"
                      className="h-1.5 w-20 accent-blue-600"
                    />
                    <span className="font-mono tabular-nums">{webpQuality}%</span>
                  </div>
                )}
              </div>
            </div>
          </div>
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
            {queue.map((item) => {
              const targetExt = getTargetExtension(item);
              const previewPath = `${cleanFolder}/${sanitizeFileStem(item.stem)}.${targetExt}`;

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
                              className="min-w-[160px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                            <span className="font-mono text-xs text-slate-500">.{targetExt}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="truncate max-w-[200px]">{item.file.name}</span>
                            <span>·</span>
                            <span className="font-mono tabular-nums">{formatBytes(item.file.size)}</span>
                            <span>·</span>
                            <span className="font-mono truncate">{previewPath}</span>
                          </div>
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
