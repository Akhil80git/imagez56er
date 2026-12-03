import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Check,
  Code2,
  Copy,
  Crop,
  Download,
  Eye,
  FolderOpen,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { uploadImageToGitHub, type RepoImageItem } from '../lib/githubApi';
import type { ExternalUploadRecord } from '../lib/externalHostsApi';
import { formatBytes, sanitizeFileStem, sanitizeFolderPath } from '../lib/imageUtils';
import {
  computeCenteredCropForPreset,
  createDefaultBlock,
  DEFAULT_CROP,
  generateMobilePageHtml,
  getCroppedPixelDimensions,
  getPresetAspectRatio,
  renderBlockImageOutput,
  renderMobilePageToPng,
  type CropPreset,
  type CropRect,
  type MobileImageBlock,
  type MobilePageConfig,
  type OutputFormat,
  type RenderedImageOutput,
  type ShadowPreset,
} from '../lib/pageCanvasUtils';

interface CatalogImageItem {
  id: string;
  name: string;
  folder: string;
  provider: 'github' | 'imgbb' | 'imagekit' | 'cloudinary' | 'local';
  srcUrl: string;
  fallbackUrl?: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}

interface PageBuilderViewProps {
  isUnlocked: boolean;
  token: string | null;
  owner: string;
  repo: string;
  branch: string;
  repoImages: RepoImageItem[];
  externalHistory: ExternalUploadRecord[];
  onSavedToGitHub: (folder: string) => void;
  onNavigateVault: () => void;
}

type StudioTab = 'crop' | 'size' | 'design';
type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

const CROP_PRESETS: Array<{ id: CropPreset; label: string }> = [
  { id: 'original', label: 'Full' },
  { id: 'free', label: 'Free' },
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: '4:3', label: '4:3' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
];

const SCALE_WIDTH_PRESETS = [
  { label: '100%', value: 100 },
  { label: '80%', value: 80 },
  { label: '60%', value: 60 },
  { label: '45%', value: 45 },
  { label: '30%', value: 30 },
];

const EXPORT_PIXEL_PRESETS: Array<{ label: string; maxW: number | null }> = [
  { label: 'Original px', maxW: null },
  { label: '1200 px', maxW: 1200 },
  { label: '800 px', maxW: 800 },
  { label: '480 px', maxW: 480 },
  { label: '320 px', maxW: 320 },
];

const FRAME_BG_SWATCHES = [
  { label: 'None', value: 'transparent' },
  { label: 'White', value: '#ffffff' },
  { label: 'Slate 50', value: '#f8fafc' },
  { label: 'Warm', value: '#fef3c7' },
  { label: 'Sky', value: '#e0f2fe' },
  { label: 'Dark', value: '#0f172a' },
];

