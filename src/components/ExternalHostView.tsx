import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FolderPlus,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlock,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  EncryptedHostsVaultRecord,
  ExternalHostCredentials,
} from '../lib/cryptoVault';
import {
  uploadToCloudinary,
  uploadToImageKit,
  uploadToImgBB,
  type ExternalProviderId,
  type ExternalUploadRecord,
} from '../lib/externalHostsApi';
import {
  formatBytes,
  getExtensionFromFilename,
  getStemFromFilename,
  processImageForUpload,
  sanitizeFileStem,
  sanitizeFolderPath,
  type EnhanceOutputFormat,
  type ImageProcessMode,
  type ProcessImageOptions,
} from '../lib/imageUtils';

interface ExternalHostViewProps {
  provider: ExternalProviderId;
  hostsVaultMeta: EncryptedHostsVaultRecord | null;
  hostCredentials: ExternalHostCredentials | null;
  isHostsUnlocked: boolean;
  hasSessionPassphrase: boolean;
  history: ExternalUploadRecord[];
  onSaveCredentials: (creds: ExternalHostCredentials, passphrase?: string) => Promise<void>;
  onUnlockHosts: (passphrase: string) => Promise<void>;
  onLockHosts: () => void;
  onClearHosts: () => void;
  onAddHistoryRecords: (records: ExternalUploadRecord[]) => void;
  onDeleteHistoryRecord: (id: string) => void;
}

interface ProviderQueueItem {
  id: string;
  file: File;
  previewUrl: string;
  stem: string;
  originalExt: string;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
  url?: string;
  deleteUrl?: string;
  finalBytes?: number;
  dims?: string;
}

type NamingMode = 'prefix' | 'original';
type BatchCopyFormat = 'urls' | 'json' | 'markdown' | 'html';
type SizeUnit = 'KB' | 'MB';

const PRESET_CATEGORIES = ['shirt', 'pant', 'gift', 'shoes', 'accessories'];

const PROVIDER_META: Record<
  ExternalProviderId,
  {
    name: string;
    subtitle: string;
    signupUrl: string;
    signupLabel: string;
    maxSizeLabel: string;
    maxBytes: number;
    supportsFolders: boolean;
  }
> = {
  imgbb: {
    name: 'ImgBB Direct Upload',
    subtitle:
      'Free instant image hosting up to 32 MB per file. Generates direct i.ibb.co URLs and delete links using your ImgBB API key.',
    signupUrl: 'https://api.imgbb.com/',
    signupLabel: 'Get Free ImgBB API Key',
    maxSizeLabel: '32 MB',
    maxBytes: 32 * 1024 * 1024,
    supportsFolders: false,
  },
  imagekit: {
    name: 'ImageKit CDN Upload',
    subtitle:
      'Free CDN & real-time image optimization (20 GB/month bandwidth) with folder support. Signed locally in your browser using HMAC-SHA1.',
    signupUrl: 'https://imagekit.io/registration',
    signupLabel: 'Create Free ImageKit Account',
    maxSizeLabel: '25 MB',
    maxBytes: 25 * 1024 * 1024,
    supportsFolders: true,
  },
  cloudinary: {
    name: 'Cloudinary Unsigned CDN',
    subtitle:
      'Free global CDN hosting & transformations with folder organization using your Cloud Name and an Unsigned Upload Preset.',
    signupUrl: 'https://cloudinary.com/users/register_free',
    signupLabel: 'Create Free Cloudinary Account',
    maxSizeLabel: '10 MB (free plan)',
    maxBytes: 10 * 1024 * 1024,
    supportsFolders: true,
  },
};

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getNextSafeProviderStartNumber(
  provider: ExternalProviderId,
  folder: string,
  prefix: string,
  history: ExternalUploadRecord[],
  queueItems: ProviderQueueItem[],
  supportsFolders: boolean
): number {
  const cleanPref = sanitizeFileStem(prefix || folder.split('/').pop() || 'img');
  const pattern = new RegExp(`^${escapeRegExp(cleanPref)}-(\\d+)$`, 'i');
  let maxNum = 0;

  for (const item of history) {
    if (item.provider !== provider) continue;
    if (supportsFolders && item.folder !== folder) continue;
    const stem = sanitizeFileStem(item.name.replace(/\.[^.]+$/, ''));
    const match = stem.match(pattern);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }

  for (const q of queueItems) {
    if (q.status === 'done' || q.status === 'uploading') {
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

export const ExternalHostView: React.FC<ExternalHostViewProps> = ({
  provider,
  hostsVaultMeta,
  hostCredentials,
  isHostsUnlocked,
  hasSessionPassphrase,
  history,
  onSaveCredentials,
  onUnlockHosts,
  onLockHosts,
  onClearHosts,
  onAddHistoryRecords,
  onDeleteHistoryRecord,
}) => {
  const meta = PROVIDER_META[provider];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const queueRef = useRef<ProviderQueueItem[]>([]);

  // Unlock / Config states
  const [unlockPass, setUnlockPass] = useState('');
  const [savePass, setSavePass] = useState('');
  const [confirmSavePass, setConfirmSavePass] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSavingCreds, setIsSavingCreds] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [showConfigForm, setShowConfigForm] = useState(false);
  const [confirmClearVault, setConfirmClearVault] = useState(false);

  // Provider credential fields
  const [imgbbApiKey, setImgbbApiKey] = useState('');
  const [showSecrets, setShowSecrets] = useState(false);
  const [ikPublicKey, setIkPublicKey] = useState('');
  const [ikPrivateKey, setIkPrivateKey] = useState('');
  const [ikUrlEndpoint, setIkUrlEndpoint] = useState('');
  const [ikUseUniqueName, setIkUseUniqueName] = useState(false);
  const [cldCloudName, setCldCloudName] = useState('');
  const [cldUploadPreset, setCldUploadPreset] = useState('');

  // ImgBB expiration option
  const [imgbbExpiration, setImgbbExpiration] = useState<number>(0);

  // Naming & Upload options
  const [folderInput, setFolderInput] = useState<string>('shirt');
  const [namingMode, setNamingMode] = useState<NamingMode>('prefix');
  const [prefixInput, setPrefixInput] = useState<string>('shirt');
  const [startNumber, setStartNumber] = useState<number>(1);
  const [zeroPad, setZeroPad] = useState<boolean>(false);

  const [processMode, setProcessMode] = useState<ImageProcessMode>('optimize-webp');
  const [webpQuality, setWebpQuality] = useState<number>(85);
  const [scaleFactor, setScaleFactor] = useState<number>(2);
  const [enhanceFormat, setEnhanceFormat] = useState<EnhanceOutputFormat>('png');
  const [sharpenAmount, setSharpenAmount] = useState<number>(40);
  const [useTargetSize, setUseTargetSize] = useState<boolean>(false);
  const [targetSizeValue, setTargetSizeValue] = useState<string>('5');
  const [targetSizeUnit, setTargetSizeUnit] = useState<SizeUnit>('MB');

  const [queue, setQueue] = useState<ProviderQueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedBatch, setCopiedBatch] = useState(false);
  const [batchFormat, setBatchFormat] = useState<BatchCopyFormat>('urls');
  const [historyFilterFolder, setHistoryFilterFolder] = useState<string>('all');

  queueRef.current = queue;

  const isProviderConfigured = useMemo(() => {
    if (!hostCredentials) return false;
    if (provider === 'imgbb') return Boolean(hostCredentials.imgbb?.apiKey?.trim());
    if (provider === 'imagekit') {
      return Boolean(
        hostCredentials.imagekit?.publicKey?.trim() && hostCredentials.imagekit?.privateKey?.trim()
      );
    }
    return Boolean(
      hostCredentials.cloudinary?.cloudName?.trim() && hostCredentials.cloudinary?.uploadPreset?.trim()
    );
  }, [hostCredentials, provider]);

  // Populate fields from unlocked credentials when switching providers or unlocking
  useEffect(() => {
    setAuthError(null);
    setConfirmClearVault(false);
    if (hostCredentials?.imgbb) {
      setImgbbApiKey(hostCredentials.imgbb.apiKey || '');
    } else {
      setImgbbApiKey('');
    }
    if (hostCredentials?.imagekit) {
      setIkPublicKey(hostCredentials.imagekit.publicKey || '');
      setIkPrivateKey(hostCredentials.imagekit.privateKey || '');
      setIkUrlEndpoint(hostCredentials.imagekit.urlEndpoint || '');
    } else {
      setIkPublicKey('');
      setIkPrivateKey('');
      setIkUrlEndpoint('');
    }
    if (hostCredentials?.cloudinary) {
      setCldCloudName(hostCredentials.cloudinary.cloudName || '');
      setCldUploadPreset(hostCredentials.cloudinary.uploadPreset || '');
    } else {
      setCldCloudName('');
      setCldUploadPreset('');
    }
  }, [hostCredentials, provider]);

  // Open config automatically when unlocked/fresh and active provider has no keys yet
  useEffect(() => {
    if (!hostsVaultMeta || (isHostsUnlocked && !isProviderConfigured)) {
      setShowConfigForm(true);
    } else if (isProviderConfigured) {
      setShowConfigForm(false);
    }
  }, [hostsVaultMeta, isHostsUnlocked, isProviderConfigured, provider]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of queueRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  // Reset queue & filter when switching provider tabs
  useEffect(() => {
    setQueue((prev) => {
      for (const item of prev) URL.revokeObjectURL(item.previewUrl);
      return [];
    });
    setHistoryFilterFolder('all');
  }, [provider]);

  const cleanFolder = sanitizeFolderPath(folderInput) || 'assets';
  const providerHistory = useMemo(
    () => history.filter((h) => h.provider === provider),
    [history, provider]
  );

  const historyFolders = useMemo(
    () => Array.from(new Set(providerHistory.map((h) => h.folder).filter(Boolean))),
    [providerHistory]
  );

  const historyCountsByFolder = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of providerHistory) {
      counts[item.folder] = (counts[item.folder] ?? 0) + 1;
    }
    return counts;
  }, [providerHistory]);

  const minSafeStart = getNextSafeProviderStartNumber(
    provider,
    cleanFolder,
    prefixInput,
    history,
    queue,
    meta.supportsFolders
  );

  const usedStems = useMemo(() => {
    const set = new Set<string>();
    for (const h of providerHistory) {
      if (meta.supportsFolders && h.folder !== cleanFolder) continue;
      set.add(sanitizeFileStem(h.name.replace(/\.[^.]+$/, '')));
    }
    for (const q of queue) {
      if (q.status === 'done' || q.status === 'uploading') {
        set.add(sanitizeFileStem(q.stem));
      }
    }
    return set;
  }, [providerHistory, queue, cleanFolder, meta.supportsFolders]);

  const doneOrUploadingCount = queue.filter(
    (q) => q.status === 'done' || q.status === 'uploading'
  ).length;

  useEffect(() => {
    const nextSafe = getNextSafeProviderStartNumber(
      provider,
      cleanFolder,
      prefixInput,
      history,
      queueRef.current,
      meta.supportsFolders
    );
    setStartNumber(nextSafe);
    if (namingMode === 'prefix') {
      const pref = sanitizeFileStem(prefixInput || cleanFolder.split('/').pop() || 'img');
      let pendingIdx = 0;
      setQueue((prev) =>
        prev.map((item) => {
          if (item.status === 'done' || item.status === 'uploading') return item;
          const num = nextSafe + pendingIdx;
          pendingIdx += 1;
          return {
            ...item,
            stem: `${pref}-${zeroPad ? String(num).padStart(2, '0') : String(num)}`,
          };
        })
      );
    }
  }, [
    provider,
    cleanFolder,
    prefixInput,
    history,
    doneOrUploadingCount,
    namingMode,
    zeroPad,
    meta.supportsFolders,
  ]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!unlockPass) {
      setAuthError('Enter your vault passphrase to unlock saved host keys.');
      return;
    }
    setIsUnlocking(true);
    try {
      await onUnlockHosts(unlockPass);
      setUnlockPass('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to decrypt host keys.');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleSaveProviderCreds = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const nextCreds: ExternalHostCredentials = { ...(hostCredentials ?? {}) };

    if (provider === 'imgbb') {
      if (!imgbbApiKey.trim()) {
        setAuthError('Please enter your ImgBB API key.');
        return;
      }
      nextCreds.imgbb = { apiKey: imgbbApiKey.trim() };
    } else if (provider === 'imagekit') {
      if (!ikPublicKey.trim() || !ikPrivateKey.trim()) {
        setAuthError('Please enter both your ImageKit Public Key and Private Key.');
        return;
      }
      nextCreds.imagekit = {
        publicKey: ikPublicKey.trim(),
        privateKey: ikPrivateKey.trim(),
        urlEndpoint: ikUrlEndpoint.trim(),
      };
    } else {
      if (!cldCloudName.trim() || !cldUploadPreset.trim()) {
        setAuthError('Please enter both your Cloudinary Cloud Name and Unsigned Upload Preset.');
        return;
      }
      nextCreds.cloudinary = {
        cloudName: cldCloudName.trim(),
        uploadPreset: cldUploadPreset.trim(),
      };
    }

    if (!hasSessionPassphrase) {
      if (savePass.length < 4) {
        setAuthError('Create a vault passphrase (minimum 4 characters) to encrypt keys locally.');
        return;
      }
      if (!hostsVaultMeta && savePass !== confirmSavePass) {
        setAuthError('Passphrases do not match.');
        return;
      }
    }

    setIsSavingCreds(true);
    try {
      await onSaveCredentials(nextCreds, hasSessionPassphrase ? undefined : savePass);
      setSavePass('');
      setConfirmSavePass('');
      setShowConfigForm(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to save encrypted host keys.');
    } finally {
      setIsSavingCreds(false);
    }
  };

  const handleRemoveCurrentProviderCreds = async () => {
    if (!hostCredentials) return;
    const nextCreds: ExternalHostCredentials = { ...hostCredentials };
    delete nextCreds[provider];
    setIsSavingCreds(true);
    setAuthError(null);
    try {
      await onSaveCredentials(nextCreds);
      setShowConfigForm(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to clear provider keys.');
    } finally {
      setIsSavingCreds(false);
    }
  };

  const parsedTargetBytes = (() => {
    if (!useTargetSize) return null;
    const num = Number(targetSizeValue);
    if (!Number.isFinite(num) || num <= 0) return null;
    return targetSizeUnit === 'MB' ? Math.round(num * 1024 * 1024) : Math.round(num * 1024);
  })();

  const buildProcessOptions = (): ProcessImageOptions => ({
    mode: processMode,
    quality: processMode === 'optimize-webp' ? webpQuality / 100 : 0.96,
    scaleFactor,
    outputFormat: enhanceFormat,
    sharpenAmount: sharpenAmount / 100,
    targetSizeBytes: processMode === 'enhance-upscale' ? parsedTargetBytes : null,
  });

  const applyBatchNamingToPending = (
    overrideMode?: NamingMode,
    overridePrefix?: string,
    overrideStart?: number,
    overridePad?: boolean
  ) => {
    const mode = overrideMode ?? namingMode;
    const rawPref = overridePrefix ?? prefixInput;
    const pref = sanitizeFileStem(rawPref || cleanFolder.split('/').pop() || 'img');
    const safeMin = getNextSafeProviderStartNumber(
      provider,
      cleanFolder,
      rawPref,
      history,
      queueRef.current,
      meta.supportsFolders
    );
    const start = Math.max(safeMin, overrideStart ?? startNumber);
    const pad = overridePad ?? zeroPad;

    let pendingIdx = 0;
    setQueue((prev) =>
      prev.map((item) => {
        if (item.status === 'done' || item.status === 'uploading') return item;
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
        getNextSafeProviderStartNumber(
          provider,
          cleanFolder,
          prefixInput,
          history,
          prev,
          meta.supportsFolders
        )
      );
      const pendingSoFar = prev.filter((q) => q.status === 'pending' || q.status === 'error').length;
      const pref = sanitizeFileStem(prefixInput || cleanFolder.split('/').pop() || 'img');

      const additions: ProviderQueueItem[] = imageFiles.map((file, idx) => {
        const num = safeStart + pendingSoFar + idx;
        const stem =
          namingMode === 'original'
            ? getStemFromFilename(file.name)
            : `${pref}-${zeroPad ? String(num).padStart(2, '0') : String(num)}`;
        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          file,
          previewUrl: URL.createObjectURL(file),
          stem,
          originalExt: getExtensionFromFilename(file.name),
          status: 'pending',
        };
      });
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
        if (item.status === 'done') URL.revokeObjectURL(item.previewUrl);
      }
      return prev.filter((item) => item.status !== 'done');
    });
  };

  const clearAllQueue = () => {
    for (const item of queue) URL.revokeObjectURL(item.previewUrl);
    setQueue([]);
  };

  const runUploadBatch = async (onlyFailed = false) => {
    if (!isProviderConfigured || !hostCredentials || isUploading) return;

    const targets = queue.filter((item) =>
      onlyFailed ? item.status === 'error' : item.status === 'pending' || item.status === 'error'
    );
    if (targets.length === 0) return;

    setIsUploading(true);
    const processOpts = buildProcessOptions();
    const seenInBatch = new Set<string>(usedStems);
    const newRecords: ExternalUploadRecord[] = [];

    for (const target of targets) {
      const safeStem = sanitizeFileStem(target.stem);
      if (seenInBatch.has(safeStem)) {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === target.id
              ? {
                  ...q,
                  status: 'error',
                  error: `Name "${safeStem}" was already uploaded. Pick #${minSafeStart}+ or rename this row.`,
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

        let finalUrl = '';
        let thumbUrl: string | undefined;
        let deleteUrl: string | undefined;
        let width = processed.width;
        let height = processed.height;
        let sizeBytes = processed.sizeBytes;

        if (provider === 'imgbb' && hostCredentials.imgbb) {
          const res = await uploadToImgBB({
            apiKey: hostCredentials.imgbb.apiKey,
            base64: processed.base64,
            name: safeStem,
            expirationSeconds: imgbbExpiration > 0 ? imgbbExpiration : undefined,
          });
          finalUrl = res.url;
          thumbUrl = res.thumbUrl;
          deleteUrl = res.deleteUrl;
          width = res.width ?? width;
          height = res.height ?? height;
          sizeBytes = res.sizeBytes || sizeBytes;
        } else if (provider === 'imagekit' && hostCredentials.imagekit) {
          const res = await uploadToImageKit({
            publicKey: hostCredentials.imagekit.publicKey,
            privateKey: hostCredentials.imagekit.privateKey,
            base64: processed.base64,
            mimeType: processed.mimeType,
            fileName,
            folder: cleanFolder,
            useUniqueFileName: ikUseUniqueName,
          });
          finalUrl = res.url;
          thumbUrl = res.thumbnailUrl;
          width = res.width ?? width;
          height = res.height ?? height;
          sizeBytes = res.sizeBytes || sizeBytes;
        } else if (provider === 'cloudinary' && hostCredentials.cloudinary) {
          const res = await uploadToCloudinary({
            cloudName: hostCredentials.cloudinary.cloudName,
            uploadPreset: hostCredentials.cloudinary.uploadPreset,
            base64: processed.base64,
            mimeType: processed.mimeType,
            folder: cleanFolder,
            publicId: safeStem,
          });
          finalUrl = res.url;
          width = res.width ?? width;
          height = res.height ?? height;
          sizeBytes = res.sizeBytes || sizeBytes;
        }

        const record: ExternalUploadRecord = {
          id: `${provider}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          provider,
          name: fileName,
          folder: cleanFolder,
          url: finalUrl,
          thumbnailUrl: thumbUrl || finalUrl,
          deleteUrl,
          sizeBytes,
          width: width > 0 ? width : undefined,
          height: height > 0 ? height : undefined,
          uploadedAt: new Date().toISOString(),
        };
        newRecords.push(record);

        setQueue((prev) =>
          prev.map((q) =>
            q.id === target.id
              ? {
                  ...q,
                  status: 'done',
                  url: finalUrl,
                  deleteUrl,
                  finalBytes: sizeBytes,
                  dims: width > 0 && height > 0 ? `${width}×${height}` : undefined,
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

    if (newRecords.length > 0) {
      onAddHistoryRecords(newRecords);
    }
    setIsUploading(false);
  };

  const copySingle = async (id: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
  };

  const uploadedItems = queue.filter((q) => q.status === 'done' && q.url);
  const pendingCount = queue.filter((q) => q.status === 'pending' || q.status === 'error').length;
  const errorCount = queue.filter((q) => q.status === 'error').length;

  const handleCopyBatch = async () => {
    if (uploadedItems.length === 0) return;
    let payload = '';
    if (batchFormat === 'urls') {
      payload = uploadedItems.map((i) => i.url).join('\n');
    } else if (batchFormat === 'json') {
      payload = JSON.stringify(
        uploadedItems.map((i) => ({ name: i.stem, folder: cleanFolder, url: i.url })),
        null,
        2
      );
    } else if (batchFormat === 'markdown') {
      payload = uploadedItems.map((i) => `![${i.stem}](${i.url})`).join('\n');
    } else {
      payload = uploadedItems
        .map((i) => `<img src="${i.url}" alt="${i.stem}" loading="lazy" />`)
        .join('\n');
    }
    await navigator.clipboard.writeText(payload);
    setCopiedBatch(true);
    setTimeout(() => setCopiedBatch(false), 1800);
  };

  const visibleHistory = useMemo(
    () =>
      providerHistory.filter(
        (h) => historyFilterFolder === 'all' || h.folder === historyFilterFolder
      ),
    [providerHistory, historyFilterFolder]
  );

  const suggestedFolders = Array.from(new Set([...historyFolders, ...PRESET_CATEGORIES])).filter(
    Boolean
  );

  const previewExt =
    processMode === 'optimize-webp'
      ? 'webp'
      : processMode === 'enhance-upscale'
        ? enhanceFormat === 'jpeg'
          ? 'jpg'
          : enhanceFormat
        : 'jpg';

  const needsUnlock = Boolean(hostsVaultMeta && !isHostsUnlocked);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {meta.name}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{meta.subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={meta.signupUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {meta.signupLabel}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>

          {isHostsUnlocked && (
            <button
              type="button"
              onClick={() => setShowConfigForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {showConfigForm ? 'Hide API Settings' : 'API Settings'}
            </button>
          )}
        </div>
      </div>

      {authError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{authError}</span>
        </div>
      )}

      {/* Locked Saved Host Vault */}
      {needsUnlock && (
        <div className="max-w-2xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Unlock Saved Image Host Keys
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configured hosts: {hostsVaultMeta?.configuredProviders.join(', ') || 'encrypted vault'} · AES-256-GCM encrypted in browser storage
              </p>
            </div>
          </div>

          <form onSubmit={handleUnlockSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="hosts-unlock-pass"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Vault Passphrase
              </label>
              <input
                id="hosts-unlock-pass"
                type="password"
                value={unlockPass}
                onChange={(e) => setUnlockPass(e.target.value)}
                placeholder="Enter your vault passphrase to decrypt API keys"
                autoComplete="current-password"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!confirmClearVault ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearVault(true)}
                  className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
                >
                  Forgot passphrase? Reset host keys
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClearHosts();
                      setConfirmClearVault(false);
                    }}
                    className="rounded bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700"
                  >
                    Confirm Wipe
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearVault(false)}
                    className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={isUnlocking}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Unlock className="h-4 w-4" />
                {isUnlocking ? 'Decrypting...' : 'Unlock Host Keys'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* API Configuration Form (when unlocked or uninitialized) */}
      {!needsUnlock && showConfigForm && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {meta.name} Credentials (AES-256-GCM Encrypted)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Stored encrypted inside browser localStorage · Never sent to any third-party backend
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSecrets((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {showSecrets ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showSecrets ? 'Hide Keys' : 'Reveal Keys'}
              </button>
              {isProviderConfigured && (
                <button
                  type="button"
                  onClick={() => setShowConfigForm(false)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Close
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveProviderCreds} className="mt-5 space-y-4">
            {provider === 'imgbb' && (
              <div>
                <label
                  htmlFor="imgbb-key"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  ImgBB API Key
                </label>
                <input
                  id="imgbb-key"
                  type={showSecrets ? 'text' : 'password'}
                  value={imgbbApiKey}
                  onChange={(e) => setImgbbApiKey(e.target.value)}
                  placeholder="Paste your 32-character ImgBB API key"
                  autoComplete="off"
                  spellCheck={false}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}

            {provider === 'imagekit' && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label
                    htmlFor="ik-pub"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    ImageKit Public Key
                  </label>
                  <input
                    id="ik-pub"
                    type="text"
                    value={ikPublicKey}
                    onChange={(e) => setIkPublicKey(e.target.value)}
                    placeholder="public_..."
                    autoComplete="off"
                    spellCheck={false}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="ik-priv"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    ImageKit Private Key
                  </label>
                  <input
                    id="ik-priv"
                    type={showSecrets ? 'text' : 'password'}
                    value={ikPrivateKey}
                    onChange={(e) => setIkPrivateKey(e.target.value)}
                    placeholder="private_..."
                    autoComplete="off"
                    spellCheck={false}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div className="md:col-span-2">
                  <label
                    htmlFor="ik-endpoint"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    URL Endpoint (Optional reference)
                  </label>
                  <input
                    id="ik-endpoint"
                    type="text"
                    value={ikUrlEndpoint}
                    onChange={(e) => setIkUrlEndpoint(e.target.value)}
                    placeholder="https://ik.imagekit.io/your_imagekit_id"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
            )}

            {provider === 'cloudinary' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="cld-cloud"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Cloudinary Cloud Name
                    </label>
                    <input
                      id="cld-cloud"
                      type="text"
                      value={cldCloudName}
                      onChange={(e) => setCldCloudName(e.target.value)}
                      placeholder="e.g. dxyz123abc"
                      autoComplete="off"
                      spellCheck={false}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cld-preset"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Unsigned Upload Preset
                    </label>
                    <input
                      id="cld-preset"
                      type="text"
                      value={cldUploadPreset}
                      onChange={(e) => setCldUploadPreset(e.target.value)}
                      placeholder="e.g. unsigned_cdn_preset"
                      autoComplete="off"
                      spellCheck={false}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  In Cloudinary Dashboard → Settings → Upload → Upload presets, create a preset with <strong>Signing Mode: Unsigned</strong> so direct browser uploads work safely without exposing your API Secret.
                </p>
              </div>
            )}

            {!hasSessionPassphrase && (
              <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2 dark:border-slate-800">
                <div>
                  <label
                    htmlFor="hosts-save-pass"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Vault Encryption Passphrase
                  </label>
                  <input
                    id="hosts-save-pass"
                    type="password"
                    value={savePass}
                    onChange={(e) => setSavePass(e.target.value)}
                    placeholder="Min 4 characters (reused across vaults)"
                    autoComplete="new-password"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                {!hostsVaultMeta && (
                  <div>
                    <label
                      htmlFor="hosts-confirm-pass"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Confirm Passphrase
                    </label>
                    <input
                      id="hosts-confirm-pass"
                      type="password"
                      value={confirmSavePass}
                      onChange={(e) => setConfirmSavePass(e.target.value)}
                      placeholder="Re-enter passphrase"
                      autoComplete="new-password"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3">
                {isProviderConfigured && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveCurrentProviderCreds()}
                    className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
                  >
                    Remove {provider} key
                  </button>
                )}
                {isHostsUnlocked && (
                  <button
                    type="button"
                    onClick={onLockHosts}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    <Lock className="h-3 w-3" />
                    Lock Session
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={isSavingCreds}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <ShieldCheck className="h-4 w-4" />
                {isSavingCreds ? 'Encrypting & Saving...' : 'Encrypt & Save API Keys'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Ready Uploader Section */}
      {!needsUnlock && isProviderConfigured && (
        <>
          {/* Category, Collision-Free Auto-Increment Naming & Quality Controls */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Folder / Category */}
              <div className="lg:col-span-5 space-y-2.5">
                <label
                  htmlFor="ext-folder-category"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {meta.supportsFolders ? 'Category / Folder Path' : 'Category Label / Organization'}
                </label>
                <div className="relative">
                  <FolderPlus className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="ext-folder-category"
                    type="text"
                    value={folderInput}
                    onChange={(e) => setFolderInput(e.target.value)}
                    placeholder="e.g. shirt, pant, gift"
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {suggestedFolders.slice(0, 8).map((cat) => {
                    const isActive = cleanFolder === cat;
                    const count = historyCountsByFolder[cat] ?? 0;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          setFolderInput(cat);
                          setPrefixInput(cat.split('/').pop() || cat);
                        }}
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

              {/* Collision-free Auto-Increment Naming */}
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
                      <label
                        htmlFor="ext-start-num"
                        className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap"
                      >
                        Start #
                      </label>
                      <input
                        id="ext-start-num"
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
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    Each file keeps its sanitized original filename.
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Next filename:{' '}
                    <code className="font-mono text-slate-900 dark:text-slate-200">
                      {meta.supportsFolders ? `${cleanFolder}/` : ''}
                      {namingMode === 'prefix'
                        ? `${sanitizeFileStem(prefixInput || 'img')}-${zeroPad ? String(Math.max(minSafeStart, startNumber)).padStart(2, '0') : Math.max(minSafeStart, startNumber)}`
                        : 'my-image'}
                      .{previewExt}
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

            {/* Provider Specific Options */}
            {(provider === 'imgbb' || provider === 'imagekit') && (
              <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                {provider === 'imgbb' && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="imgbb-exp" className="font-medium text-slate-700 dark:text-slate-300">
                      Auto-Expiration
                    </label>
                    <select
                      id="imgbb-exp"
                      value={imgbbExpiration}
                      onChange={(e) => setImgbbExpiration(Number(e.target.value))}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <option value={0}>Never (Permanent)</option>
                      <option value={600}>10 Minutes</option>
                      <option value={3600}>1 Hour</option>
                      <option value={86400}>1 Day</option>
                      <option value={604800}>7 Days</option>
                      <option value={2592000}>30 Days</option>
                    </select>
                  </div>
                )}
                {provider === 'imagekit' && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={ikUseUniqueName}
                      onChange={(e) => setIkUseUniqueName(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>Append ImageKit random suffix (keep off for exact shirt-1, shirt-2 names)</span>
                  </label>
                )}
              </div>
            )}

            {/* Resolution, Quality & Size Mode */}
            <div className="border-t border-slate-200 pt-4 space-y-3 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
                  <span>Quality & Size Mode (Provider max {meta.maxSizeLabel})</span>
                </div>

                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                  {(
                    [
                      { id: 'optimize-webp', label: 'Optimize WebP' },
                      { id: 'enhance-upscale', label: 'Enhance & Upscale' },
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
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
                  <span className="text-slate-600 dark:text-slate-400">
                    Compresses images to lightweight WebP before uploading.
                  </span>
                  <div className="flex items-center gap-2.5">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Quality</span>
                    <input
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
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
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
                            className={`flex-1 rounded-md py-1.5 font-mono text-xs font-medium ${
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

                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Output Format
                      </div>
                      <div className="flex items-center gap-1">
                        {(
                          [
                            { id: 'png', label: 'PNG' },
                            { id: 'jpeg', label: 'JPEG' },
                            { id: 'webp', label: 'WebP' },
                          ] as const
                        ).map((fmt) => (
                          <button
                            key={fmt.id}
                            type="button"
                            onClick={() => setEnhanceFormat(fmt.id)}
                            className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium ${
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

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Edge Sharpen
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
                        className="h-1.5 w-full accent-blue-600"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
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
                      <div className="flex items-center overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                        <input
                          type="number"
                          min={50}
                          step={targetSizeUnit === 'MB' ? 0.5 : 50}
                          value={targetSizeValue}
                          onChange={(e) => setTargetSizeValue(e.target.value)}
                          className="w-20 px-2.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100"
                        />
                        <select
                          value={targetSizeUnit}
                          onChange={(e) => setTargetSizeUnit(e.target.value as SizeUnit)}
                          className="border-l border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <option value="KB">KB</option>
                          <option value="MB">MB</option>
                        </select>
                      </div>
                    )}
                    {parsedTargetBytes && parsedTargetBytes > meta.maxBytes && (
                      <span className="text-xs text-amber-600 dark:text-amber-400">
                        Exceeds {meta.maxSizeLabel} provider cap.
                      </span>
                    )}
                  </div>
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
              if (e.dataTransfer.files?.length) addFilesToQueue(e.dataTransfer.files);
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
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-9 text-center transition-colors ${
              isDragging
                ? 'border-blue-600 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/30'
                : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50/60 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600'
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
              Drop 1, 8, or more images to upload via {meta.name}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Auto-numbered sequentially starting at #{minSafeStart} · Max {meta.maxSizeLabel} per file
            </div>
          </div>

          {/* Active Upload Queue */}
          {queue.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
                <div className="flex items-center gap-3 text-sm">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Upload Queue{' '}
                    <span className="font-mono text-xs font-normal text-slate-500 tabular-nums">
                      ({queue.length})
                    </span>
                  </span>
                  {uploadedItems.length > 0 && (
                    <span className="text-xs font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
                      · {uploadedItems.length} uploaded
                    </span>
                  )}
                  {errorCount > 0 && (
                    <span className="text-xs font-medium text-red-600 tabular-nums dark:text-red-400">
                      · {errorCount} failed
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {uploadedItems.length > 0 && (
                    <div className="flex items-center overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
                      <select
                        value={batchFormat}
                        onChange={(e) => setBatchFormat(e.target.value as BatchCopyFormat)}
                        className="bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none dark:bg-slate-800 dark:text-slate-200"
                      >
                        <option value="urls">URLs</option>
                        <option value="json">JSON</option>
                        <option value="html">HTML</option>
                        <option value="markdown">Markdown</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleCopyBatch}
                        className="inline-flex items-center gap-1.5 border-l border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        {copiedBatch ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedBatch ? 'Copied' : `Copy All (${uploadedItems.length})`}
                      </button>
                    </div>
                  )}

                  {errorCount > 0 && !isUploading && (
                    <button
                      type="button"
                      onClick={() => void runUploadBatch(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry Failed
                    </button>
                  )}

                  {uploadedItems.length > 0 && !isUploading && (
                    <button
                      type="button"
                      onClick={clearCompleted}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Clear Uploaded
                    </button>
                  )}

                  {!isUploading && (
                    <button
                      type="button"
                      onClick={clearAllQueue}
                      aria-label="Clear queue"
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-red-600 dark:border-slate-700 dark:text-slate-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void runUploadBatch(false)}
                    disabled={isUploading || pendingCount === 0}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                  >
                    {isUploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <UploadCloud className="h-3.5 w-3.5" />
                    )}
                    {isUploading ? 'Uploading...' : `Upload ${pendingCount} Image${pendingCount === 1 ? '' : 's'}`}
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {queue.map((item) => {
                  const safeStem = sanitizeFileStem(item.stem);
                  const collides =
                    item.status === 'pending' && usedStems.has(safeStem);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3.5">
                        <img
                          src={item.previewUrl}
                          alt={item.stem}
                          className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          {item.status === 'done' && item.url ? (
                            <>
                              <div className="flex items-center gap-2">
                                <span className="truncate font-mono text-sm font-medium text-slate-900 dark:text-slate-100">
                                  {safeStem}.{previewExt}
                                </span>
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Live
                                </span>
                              </div>
                              <div className="truncate font-mono text-xs text-blue-600 dark:text-blue-400">
                                {item.url}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={item.stem}
                                  disabled={item.status === 'uploading'}
                                  onChange={(e) =>
                                    setQueue((prev) =>
                                      prev.map((q) =>
                                        q.id === item.id ? { ...q, stem: e.target.value } : q
                                      )
                                    )
                                  }
                                  className="min-w-[140px] rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                />
                                <span className="font-mono text-xs text-slate-400">.{previewExt}</span>
                                {collides && (
                                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                                    Duplicate name in history
                                  </span>
                                )}
                              </div>
                              {item.error && (
                                <div className="text-xs text-red-600 dark:text-red-400">{item.error}</div>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                          {formatBytes(item.finalBytes ?? item.file.size)}
                          {item.dims ? ` · ${item.dims}` : ''}
                        </div>

                        {item.status === 'uploading' && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Uploading
                          </span>
                        )}

                        {item.status === 'done' && item.url && (
                          <button
                            type="button"
                            onClick={() => void copySingle(item.id, item.url!)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          >
                            {copiedId === item.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedId === item.id ? 'Copied' : 'Copy URL'}
                          </button>
                        )}

                        {item.status !== 'uploading' && (
                          <button
                            type="button"
                            onClick={() => removeQueueItem(item.id)}
                            aria-label="Remove item"
                            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-slate-800"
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
        </>
      )}

      {/* Provider Upload History */}
      {providerHistory.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <span>Saved {meta.name.split(' ')[0]} Library</span>
              <span className="font-mono text-xs font-normal text-slate-500 tabular-nums">
                ({visibleHistory.length})
              </span>
            </div>

            {historyFolders.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setHistoryFilterFolder('all')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    historyFilterFolder === 'all'
                      ? 'bg-slate-900 text-white dark:bg-blue-600'
                      : 'border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  All ({providerHistory.length})
                </button>
                {historyFolders.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setHistoryFilterFolder(f)}
                    className={`rounded-md px-2.5 py-1 font-mono text-xs ${
                      historyFilterFolder === f
                        ? 'bg-slate-900 text-white dark:bg-blue-600'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {f} ({historyCountsByFolder[f] ?? 0})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {visibleHistory.map((item) => (
              <div
                key={item.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/50"
              >
                <div className="aspect-video w-full overflow-hidden border-b border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-900">
                  <img
                    src={item.thumbnailUrl || item.url}
                    alt={item.name}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="space-y-2 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.folder}/{item.name}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      {formatBytes(item.sizeBytes)}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-blue-600 dark:text-blue-400">
                    {item.url}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void copySingle(item.id, item.url)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {copiedId === item.id ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedId === item.id ? 'Copied' : 'Copy URL'}
                    </button>

                    <div className="flex items-center gap-1.5">
                      {item.deleteUrl && (
                        <a
                          href={item.deleteUrl}
                          target="_blank"
                          rel="noreferrer"
                          title="Open provider delete link"
                          className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteHistoryRecord(item.id)}
                        aria-label="Remove from saved history"
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-slate-800"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