export const PageBuilderView: React.FC<PageBuilderViewProps> = ({
  isUnlocked,
  token,
  owner,
  repo,
  branch,
  repoImages,
  externalHistory,
  onSavedToGitHub,
  onNavigateVault,
}) => {
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const localObjectUrlsRef = useRef<string[]>([]);

  const [localImages, setLocalImages] = useState<CatalogImageItem[]>([]);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [folderFilter, setFolderFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [insertMode, setInsertMode] = useState<'add' | 'replace'>('add');
  const [showUrlInput, setShowUrlInput] = useState<boolean>(false);
  const [customUrlInput, setCustomUrlInput] = useState<string>('');

  const [blocks, setBlocks] = useState<MobileImageBlock[]>([]);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [studioTab, setStudioTab] = useState<StudioTab>('crop');
  const [cleanPreviewMode, setCleanPreviewMode] = useState<boolean>(false);

  const [pageConfig, setPageConfig] = useState<MobilePageConfig>({
    deviceWidth: 390,
    pageBg: '#ffffff',
    pagePadding: 14,
    blockGap: 14,
    showHeaderBar: false,
    headerTitle: 'Mobile Page Preview',
  });

  // Output check & GitHub save state
  const [checkedOutput, setCheckedOutput] = useState<RenderedImageOutput | null>(null);
  const [isCheckingOutput, setIsCheckingOutput] = useState<boolean>(false);
  const [outputError, setOutputError] = useState<string | null>(null);
  const [isExportingPage, setIsExportingPage] = useState<boolean>(false);
  const [copiedHtml, setCopiedHtml] = useState<boolean>(false);
  const [saveFolder, setSaveFolder] = useState<string>('page-assets');
  const [saveName, setSaveName] = useState<string>('');
  const [isSavingToGitHub, setIsSavingToGitHub] = useState<boolean>(false);
  const [savedCdnNotice, setSavedCdnNotice] = useState<string | null>(null);

  // Interactive crop drag state
  const [dragState, setDragState] = useState<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
  } | null>(null);

  useEffect(() => {
    return () => {
      for (const u of localObjectUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
    };
  }, []);

  // Build unified catalog from GitHub + ImgBB/ImageKit/Cloudinary + Local Device
  const catalogImages = useMemo<CatalogImageItem[]>(() => {
    const ghItems: CatalogImageItem[] = repoImages.map((img) => ({
      id: `gh:${img.path}`,
      name: img.name,
      folder: img.folder || 'root',
      provider: 'github',
      srcUrl: img.cdnUrl,
      fallbackUrl: img.rawUrl,
      sizeBytes: img.size,
    }));

    const extItems: CatalogImageItem[] = externalHistory.map((rec) => ({
      id: `ext:${rec.id}`,
      name: rec.name,
      folder: rec.folder || rec.provider,
      provider: rec.provider,
      srcUrl: rec.url,
      fallbackUrl: rec.thumbnailUrl,
      sizeBytes: rec.sizeBytes,
      width: rec.width,
      height: rec.height,
    }));

    return [...localImages, ...ghItems, ...extItems];
  }, [localImages, repoImages, externalHistory]);

  const sourceOptions = useMemo(() => {
    const counts = {
      all: catalogImages.length,
      github: catalogImages.filter((i) => i.provider === 'github').length,
      imgbb: catalogImages.filter((i) => i.provider === 'imgbb').length,
      imagekit: catalogImages.filter((i) => i.provider === 'imagekit').length,
      cloudinary: catalogImages.filter((i) => i.provider === 'cloudinary').length,
      local: catalogImages.filter((i) => i.provider === 'local').length,
    };
    return counts;
  }, [catalogImages]);

  const folderOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of catalogImages) {
      if (sourceFilter !== 'all' && item.provider !== sourceFilter) continue;
      map.set(item.folder, (map.get(item.folder) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [catalogImages, sourceFilter]);

  // Reset folderFilter if it disappears when switching sourceFilter
  useEffect(() => {
    if (folderFilter !== 'all' && !folderOptions.some(([name]) => name === folderFilter)) {
      setFolderFilter('all');
    }
  }, [folderFilter, folderOptions]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalogImages.filter((item) => {
      if (sourceFilter !== 'all' && item.provider !== sourceFilter) return false;
      if (folderFilter !== 'all' && item.folder !== folderFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.folder.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [catalogImages, sourceFilter, folderFilter, searchQuery]);

  const selectedBlock = useMemo(
    () => blocks.find((b) => b.id === selectedBlockId) ?? blocks[0] ?? null,
    [blocks, selectedBlockId]
  );

  // Sync save stem suggestion when active block changes
  useEffect(() => {
    if (!selectedBlock) return;
    const dot = selectedBlock.sourceName.lastIndexOf('.');
    const base = dot > 0 ? selectedBlock.sourceName.slice(0, dot) : selectedBlock.sourceName;
    setSaveName(`${sanitizeFileStem(base)}-edited`);
    setCheckedOutput(null);
    setOutputError(null);
    setSavedCdnNotice(null);
  }, [selectedBlock?.id]);

  // Invalidate checkedOutput whenever block design/crop/resize parameters change
  useEffect(() => {
    setCheckedOutput(null);
    setOutputError(null);
  }, [
    selectedBlock?.crop.x,
    selectedBlock?.crop.y,
    selectedBlock?.crop.width,
    selectedBlock?.crop.height,
    selectedBlock?.targetMaxWidth,
    selectedBlock?.outputFormat,
    selectedBlock?.outputQuality,
    selectedBlock?.borderRadius,
    selectedBlock?.padding,
    selectedBlock?.frameBg,
    selectedBlock?.brightness,
    selectedBlock?.contrast,
    selectedBlock?.saturate,
  ]);

  const updateSelectedBlock = (updater: (blk: MobileImageBlock) => MobileImageBlock) => {
    if (!selectedBlock) return;
    setBlocks((prev) => prev.map((b) => (b.id === selectedBlock.id ? updater(b) : b)));
  };

  const handleSelectCatalogImage = (item: CatalogImageItem) => {
    const newBlk = createDefaultBlock({
      sourceName: item.name,
      sourceFolder: item.folder,
      sourceProvider: item.provider,
      srcUrl: item.srcUrl,
      fallbackUrl: item.fallbackUrl,
      naturalWidth: item.width,
      naturalHeight: item.height,
    });

    if (insertMode === 'replace' && selectedBlock) {
      setBlocks((prev) =>
        prev.map((b) =>
          b.id === selectedBlock.id
            ? {
                ...newBlk,
                id: b.id,
                widthPercent: b.widthPercent,
                align: b.align,
                borderRadius: b.borderRadius,
                padding: b.padding,
                frameBg: b.frameBg,
                shadow: b.shadow,
              }
            : b
        )
      );
      setSelectedBlockId(selectedBlock.id);
    } else {
      setBlocks((prev) => [...prev, newBlk]);
      setSelectedBlockId(newBlk.id);
    }
  };

  const handleAddLocalFiles = (files: FileList | File[]) => {
    const valid = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(f.name)
    );
    if (valid.length === 0) return;

    const added: CatalogImageItem[] = valid.map((f) => {
      const objUrl = URL.createObjectURL(f);
      localObjectUrlsRef.current.push(objUrl);
      return {
        id: `local:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: f.name,
        folder: 'local',
        provider: 'local',
        srcUrl: objUrl,
        sizeBytes: f.size,
      };
    });

    setLocalImages((prev) => [...added, ...prev]);
    // Immediately place first uploaded file into the Mobile Box
    handleSelectCatalogImage(added[0]);
  };

  const handleAddCustomUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = customUrlInput.trim();
    if (!raw) return;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    const leaf = parsed.pathname.split('/').filter(Boolean).pop() || 'custom-image.webp';
    const item: CatalogImageItem = {
      id: `url:${Date.now()}`,
      name: leaf,
      folder: parsed.hostname,
      provider: 'local',
      srcUrl: parsed.toString(),
      sizeBytes: 0,
    };
    setLocalImages((prev) => [item, ...prev]);
    handleSelectCatalogImage(item);
    setCustomUrlInput('');
    setShowUrlInput(false);
  };

  const moveBlock = (id: string, dir: -1 | 1) => {
    setBlocks((prev) => {
      const idx = prev.findIndex((b) => b.id === id);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeBlock = (id: string) => {
    setBlocks((prev) => {
      const next = prev.filter((b) => b.id !== id);
      if (selectedBlockId === id) {
        setSelectedBlockId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  // Interactive crop drag handlers
  useEffect(() => {
    if (!dragState || !selectedBlock) return;

    const handlePointerMove = (e: PointerEvent) => {
      const stage = cropStageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxPct = ((e.clientX - dragState.startX) / rect.width) * 100;
      const dyPct = ((e.clientY - dragState.startY) / rect.height) * 100;
      const s = dragState.startCrop;
      const minSize = 10;

      let next: CropRect = { ...s };

      if (dragState.handle === 'move') {
        next.x = Math.max(0, Math.min(100 - s.width, s.x + dxPct));
        next.y = Math.max(0, Math.min(100 - s.height, s.y + dyPct));
      } else if (dragState.handle === 'se') {
        const w = Math.max(minSize, Math.min(100 - s.x, s.width + dxPct));
        const h = Math.max(minSize, Math.min(100 - s.y, s.height + dyPct));
        next = { ...s, width: w, height: h };
      } else if (dragState.handle === 'sw') {
        const maxLeftShift = s.width - minSize;
        const leftShift = Math.max(-s.x, Math.min(maxLeftShift, dxPct));
        next.x = s.x + leftShift;
        next.width = s.width - leftShift;
        next.height = Math.max(minSize, Math.min(100 - s.y, s.height + dyPct));
      } else if (dragState.handle === 'ne') {
        const maxTopShift = s.height - minSize;
        const topShift = Math.max(-s.y, Math.min(maxTopShift, dyPct));
        next.y = s.y + topShift;
        next.height = s.height - topShift;
        next.width = Math.max(minSize, Math.min(100 - s.x, s.width + dxPct));
      } else if (dragState.handle === 'nw') {
        const maxLeftShift = s.width - minSize;
        const leftShift = Math.max(-s.x, Math.min(maxLeftShift, dxPct));
        const maxTopShift = s.height - minSize;
        const topShift = Math.max(-s.y, Math.min(maxTopShift, dyPct));
        next.x = s.x + leftShift;
        next.width = s.width - leftShift;
        next.y = s.y + topShift;
        next.height = s.height - topShift;
      }

      // Maintain aspect lock when an explicit aspect ratio preset is selected
      const lockedRatio = getPresetAspectRatio(selectedBlock.cropPreset);
      if (
        lockedRatio &&
        dragState.handle !== 'move' &&
        selectedBlock.naturalWidth > 0 &&
        selectedBlock.naturalHeight > 0
      ) {
        const natRatio = selectedBlock.naturalWidth / selectedBlock.naturalHeight;
        // (next.width * natW) / (next.height * natH) = lockedRatio => height = width * (natRatio / lockedRatio)
        let desiredH = next.width * (natRatio / lockedRatio);
        if (next.y + desiredH > 100) {
          desiredH = 100 - next.y;
          next.width = Math.max(minSize, desiredH * (lockedRatio / natRatio));
        }
        next.height = Math.max(minSize, desiredH);
      }

      updateSelectedBlock((blk) => ({
        ...blk,
        crop: next,
      }));
    };

    const handlePointerUp = () => setDragState(null);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragState, selectedBlock?.id, selectedBlock?.cropPreset, selectedBlock?.naturalWidth, selectedBlock?.naturalHeight]);

  const handleCheckOutputSize = async (): Promise<RenderedImageOutput | null> => {
    if (!selectedBlock) return null;
    setIsCheckingOutput(true);
    setOutputError(null);
    try {
      const rendered = await renderBlockImageOutput(selectedBlock, {
        includeDesignFrame: selectedBlock.padding > 0 || selectedBlock.frameBg !== 'transparent',
      });
      setCheckedOutput(rendered);
      return rendered;
    } catch (err) {
      setOutputError(err instanceof Error ? err.message : 'Unable to generate output.');
      return null;
    } finally {
      setIsCheckingOutput(false);
    }
  };

  const handleDownloadEditedImage = async () => {
    if (!selectedBlock) return;
    const output = checkedOutput ?? (await handleCheckOutputSize());
    if (!output) return;
    const url = URL.createObjectURL(output.blob);
    const a = document.createElement('a');
    const cleanStem = sanitizeFileStem(saveName || selectedBlock.sourceName);
    a.href = url;
    a.download = `${cleanStem}.${output.extension}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSaveEditedToGitHub = async () => {
    if (!selectedBlock || !isUnlocked || !token || !owner || !repo) return;
    setIsSavingToGitHub(true);
    setOutputError(null);
    setSavedCdnNotice(null);
    try {
      const output = checkedOutput ?? (await renderBlockImageOutput(selectedBlock, {
        includeDesignFrame: selectedBlock.padding > 0 || selectedBlock.frameBg !== 'transparent',
      }));
      setCheckedOutput(output);
      const cleanDir = sanitizeFolderPath(saveFolder) || 'page-assets';
      const cleanStem = sanitizeFileStem(saveName || selectedBlock.sourceName);
      const fullPath = `${cleanDir}/${cleanStem}.${output.extension}`;

      const res = await uploadImageToGitHub({
        token,
        owner,
        repo,
        branch,
        fullPath,
        base64Content: output.base64,
        commitMessage: `Add cropped/designed ${fullPath} via GitCDN Studio Page`,
      });
      setSavedCdnNotice(res.cdnUrl);
      onSavedToGitHub(cleanDir);
    } catch (err) {
      setOutputError(err instanceof Error ? err.message : 'Failed to save to GitHub.');
    } finally {
      setIsSavingToGitHub(false);
    }
  };

  const handleDownloadMobilePagePng = async () => {
    if (blocks.length === 0) return;
    setIsExportingPage(true);
    setOutputError(null);
    try {
      const blob = await renderMobilePageToPng(blocks, pageConfig);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mobile-page-${pageConfig.deviceWidth}px.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setOutputError(err instanceof Error ? err.message : 'Unable to export mobile page PNG.');
    } finally {
      setIsExportingPage(false);
    }
  };

  const handleCopyMobileHtml = async () => {
    if (blocks.length === 0) return;
    const html = generateMobilePageHtml(blocks, pageConfig);
    await navigator.clipboard.writeText(html);
    setCopiedHtml(true);
    setTimeout(() => setCopiedHtml(false), 1800);
  };

  const selectedDims = selectedBlock ? getCroppedPixelDimensions(selectedBlock) : null;

  return (
    <div className="space-y-5">
      {/* Studio Top Heading */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Mobile Page &amp; Image Designer
          </h2>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
            Select any image on the left, drop it into the Mobile Box on the right, then crop, shrink without cropping, design, and check your final layout.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCleanPreviewMode((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              cleanPreviewMode
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            {cleanPreviewMode ? 'Editing View' : 'Check Clean Preview'}
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadMobilePagePng()}
            disabled={blocks.length === 0 || isExportingPage}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            {isExportingPage ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Download Page PNG
          </button>

          <button
            type="button"
            onClick={() => void handleCopyMobileHtml()}
            disabled={blocks.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            {copiedHtml ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Code2 className="h-3.5 w-3.5" />}
            {copiedHtml ? 'Copied HTML' : 'Copy HTML'}
          </button>
        </div>
      </div>

      {/* Main Split Workspace: Left = All Images Picker + Crop/Size/Design Studio | Right = Mobile Box */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* LEFT COLUMN (lg:col-span-7) */}
        <div className="space-y-5 lg:col-span-7">
          {/* 1. Image Picker with Dropdowns */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-slate-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  All Images
                </h3>
                <span className="text-xs text-slate-400">·</span>
                <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                  {filteredCatalog.length} shown
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Click behavior: Add vs Replace */}
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setInsertMode('add')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      insertMode === 'add'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    + Add to Box
                  </button>
                  <button
                    type="button"
                    onClick={() => setInsertMode('replace')}
                    disabled={!selectedBlock}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-45 ${
                      insertMode === 'replace'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    Replace Active
                  </button>
                </div>

                <input
                  ref={localFileInputRef}
                  type="file"
                  multiple
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      handleAddLocalFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => localFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Device Photo
                </button>
                <button
                  type="button"
                  onClick={() => setShowUrlInput((p) => !p)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Paste URL
                </button>
              </div>
            </div>

            {showUrlInput && (
              <form onSubmit={handleAddCustomUrl} className="flex items-center gap-2">
                <input
                  type="url"
                  value={customUrlInput}
                  onChange={(e) => setCustomUrlInput(e.target.value)}
                  placeholder="https://cdn.jsdelivr.net/gh/... or any image URL"
                  className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  Add Image
                </button>
              </form>
            )}

            {/* Dropdown Filters (Source + Folder/Category + Search) */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label htmlFor="page-source-select" className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Source / Host Dropdown
                </label>
                <select
                  id="page-source-select"
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="all">All Sources ({sourceOptions.all})</option>
                  <option value="github">
                    GitHub {owner && repo ? `(${repo})` : 'Repo'} ({sourceOptions.github})
                  </option>
                  <option value="imgbb">ImgBB ({sourceOptions.imgbb})</option>
                  <option value="imagekit">ImageKit ({sourceOptions.imagekit})</option>
                  <option value="cloudinary">Cloudinary ({sourceOptions.cloudinary})</option>
                  <option value="local">Local / URL ({sourceOptions.local})</option>
                </select>
              </div>

              <div>
                <label htmlFor="page-folder-select" className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Folder / Category Dropdown
                </label>
                <select
                  id="page-folder-select"
                  value={folderFilter}
                  onChange={(e) => setFolderFilter(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-medium text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="all">All Folders ({folderOptions.reduce((a, [, c]) => a + c, 0)})</option>
                  {folderOptions.map(([folderName, count]) => (
                    <option key={folderName} value={folderName}>
                      {folderName} ({count})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="page-image-search" className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Search Image
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="page-image-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="shirt-1, birthday..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            {/* Thumbnail Grid */}
            {filteredCatalog.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-4 py-7 text-center dark:border-slate-800 dark:bg-slate-950/60">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {catalogImages.length === 0
                    ? 'No images loaded yet. Unlock your GitHub Vault or pick a Device Photo above.'
                    : 'No images match the selected dropdown filter.'}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => localFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    Choose Device Image
                  </button>
                  {!isUnlocked && (
                    <button
                      type="button"
                      onClick={onNavigateVault}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      Unlock GitHub Images
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid max-h-60 grid-cols-3 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-4 md:grid-cols-5">
                {filteredCatalog.map((item) => {
                  const isUsedInBox = blocks.some((b) => b.srcUrl === item.srcUrl);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectCatalogImage(item)}
                      className={`group flex flex-col overflow-hidden rounded-lg border text-left transition-colors ${
                        isUsedInBox
                          ? 'border-blue-600 bg-blue-50/40 dark:border-blue-500 dark:bg-blue-950/20'
                          : 'border-slate-200 bg-white hover:border-slate-400 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="relative aspect-square w-full overflow-hidden bg-slate-100 dark:bg-slate-900">
                        <img
                          src={item.srcUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={(e) => {
                            if (item.fallbackUrl && e.currentTarget.src !== item.fallbackUrl) {
                              e.currentTarget.src = item.fallbackUrl;
                            }
                          }}
                          className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-105"
                        />
                        <span className="absolute right-1 bottom-1 flex h-6 w-6 items-center justify-center rounded-md bg-slate-900/80 text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <Plus className="h-3.5 w-3.5" />
                        </span>
                      </div>
                      <div className="p-1.5">
                        <div className="truncate font-mono text-[11px] font-medium text-slate-900 dark:text-slate-100">
                          {item.name}
                        </div>
                        <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {item.folder}
                          {item.sizeBytes > 0 ? ` · ${formatBytes(item.sizeBytes)}` : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. Crop, Size (No-Crop Shrink) & Design Editor for Selected Mobile Box Image */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            {!selectedBlock ? (
              <div className="py-10 text-center space-y-2">
                <Smartphone className="mx-auto h-8 w-8 text-slate-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Click any image above to open it inside the Mobile Box
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Once added, you can visually crop it, keep the full image while shrinking its size, style corners/padding/shadows, and verify output dimensions.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Editor Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5 dark:border-slate-800">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold text-slate-900 truncate dark:text-slate-100">
                      Editing: {selectedBlock.sourceName}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                      <span>
                        Original: {selectedBlock.naturalWidth || '?'}×{selectedBlock.naturalHeight || '?'} px
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Output: {selectedDims?.exportW}×{selectedDims?.exportH} px
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Mobile Width: {selectedBlock.widthPercent}%</span>
                    </div>
                  </div>

                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                    {(
                      [
                        { id: 'crop', label: 'Crop', icon: Crop },
                        { id: 'size', label: 'Size & Shrink', icon: Minimize2 },
                        { id: 'design', label: 'Design', icon: Palette },
                      ] as const
                    ).map((tab) => {
                      const Icon = tab.icon;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setStudioTab(tab.id)}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            studioTab === tab.id
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* TAB 1: INTERACTIVE CROP */}
                {studioTab === 'crop' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {CROP_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              const nextCrop = computeCenteredCropForPreset(
                                preset.id,
                                selectedBlock.naturalWidth || 1000,
                                selectedBlock.naturalHeight || 1000
                              );
                              updateSelectedBlock((blk) => ({
                                ...blk,
                                cropPreset: preset.id,
                                crop: nextCrop,
                              }));
                            }}
                            className={`rounded-md px-2.5 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                              selectedBlock.cropPreset === preset.id
                                ? 'bg-slate-900 text-white dark:bg-blue-600'
                                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedBlock((blk) => ({
                            ...blk,
                            cropPreset: 'original',
                            crop: { ...DEFAULT_CROP },
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset Full Image
                      </button>
                    </div>

                    {/* Visual Drag Crop Stage */}
                    <div className="flex justify-center rounded-xl border border-slate-200 bg-slate-950/95 p-4 dark:border-slate-800">
                      <div
                        ref={cropStageRef}
                        className="relative inline-block max-h-80 select-none overflow-hidden"
                      >
                        <img
                          src={selectedBlock.srcUrl}
                          alt={selectedBlock.sourceName}
                          referrerPolicy="no-referrer"
                          draggable={false}
                          onError={(e) => {
                            if (
                              selectedBlock.fallbackUrl &&
                              e.currentTarget.src !== selectedBlock.fallbackUrl
                            ) {
                              e.currentTarget.src = selectedBlock.fallbackUrl;
                            }
                          }}
                          className="block max-h-80 max-w-full object-contain opacity-40"
                        />

                        {/* Active Crop Region Window */}
                        <div
                          onPointerDown={(e) => {
                            e.preventDefault();
                            setDragState({
                              handle: 'move',
                              startX: e.clientX,
                              startY: e.clientY,
                              startCrop: { ...selectedBlock.crop },
                            });
                          }}
                          style={{
                            left: `${selectedBlock.crop.x}%`,
                            top: `${selectedBlock.crop.y}%`,
                            width: `${selectedBlock.crop.width}%`,
                            height: `${selectedBlock.crop.height}%`,
                          }}
                          className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(2,6,23,0.55)]"
                        >
                          {/* Sharp un-dimmed slice inside crop box */}
                          <div className="relative h-full w-full overflow-hidden">
                            <img
                              src={selectedBlock.srcUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              draggable={false}
                              style={{
                                position: 'absolute',
                                maxWidth: 'none',
                                width: `${(100 / Math.max(1, selectedBlock.crop.width)) * 100}%`,
                                height: `${(100 / Math.max(1, selectedBlock.crop.height)) * 100}%`,
                                left: `${-(selectedBlock.crop.x / Math.max(1, selectedBlock.crop.width)) * 100}%`,
                                top: `${-(selectedBlock.crop.y / Math.max(1, selectedBlock.crop.height)) * 100}%`,
                              }}
                              className="pointer-events-none select-none"
                            />
                            {/* Rule of thirds guides */}
                            <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                              {Array.from({ length: 9 }).map((_, idx) => (
                                <div key={idx} className="border border-white/25" />
                              ))}
                            </div>
                          </div>

                          {/* 4 Corner Drag Handles */}
                          {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                            <div
                              key={corner}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                setDragState({
                                  handle: corner,
                                  startX: e.clientX,
                                  startY: e.clientY,
                                  startCrop: { ...selectedBlock.crop },
                                });
                              }}
                              className={`absolute h-3.5 w-3.5 rounded-xs border border-slate-900 bg-white shadow-sm ${
                                corner === 'nw'
                                  ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                                  : corner === 'ne'
                                    ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                                    : corner === 'sw'
                                      ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                                      : '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Left X</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Math.round(100 - selectedBlock.crop.width))}
                          value={Math.round(selectedBlock.crop.x)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({
                              ...blk,
                              crop: { ...blk.crop, x: val },
                            }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Top Y</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Math.round(100 - selectedBlock.crop.height))}
                          value={Math.round(selectedBlock.crop.y)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({
                              ...blk,
                              crop: { ...blk.crop, y: val },
                            }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">
                          Crop W ({Math.round(selectedBlock.crop.width)}%)
                        </span>
                        <input
                          type="range"
                          min={10}
                          max={Math.round(100 - selectedBlock.crop.x)}
                          value={Math.round(selectedBlock.crop.width)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({
                              ...blk,
                              cropPreset: 'free',
                              crop: { ...blk.crop, width: val },
                            }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">
                          Crop H ({Math.round(selectedBlock.crop.height)}%)
                        </span>
                        <input
                          type="range"
                          min={10}
                          max={Math.round(100 - selectedBlock.crop.y)}
                          value={Math.round(selectedBlock.crop.height)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({
                              ...blk,
                              cropPreset: 'free',
                              crop: { ...blk.crop, height: val },
                            }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 2: SIZE & SHRINK (KEEP FULL IMAGE UNCROPPED BUT SMALLER) */}
                {studioTab === 'size' && (
                  <div className="space-y-4">
                    {/* Fit Mode: Keep Whole Image vs Fill */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Framing Mode (Full Image vs Fill)
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Use &ldquo;Full Image&rdquo; to shrink the image inside the Mobile Box without cutting any edges.
                        </div>
                      </div>
                      <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedBlock((blk) => ({
                              ...blk,
                              fitMode: 'contain',
                              cropPreset: 'original',
                              crop: { ...DEFAULT_CROP },
                            }))
                          }
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                            selectedBlock.fitMode === 'contain'
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <Minimize2 className="h-3.5 w-3.5" />
                          Full Image (No Crop)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedBlock((blk) => ({ ...blk, fitMode: 'cover' }))
                          }
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                            selectedBlock.fitMode === 'cover'
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                          Fill Frame
                        </button>
                      </div>
                    </div>

                    {/* Visual Width in Mobile Box + Alignment */}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Image Size in Mobile Box
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                            {selectedBlock.widthPercent}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={20}
                          max={100}
                          value={selectedBlock.widthPercent}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, widthPercent: val }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                        <div className="flex flex-wrap items-center gap-1">
                          {SCALE_WIDTH_PRESETS.map((p) => (
                            <button
                              key={p.value}
                              type="button"
                              onClick={() =>
                                updateSelectedBlock((blk) => ({ ...blk, widthPercent: p.value }))
                              }
                              className={`rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
                                selectedBlock.widthPercent === p.value
                                  ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-600 dark:bg-blue-600'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Alignment inside Mobile Box
                        </span>
                        <div className="inline-flex w-full rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-950">
                          {(
                            [
                              { id: 'left', label: 'Left', icon: AlignLeft },
                              { id: 'center', label: 'Center', icon: AlignCenter },
                              { id: 'right', label: 'Right', icon: AlignRight },
                            ] as const
                          ).map((item) => {
                            const Icon = item.icon;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() =>
                                  updateSelectedBlock((blk) => ({ ...blk, align: item.id }))
                                }
                                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                                  selectedBlock.align === item.id
                                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                                {item.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Actual Pixel Resolution & KB File Size Shrinker */}
                    <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Export Pixel Width &amp; File Size Shrink (Optional)
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {EXPORT_PIXEL_PRESETS.map((opt) => (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() =>
                              updateSelectedBlock((blk) => ({ ...blk, targetMaxWidth: opt.maxW }))
                            }
                            className={`rounded-md px-2.5 py-1.5 font-mono text-xs transition-colors ${
                              selectedBlock.targetMaxWidth === opt.maxW
                                ? 'bg-slate-900 text-white dark:bg-blue-600'
                                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <span className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Output Format
                          </span>
                          <div className="inline-flex w-full rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                            {(['webp', 'png', 'jpeg'] as OutputFormat[]).map((fmt) => (
                              <button
                                key={fmt}
                                type="button"
                                onClick={() =>
                                  updateSelectedBlock((blk) => ({ ...blk, outputFormat: fmt }))
                                }
                                className={`flex-1 rounded-md py-1.5 font-mono text-xs font-medium uppercase ${
                                  selectedBlock.outputFormat === fmt
                                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                                    : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {fmt}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <div className="mb-1 flex items-center justify-between text-[11px]">
                            <span className="font-medium text-slate-500 dark:text-slate-400">
                              Compression Quality
                            </span>
                            <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {selectedBlock.outputFormat === 'png'
                                ? 'Lossless'
                                : `${selectedBlock.outputQuality}%`}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={40}
                            max={100}
                            disabled={selectedBlock.outputFormat === 'png'}
                            value={selectedBlock.outputQuality}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              updateSelectedBlock((blk) => ({ ...blk, outputQuality: val }));
                            }}
                            className="mt-1.5 h-1.5 w-full accent-blue-600 disabled:opacity-40"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 3: DESIGN STYLING */}
                {studioTab === 'design' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Corner Radius
                          </span>
                          <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {selectedBlock.borderRadius}px
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={32}
                          value={selectedBlock.borderRadius}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, borderRadius: val }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>

                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Frame Padding
                          </span>
                          <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {selectedBlock.padding}px
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={28}
                          value={selectedBlock.padding}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, padding: val }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Frame Backdrop Color
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {FRAME_BG_SWATCHES.map((sw) => (
                            <button
                              key={sw.value}
                              type="button"
                              onClick={() =>
                                updateSelectedBlock((blk) => ({ ...blk, frameBg: sw.value }))
                              }
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                selectedBlock.frameBg === sw.value
                                  ? 'border-blue-600 ring-1 ring-blue-600 text-slate-900 dark:text-slate-100'
                                  : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {sw.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Border &amp; Shadow Style
                        </span>
                        <div className="grid grid-cols-4 gap-1">
                          {(
                            [
                              { id: 'none', label: 'None' },
                              { id: 'border', label: 'Line' },
                              { id: 'soft', label: 'Soft' },
                              { id: 'elevated', label: 'Deep' },
                            ] as Array<{ id: ShadowPreset; label: string }>
                          ).map((sh) => (
                            <button
                              key={sh.id}
                              type="button"
                              onClick={() =>
                                updateSelectedBlock((blk) => ({ ...blk, shadow: sh.id }))
                              }
                              className={`rounded-md py-1.5 text-xs font-medium ${
                                selectedBlock.shadow === sh.id
                                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                                  : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {sh.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Tone Adjustments */}
                    <div className="grid grid-cols-3 gap-3 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Brightness</span>
                          <span className="font-mono tabular-nums">{selectedBlock.brightness}%</span>
                        </div>
                        <input
                          type="range"
                          min={60}
                          max={140}
                          value={selectedBlock.brightness}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, brightness: val }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Contrast</span>
                          <span className="font-mono tabular-nums">{selectedBlock.contrast}%</span>
                        </div>
                        <input
                          type="range"
                          min={60}
                          max={140}
                          value={selectedBlock.contrast}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, contrast: val }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Color</span>
                          <span className="font-mono tabular-nums">{selectedBlock.saturate}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={160}
                          value={selectedBlock.saturate}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, saturate: val }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                    </div>

                    {/* Optional Product/Page Card Caption */}
                    <div className="space-y-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={selectedBlock.showCaption}
                          onChange={(e) =>
                            updateSelectedBlock((blk) => ({ ...blk, showCaption: e.target.checked }))
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Add Mobile Card Text &amp; Button below image</span>
                      </label>

                      {selectedBlock.showCaption && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <input
                            type="text"
                            value={selectedBlock.captionTitle}
                            onChange={(e) =>
                              updateSelectedBlock((blk) => ({ ...blk, captionTitle: e.target.value }))
                            }
                            placeholder="Title (e.g. Cotton Shirt)"
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <input
                            type="text"
                            value={selectedBlock.captionSubtitle}
                            onChange={(e) =>
                              updateSelectedBlock((blk) => ({
                                ...blk,
                                captionSubtitle: e.target.value,
                              }))
                            }
                            placeholder="Price / Subtitle (₹799)"
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <input
                            type="text"
                            value={selectedBlock.ctaLabel}
                            onChange={(e) =>
                              updateSelectedBlock((blk) => ({ ...blk, ctaLabel: e.target.value }))
                            }
                            placeholder="Button (e.g. Buy Now)"
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Check Output Size + Download / Save to GitHub */}
                <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCheckOutputSize()}
                        disabled={isCheckingOutput}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                      >
                        {isCheckingOutput ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                        )}
                        Check Final Size
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDownloadEditedImage()}
                        disabled={isCheckingOutput}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Image
                      </button>
                    </div>

                    {checkedOutput && (
                      <div className="font-mono text-xs text-emerald-700 tabular-nums dark:text-emerald-400">
                        Ready: {checkedOutput.width}×{checkedOutput.height} px ·{' '}
                        {formatBytes(checkedOutput.sizeBytes)} ({checkedOutput.extension.toUpperCase()})
                      </div>
                    )}
                  </div>

                  {/* Save directly into GitHub Repo */}
                  {isUnlocked && owner && repo && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-950">
                      <input
                        type="text"
                        value={saveFolder}
                        onChange={(e) => setSaveFolder(e.target.value)}
                        aria-label="Target GitHub folder"
                        placeholder="folder"
                        className="w-28 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <span className="font-mono text-xs text-slate-400">/</span>
                      <input
                        type="text"
                        value={saveName}
                        onChange={(e) => setSaveName(e.target.value)}
                        aria-label="Target filename"
                        placeholder="shirt-1-crop"
                        className="min-w-[140px] flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveEditedToGitHub()}
                        disabled={isSavingToGitHub}
                        className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500"
                      >
                        {isSavingToGitHub ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        Save to GitHub
                      </button>
                    </div>
                  )}

                  {outputError && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                      {outputError}
                    </div>
                  )}

                  {savedCdnNotice && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                      <span className="truncate font-mono">Live CDN: {savedCdnNotice}</span>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard.writeText(savedCdnNotice)}
                        className="inline-flex items-center gap-1 font-medium underline shrink-0"
                      >
                        <Copy className="h-3 w-3" />
                        Copy
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN: MOBILE BOX PREVIEW (lg:col-span-5) */}
        <div className="lg:col-span-5 lg:sticky lg:top-0">
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            {/* Mobile Frame Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-slate-600 dark:text-slate-300" />
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Mobile Box
                </span>
                <span className="text-xs text-slate-400">·</span>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {pageConfig.deviceWidth}px
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {([360, 390, 430] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPageConfig((p) => ({ ...p, deviceWidth: w }))}
                    className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                      pageConfig.deviceWidth === w
                        ? 'bg-slate-900 text-white dark:bg-blue-600'
                        : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile Canvas Background & Header Options */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 py-2 text-xs dark:border-slate-800">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Screen Bg:</span>
                {['#ffffff', '#f8fafc', '#fefce8', '#0f172a'].map((bg) => (
                  <button
                    key={bg}
                    type="button"
                    aria-label={`Set phone background ${bg}`}
                    onClick={() => setPageConfig((p) => ({ ...p, pageBg: bg }))}
                    style={{ backgroundColor: bg }}
                    className={`h-5 w-5 rounded border ${
                      pageConfig.pageBg === bg
                        ? 'border-blue-600 ring-2 ring-blue-600/30'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  />
                ))}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={pageConfig.showHeaderBar}
                  onChange={(e) =>
                    setPageConfig((p) => ({ ...p, showHeaderBar: e.target.checked }))
                  }
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Page Title</span>
              </label>

              {blocks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setBlocks([]);
                    setSelectedBlockId(null);
                  }}
                  className="text-[11px] font-medium text-red-600 hover:underline dark:text-red-400"
                >
                  Clear Box ({blocks.length})
                </button>
              )}
            </div>

            {pageConfig.showHeaderBar && (
              <input
                type="text"
                value={pageConfig.headerTitle}
                onChange={(e) => setPageConfig((p) => ({ ...p, headerTitle: e.target.value }))}
                placeholder="Mobile page header title..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            )}

            {/* Realistic Phone Mockup Shell */}
            <div className="flex justify-center overflow-x-auto py-1">
              <div
                style={{ width: `${Math.min(pageConfig.deviceWidth, 430)}px` }}
                className="shrink-0 overflow-hidden rounded-[34px] border-[8px] border-slate-900 bg-slate-900 shadow-lg dark:border-slate-700"
              >
                {/* Phone Top Notch / Status Bar */}
                <div className="flex items-center justify-between bg-slate-900 px-5 pt-2 pb-2.5 text-[10px] font-medium text-slate-200">
                  <span className="font-mono tabular-nums">9:41</span>
                  <div className="h-3.5 w-20 rounded-full bg-slate-950" />
                  <span className="font-mono tabular-nums">{pageConfig.deviceWidth}w</span>
                </div>

                {/* Inner Scrollable Mobile Screen */}
                <div
                  style={{
                    backgroundColor: pageConfig.pageBg,
                    padding: `${pageConfig.pagePadding}px`,
                    gap: `${pageConfig.blockGap}px`,
                  }}
                  className="flex min-h-[540px] max-h-[620px] flex-col overflow-y-auto"
                >
                  {pageConfig.showHeaderBar && (
                    <div
                      className={`border-b pb-2 text-sm font-semibold ${
                        pageConfig.pageBg === '#0f172a'
                          ? 'border-slate-800 text-white'
                          : 'border-slate-200 text-slate-900'
                      }`}
                    >
                      {pageConfig.headerTitle || 'Mobile Page Preview'}
                    </div>
                  )}

                  {blocks.length === 0 ? (
                    <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300/80 p-6 text-center">
                      <Layers className="h-8 w-8 text-slate-400" />
                      <div
                        className={`mt-2.5 text-xs font-semibold ${
                          pageConfig.pageBg === '#0f172a' ? 'text-slate-200' : 'text-slate-800'
                        }`}
                      >
                        Mobile Box is Empty
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Select any image from the left dropdown gallery or upload a device photo to check and design it here.
                      </p>
                    </div>
                  ) : (
                    blocks.map((blk, idx) => {
                      const isActive = !cleanPreviewMode && selectedBlock?.id === blk.id;
                      const justifyClass =
                        blk.align === 'left'
                          ? 'justify-start'
                          : blk.align === 'right'
                            ? 'justify-end'
                            : 'justify-center';

                      const shadowClass =
                        blk.shadow === 'elevated'
                          ? 'shadow-lg'
                          : blk.shadow === 'soft'
                            ? 'shadow-sm'
                            : blk.shadow === 'border'
                              ? 'border border-slate-300'
                              : '';

                      const natW = blk.naturalWidth || 1000;
                      const natH = blk.naturalHeight || 1000;
                      const croppedAspect = `${Math.max(1, (blk.crop.width / 100) * natW)} / ${Math.max(1, (blk.crop.height / 100) * natH)}`;
                      const innerRadius = Math.max(0, blk.borderRadius - Math.round(blk.padding * 0.35));

                      return (
                        <div key={blk.id} className={`flex w-full ${justifyClass}`}>
                          <div
                            onClick={() => {
                              if (!cleanPreviewMode) setSelectedBlockId(blk.id);
                            }}
                            style={{
                              width: `${blk.widthPercent}%`,
                              padding: `${blk.padding}px`,
                              backgroundColor: blk.frameBg,
                              borderRadius: `${blk.borderRadius}px`,
                            }}
                            className={`group relative overflow-hidden transition-all ${shadowClass} ${
                              cleanPreviewMode
                                ? ''
                                : isActive
                                  ? 'cursor-pointer ring-2 ring-blue-600 ring-offset-1'
                                  : 'cursor-pointer hover:ring-1 hover:ring-blue-400'
                            }`}
                          >
                            {/* Exact Cropped & Scaled Image Viewport */}
                            <div
                              style={{
                                aspectRatio: croppedAspect,
                                borderRadius: `${innerRadius}px`,
                              }}
                              className="relative w-full overflow-hidden"
                            >
                              <img
                                src={blk.srcUrl}
                                alt={blk.sourceName}
                                referrerPolicy="no-referrer"
                                onLoad={(e) => {
                                  const w = e.currentTarget.naturalWidth;
                                  const h = e.currentTarget.naturalHeight;
                                  if (w > 0 && h > 0 && (blk.naturalWidth !== w || blk.naturalHeight !== h)) {
                                    setBlocks((prev) =>
                                      prev.map((item) =>
                                        item.id === blk.id
                                          ? { ...item, naturalWidth: w, naturalHeight: h }
                                          : item
                                      )
                                    );
                                  }
                                }}
                                onError={(e) => {
                                  if (blk.fallbackUrl && e.currentTarget.src !== blk.fallbackUrl) {
                                    e.currentTarget.src = blk.fallbackUrl;
                                  }
                                }}
                                style={{
                                  position: 'absolute',
                                  maxWidth: 'none',
                                  width: `${(100 / Math.max(1, blk.crop.width)) * 100}%`,
                                  height: `${(100 / Math.max(1, blk.crop.height)) * 100}%`,
                                  left: `${-(blk.crop.x / Math.max(1, blk.crop.width)) * 100}%`,
                                  top: `${-(blk.crop.y / Math.max(1, blk.crop.height)) * 100}%`,
                                  objectFit: blk.fitMode,
                                  filter: `brightness(${blk.brightness}%) contrast(${blk.contrast}%) saturate(${blk.saturate}%)`,
                                }}
                              />
                            </div>

                            {blk.showCaption &&
                              (blk.captionTitle || blk.captionSubtitle || blk.ctaLabel) && (
                                <div className="px-1.5 pt-2 pb-1">
                                  {blk.captionTitle && (
                                    <div
                                      className={`text-xs font-semibold ${
                                        blk.frameBg === '#0f172a' || pageConfig.pageBg === '#0f172a'
                                          ? 'text-white'
                                          : 'text-slate-900'
                                      }`}
                                    >
                                      {blk.captionTitle}
                                    </div>
                                  )}
                                  {blk.captionSubtitle && (
                                    <div className="mt-0.5 text-[11px] text-slate-500">
                                      {blk.captionSubtitle}
                                    </div>
                                  )}
                                  {blk.ctaLabel && (
                                    <span className="mt-2 inline-block rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white">
                                      {blk.ctaLabel}
                                    </span>
                                  )}
                                </div>
                              )}

                            {/* Block Order / Delete Controls when Editing */}
                            {!cleanPreviewMode && (
                              <div className="absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded-md bg-slate-950/75 p-0.5 opacity-0 backdrop-blur-xs transition-opacity group-hover:opacity-100">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  aria-label="Move block up"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    moveBlock(blk.id, -1);
                                  }}
                                  className="rounded p-1 text-white hover:bg-white/20 disabled:opacity-35"
                                >
                                  <ArrowUp className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === blocks.length - 1}
                                  aria-label="Move block down"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    moveBlock(blk.id, 1);
                                  }}
                                  className="rounded p-1 text-white hover:bg-white/20 disabled:opacity-35"
                                >
                                  <ArrowDown className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Remove from Mobile Box"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeBlock(blk.id);
                                  }}
                                  className="rounded p-1 text-red-300 hover:bg-red-600/80 hover:text-white"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Home Indicator Bar */}
                <div className="flex justify-center bg-slate-900 py-2">
                  <div className="h-1 w-24 rounded-full bg-slate-600" />
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
