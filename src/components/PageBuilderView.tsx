import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Code2,
  Columns2,
  Copy,
  Crop,
  Download,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  Plus,
  Replace,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  SlidersHorizontal,
  Smartphone,
  Square,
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
  getRotatedDimensions,
  normalizeRotation,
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
type ActiveTargetZone = 'stage' | 'main';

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
  { label: 'Original', maxW: null },
  { label: '1200px', maxW: 1200 },
  { label: '800px', maxW: 800 },
  { label: '480px', maxW: 480 },
  { label: '320px', maxW: 320 },
];

const FRAME_BG_SWATCHES = [
  { label: 'None', value: 'transparent' },
  { label: 'White', value: '#ffffff' },
  { label: 'Slate', value: '#f8fafc' },
  { label: 'Warm', value: '#fef3c7' },
  { label: 'Sky', value: '#e0f2fe' },
  { label: 'Dark', value: '#0f172a' },
];

/** Renders a block's rotated, flipped, cropped image cleanly inside a DOM slot */
const RenderedBlockImage: React.FC<{
  block: MobileImageBlock;
  onMeasured?: (w: number, h: number) => void;
}> = ({ block, onMeasured }) => {
  const natW = block.naturalWidth || 1000;
  const natH = block.naturalHeight || 1000;
  const { rotW, rotH } = getRotatedDimensions(natW, natH, block.rotation);
  const croppedAspect = `${Math.max(1, (block.crop.width / 100) * rotW)} / ${Math.max(
    1,
    (block.crop.height / 100) * rotH
  )}`;
  const innerRadius = Math.max(0, block.borderRadius - Math.round(block.padding * 0.35));

  return (
    <div
      style={{
        aspectRatio: croppedAspect,
        borderRadius: `${innerRadius}px`,
      }}
      className="relative w-full overflow-hidden"
    >
      <div
        style={{
          position: 'absolute',
          width: `${(100 / Math.max(1, block.crop.width)) * 100}%`,
          height: `${(100 / Math.max(1, block.crop.height)) * 100}%`,
          left: `${-(block.crop.x / Math.max(1, block.crop.width)) * 100}%`,
          top: `${-(block.crop.y / Math.max(1, block.crop.height)) * 100}%`,
        }}
      >
        <img
          src={block.srcUrl}
          alt={block.sourceName}
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={(e) => {
            const w = e.currentTarget.naturalWidth;
            const h = e.currentTarget.naturalHeight;
            if (w > 0 && h > 0 && (block.naturalWidth !== w || block.naturalHeight !== h)) {
              onMeasured?.(w, h);
            }
          }}
          onError={(e) => {
            if (block.fallbackUrl && e.currentTarget.src !== block.fallbackUrl) {
              e.currentTarget.src = block.fallbackUrl;
            }
          }}
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            maxWidth: 'none',
            width: `${(natW / rotW) * 100}%`,
            height: `${(natH / rotH) * 100}%`,
            transform: `translate(-50%, -50%) rotate(${block.rotation}deg) scaleX(${block.flipH ? -1 : 1}) scaleY(${block.flipV ? -1 : 1})`,
            objectFit: block.fitMode,
            filter: `brightness(${block.brightness}%) contrast(${block.contrast}%) saturate(${block.saturate}%)`,
          }}
        />
      </div>
    </div>
  );
};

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

  // Dual-Mobile State: Mobile 1 (Stage/Crop Workbench) + Mobile 2 (Main Output Mobile)
  const [stageBlocks, setStageBlocks] = useState<MobileImageBlock[]>([]);
  const [mainBlocks, setMainBlocks] = useState<MobileImageBlock[]>([]);
  const [activeZone, setActiveZone] = useState<ActiveTargetZone>('stage');
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [selectedMainId, setSelectedMainId] = useState<string | null>(null);

  const [studioTab, setStudioTab] = useState<StudioTab>('crop');
  const [cleanPreviewMode, setCleanPreviewMode] = useState<boolean>(false);
  const [compactPhones, setCompactPhones] = useState<boolean>(true);
  const [insertPosition, setInsertPosition] = useState<'top' | 'bottom' | 'after-selected'>('bottom');

  const [pageConfig, setPageConfig] = useState<MobilePageConfig>({
    deviceWidth: 390,
    pageBg: '#ffffff',
    pagePadding: 12,
    blockGap: 10,
    showHeaderBar: false,
    headerTitle: 'Mobile Page Preview',
  });

  // Output check & GitHub save state
  const [checkedOutput, setCheckedOutput] = useState<RenderedImageOutput | null>(null);
  const [isCheckingOutput, setIsCheckingOutput] = useState<boolean>(false);
  const [outputError, setOutputError] = useState<string | null>(null);
  const [isExportingPage, setIsExportingPage] = useState<boolean>(false);
  const [copiedHtml, setCopiedHtml] = useState<boolean>(false);
  const [showSaveGitHub, setShowSaveGitHub] = useState<boolean>(false);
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

  const sourceOptions = useMemo(
    () => ({
      all: catalogImages.length,
      github: catalogImages.filter((i) => i.provider === 'github').length,
      imgbb: catalogImages.filter((i) => i.provider === 'imgbb').length,
      imagekit: catalogImages.filter((i) => i.provider === 'imagekit').length,
      cloudinary: catalogImages.filter((i) => i.provider === 'cloudinary').length,
      local: catalogImages.filter((i) => i.provider === 'local').length,
    }),
    [catalogImages]
  );

  const folderOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of catalogImages) {
      if (sourceFilter !== 'all' && item.provider !== sourceFilter) continue;
      map.set(item.folder, (map.get(item.folder) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [catalogImages, sourceFilter]);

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

  const selectedStageBlock = useMemo(
    () => stageBlocks.find((b) => b.id === selectedStageId) ?? stageBlocks[0] ?? null,
    [stageBlocks, selectedStageId]
  );

  const selectedMainBlock = useMemo(
    () => mainBlocks.find((b) => b.id === selectedMainId) ?? mainBlocks[0] ?? null,
    [mainBlocks, selectedMainId]
  );

  const selectedBlock = useMemo(() => {
    if (activeZone === 'main' && selectedMainBlock) return selectedMainBlock;
    if (selectedStageBlock) return selectedStageBlock;
    return selectedMainBlock;
  }, [activeZone, selectedMainBlock, selectedStageBlock]);

  const effectiveZone: ActiveTargetZone =
    activeZone === 'main' && selectedMainBlock
      ? 'main'
      : selectedStageBlock
        ? 'stage'
        : 'main';

  useEffect(() => {
    if (!selectedBlock) return;
    const dot = selectedBlock.sourceName.lastIndexOf('.');
    const base = dot > 0 ? selectedBlock.sourceName.slice(0, dot) : selectedBlock.sourceName;
    setSaveName(`${sanitizeFileStem(base)}-edited`);
    setCheckedOutput(null);
    setOutputError(null);
    setSavedCdnNotice(null);
  }, [selectedBlock?.id]);

  useEffect(() => {
    setCheckedOutput(null);
    setOutputError(null);
  }, [
    selectedBlock?.rotation,
    selectedBlock?.flipH,
    selectedBlock?.flipV,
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
    if (effectiveZone === 'main') {
      setMainBlocks((prev) => prev.map((b) => (b.id === selectedBlock.id ? updater(b) : b)));
    } else {
      setStageBlocks((prev) => prev.map((b) => (b.id === selectedBlock.id ? updater(b) : b)));
    }
  };

  const updateBlockMeasuredSize = (
    zone: ActiveTargetZone,
    id: string,
    w: number,
    h: number
  ) => {
    const apply = (prev: MobileImageBlock[]) =>
      prev.map((item) =>
        item.id === id ? { ...item, naturalWidth: w, naturalHeight: h } : item
      );
    if (zone === 'main') setMainBlocks(apply);
    else setStageBlocks(apply);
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
      const merged: MobileImageBlock = {
        ...newBlk,
        id: selectedBlock.id,
        colSpan: selectedBlock.colSpan,
        widthPercent: selectedBlock.widthPercent,
        align: selectedBlock.align,
        borderRadius: selectedBlock.borderRadius,
        padding: selectedBlock.padding,
        frameBg: selectedBlock.frameBg,
        shadow: selectedBlock.shadow,
      };
      if (effectiveZone === 'main') {
        setMainBlocks((prev) => prev.map((b) => (b.id === selectedBlock.id ? merged : b)));
      } else {
        setStageBlocks((prev) => prev.map((b) => (b.id === selectedBlock.id ? merged : b)));
      }
      return;
    }

    // Add newly picked image to Mobile 1 (Stage Workbench) and focus it
    setStageBlocks((prev) => [...prev, newBlk]);
    setSelectedStageId(newBlk.id);
    setActiveZone('stage');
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

  const pushStageBlockToMain = (
    sourceBlock: MobileImageBlock,
    placement: 'top' | 'bottom' | 'after-selected' | 'replace-selected'
  ) => {
    const cloned: MobileImageBlock = {
      ...sourceBlock,
      crop: { ...sourceBlock.crop },
      id: `main-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    };

    if (placement === 'replace-selected' && selectedMainBlock) {
      setMainBlocks((prev) =>
        prev.map((b) => (b.id === selectedMainBlock.id ? { ...cloned, id: b.id } : b))
      );
      setSelectedMainId(selectedMainBlock.id);
      setActiveZone('main');
      return;
    }

    setMainBlocks((prev) => {
      if (placement === 'top') {
        return [cloned, ...prev];
      }
      if (placement === 'after-selected' && selectedMainBlock) {
        const idx = prev.findIndex((b) => b.id === selectedMainBlock.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy.splice(idx + 1, 0, cloned);
          return copy;
        }
      }
      return [...prev, cloned];
    });
    setSelectedMainId(cloned.id);
    setActiveZone('main');
  };

  const moveBlockInList = (zone: ActiveTargetZone, id: string, dir: -1 | 1 | 'top' | 'bottom') => {
    const setter = zone === 'main' ? setMainBlocks : setStageBlocks;
    setter((prev) => {
      const idx = prev.findIndex((b) => b.id === id);
      if (idx < 0) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      if (dir === 'top') {
        copy.unshift(item);
      } else if (dir === 'bottom') {
        copy.push(item);
      } else {
        const target = Math.max(0, Math.min(copy.length, idx + dir));
        copy.splice(target, 0, item);
      }
      return copy;
    });
  };

  const removeBlockFromList = (zone: ActiveTargetZone, id: string) => {
    if (zone === 'main') {
      setMainBlocks((prev) => {
        const next = prev.filter((b) => b.id !== id);
        if (selectedMainId === id) {
          setSelectedMainId(next[0]?.id ?? null);
        }
        return next;
      });
    } else {
      setStageBlocks((prev) => {
        const next = prev.filter((b) => b.id !== id);
        if (selectedStageId === id) {
          setSelectedStageId(next[0]?.id ?? null);
        }
        return next;
      });
    }
  };

  // Interactive crop drag handlers (operates in rotated coordinate space)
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

      const lockedRatio = getPresetAspectRatio(selectedBlock.cropPreset);
      if (
        lockedRatio &&
        dragState.handle !== 'move' &&
        selectedBlock.naturalWidth > 0 &&
        selectedBlock.naturalHeight > 0
      ) {
        const { rotW, rotH } = getRotatedDimensions(
          selectedBlock.naturalWidth,
          selectedBlock.naturalHeight,
          selectedBlock.rotation
        );
        const rotRatio = rotW / rotH;
        let desiredH = next.width * (rotRatio / lockedRatio);
        if (next.y + desiredH > 100) {
          desiredH = 100 - next.y;
          next.width = Math.max(minSize, desiredH * (lockedRatio / rotRatio));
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
  }, [
    dragState,
    selectedBlock?.id,
    effectiveZone,
    selectedBlock?.cropPreset,
    selectedBlock?.rotation,
    selectedBlock?.naturalWidth,
    selectedBlock?.naturalHeight,
  ]);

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
      const output =
        checkedOutput ??
        (await renderBlockImageOutput(selectedBlock, {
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
    if (mainBlocks.length === 0) return;
    setIsExportingPage(true);
    setOutputError(null);
    try {
      const blob = await renderMobilePageToPng(mainBlocks, pageConfig);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `main-mobile-page-${pageConfig.deviceWidth}px.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setOutputError(err instanceof Error ? err.message : 'Unable to export mobile page PNG.');
    } finally {
      setIsExportingPage(false);
    }
  };

  const handleCopyMobileHtml = async () => {
    if (mainBlocks.length === 0) return;
    const html = generateMobilePageHtml(mainBlocks, pageConfig);
    await navigator.clipboard.writeText(html);
    setCopiedHtml(true);
    setTimeout(() => setCopiedHtml(false), 1800);
  };

  const selectedDims = selectedBlock ? getCroppedPixelDimensions(selectedBlock) : null;
  const stageSelectedRot = selectedBlock
    ? getRotatedDimensions(
        selectedBlock.naturalWidth || 1000,
        selectedBlock.naturalHeight || 1000,
        selectedBlock.rotation
      )
    : null;

  return (
    <div className="space-y-3">
      {/* Compact Top Studio Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Dual-Mobile Page Studio
          </h2>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Mobile 1: Crop &amp; Fit · Mobile 2: Final Output
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Compact vs Full Phone Display Toggle */}
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setCompactPhones(true)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                compactPhones
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Fit Screen
            </button>
            <button
              type="button"
              onClick={() => setCompactPhones(false)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                !compactPhones
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              1:1 Size
            </button>
          </div>

          <button
            type="button"
            onClick={() => setCleanPreviewMode((p) => !p)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              cleanPreviewMode
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            {cleanPreviewMode ? 'Edit Mode' : 'Clean Check'}
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadMobilePagePng()}
            disabled={mainBlocks.length === 0 || isExportingPage}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            {isExportingPage ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Main PNG
          </button>

          <button
            type="button"
            onClick={() => void handleCopyMobileHtml()}
            disabled={mainBlocks.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            {copiedHtml ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Code2 className="h-3.5 w-3.5" />
            )}
            {copiedHtml ? 'Copied' : 'HTML'}
          </button>
        </div>
      </div>

      {/* Responsive 3-Pane Workspace: Left (5/12) Images + Crop/Rotate/Size/Design | Right (7/12) 2 Mobile Boxes Side-by-Side */}
      <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-12">
        {/* LEFT PANE: ALL IMAGES + SEPARATE CROP / ROTATE / DESIGN WORKBENCH */}
        <div className="space-y-3 xl:col-span-5">
          {/* 1. Compact Image Selector with Dropdowns */}
          <section className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <FolderOpen className="h-3.5 w-3.5 text-slate-500" />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  All Images
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  ({filteredCatalog.length})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setInsertMode('add')}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                      insertMode === 'add'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    + Stage
                  </button>
                  <button
                    type="button"
                    onClick={() => setInsertMode('replace')}
                    disabled={!selectedBlock}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium whitespace-nowrap disabled:opacity-45 ${
                      insertMode === 'replace'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Replace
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
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <ImagePlus className="h-3 w-3" />
                  File
                </button>
                <button
                  type="button"
                  onClick={() => setShowUrlInput((p) => !p)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Link2 className="h-3 w-3" />
                  URL
                </button>
              </div>
            </div>

            {showUrlInput && (
              <form onSubmit={handleAddCustomUrl} className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={customUrlInput}
                  onChange={(e) => setCustomUrlInput(e.target.value)}
                  placeholder="https://cdn.jsdelivr.net/gh/..."
                  className="flex-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
                >
                  Add
                </button>
              </form>
            )}

            {/* Tight 3-control Dropdown Bar */}
            <div className="grid grid-cols-3 gap-1.5">
              <select
                aria-label="Source dropdown"
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="all">All ({sourceOptions.all})</option>
                <option value="github">GitHub ({sourceOptions.github})</option>
                <option value="imgbb">ImgBB ({sourceOptions.imgbb})</option>
                <option value="imagekit">ImageKit ({sourceOptions.imagekit})</option>
                <option value="cloudinary">Cloudinary ({sourceOptions.cloudinary})</option>
                <option value="local">Local ({sourceOptions.local})</option>
              </select>

              <select
                aria-label="Folder dropdown"
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[11px] font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="all">All Folders</option>
                {folderOptions.map(([folderName, count]) => (
                  <option key={folderName} value={folderName}>
                    {folderName} ({count})
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  aria-label="Search images"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search..."
                  className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pr-2 pl-6 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            {filteredCatalog.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <span>
                  {catalogImages.length === 0
                    ? 'Unlock GitHub or pick a Device Photo.'
                    : 'No images match this filter.'}
                </span>
                {!isUnlocked && (
                  <button
                    type="button"
                    onClick={onNavigateVault}
                    className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white dark:bg-blue-600"
                  >
                    Connect GitHub
                  </button>
                )}
              </div>
            ) : (
              <div className="grid max-h-36 grid-cols-4 gap-1.5 overflow-y-auto pr-0.5 sm:grid-cols-5">
                {filteredCatalog.map((item) => {
                  const inMain = mainBlocks.some((b) => b.srcUrl === item.srcUrl);
                  const inStage = stageBlocks.some((b) => b.srcUrl === item.srcUrl);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectCatalogImage(item)}
                      title={`${item.folder}/${item.name}`}
                      className={`group relative flex flex-col overflow-hidden rounded-md border text-left transition-colors ${
                        inMain
                          ? 'border-emerald-500 bg-emerald-50/30 dark:border-emerald-500'
                          : inStage
                            ? 'border-blue-600 bg-blue-50/30 dark:border-blue-500'
                            : 'border-slate-200 bg-white hover:border-slate-400 dark:border-slate-800 dark:bg-slate-950'
                      }`}
                    >
                      <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100 dark:bg-slate-900">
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
                        <span className="absolute right-0.5 bottom-0.5 flex h-4 w-4 items-center justify-center rounded bg-slate-900/80 text-white opacity-0 group-hover:opacity-100">
                          <Plus className="h-2.5 w-2.5" />
                        </span>
                      </div>
                      <div className="truncate px-1 py-0.5 font-mono text-[10px] text-slate-700 dark:text-slate-300">
                        {item.name}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. Separate Crop, Rotate, Size & Design Workbench */}
          <section className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            {!selectedBlock ? (
              <div className="py-8 text-center space-y-1.5">
                <Crop className="mx-auto h-6 w-6 text-slate-400" />
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Click any image above to load it into Mobile 1
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Crop, rotate, resize without cutting edges, style, and place into Main Output Mobile.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Active Block Header + Mode Switch */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-800">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          effectiveZone === 'main'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                        }`}
                      >
                        {effectiveZone === 'main' ? 'Main Output' : 'Mobile 1 Stage'}
                      </span>
                      <span className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {selectedBlock.sourceName}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                      <span>
                        Out: {selectedDims?.exportW}×{selectedDims?.exportH}px
                      </span>
                      <span>·</span>
                      <span>Rot: {selectedBlock.rotation}°</span>
                      <span>·</span>
                      <span>W: {selectedBlock.widthPercent}%</span>
                    </div>
                  </div>

                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                    {(
                      [
                        { id: 'crop', label: 'Crop & Rotate', icon: Crop },
                        { id: 'size', label: 'Size & Fit', icon: Minimize2 },
                        { id: 'design', label: 'Design', icon: Palette },
                      ] as const
                    ).map((tab) => {
                      const Icon = tab.icon;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setStudioTab(tab.id)}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                            studioTab === tab.id
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* TAB 1: CROP & ROTATION */}
                {studioTab === 'crop' && (
                  <div className="space-y-2.5">
                    {/* Aspect Ratios */}
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {CROP_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              const nextCrop = computeCenteredCropForPreset(
                                preset.id,
                                selectedBlock.naturalWidth || 1000,
                                selectedBlock.naturalHeight || 1000,
                                selectedBlock.rotation
                              );
                              updateSelectedBlock((blk) => ({
                                ...blk,
                                cropPreset: preset.id,
                                crop: nextCrop,
                              }));
                            }}
                            className={`rounded px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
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
                            rotation: 0,
                            flipH: false,
                            flipV: false,
                            cropPreset: 'original',
                            crop: { ...DEFAULT_CROP },
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Reset
                      </button>
                    </div>

                    {/* Rotation & Flip Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedBlock((blk) => ({
                              ...blk,
                              rotation: normalizeRotation(blk.rotation - 90),
                            }))
                          }
                          title="Rotate 90° Left"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          <RotateCcw className="h-3 w-3" />
                          -90°
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedBlock((blk) => ({
                              ...blk,
                              rotation: normalizeRotation(blk.rotation + 90),
                            }))
                          }
                          title="Rotate 90° Right"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          <RotateCw className="h-3 w-3" />
                          +90°
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedBlock((blk) => ({ ...blk, flipH: !blk.flipH }))
                          }
                          title="Flip Horizontal"
                          className={`rounded border px-1.5 py-1 text-[11px] ${
                            selectedBlock.flipH
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          }`}
                        >
                          <FlipHorizontal2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedBlock((blk) => ({ ...blk, flipV: !blk.flipV }))
                          }
                          title="Flip Vertical"
                          className={`rounded border px-1.5 py-1 text-[11px] ${
                            selectedBlock.flipV
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          }`}
                        >
                          <FlipVertical2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-1 items-center gap-2 min-w-[140px]">
                        <span className="text-[10px] font-medium text-slate-500">Angle</span>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          value={selectedBlock.rotation}
                          onChange={(e) => {
                            const deg = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, rotation: deg }));
                          }}
                          className="h-1.5 flex-1 accent-blue-600"
                        />
                        <span className="w-9 text-right font-mono text-[11px] tabular-nums text-slate-800 dark:text-slate-200">
                          {selectedBlock.rotation}°
                        </span>
                      </div>
                    </div>

                    {/* Compact Visual Drag Crop Stage (respects Rotation & Flip!) */}
                    <div className="flex justify-center rounded-lg border border-slate-200 bg-slate-950 p-2.5 dark:border-slate-800">
                      <div
                        ref={cropStageRef}
                        style={{
                          aspectRatio: stageSelectedRot
                            ? `${stageSelectedRot.rotW} / ${stageSelectedRot.rotH}`
                            : '4 / 3',
                        }}
                        className="relative h-48 max-w-full select-none overflow-hidden"
                      >
                        {/* Dimmed Background Rotated Image */}
                        <img
                          src={selectedBlock.srcUrl}
                          alt={selectedBlock.sourceName}
                          referrerPolicy="no-referrer"
                          draggable={false}
                          style={{
                            position: 'absolute',
                            left: '50%',
                            top: '50%',
                            maxWidth: 'none',
                            width: `${((selectedBlock.naturalWidth || 1000) / (stageSelectedRot?.rotW || 1000)) * 100}%`,
                            height: `${((selectedBlock.naturalHeight || 1000) / (stageSelectedRot?.rotH || 1000)) * 100}%`,
                            transform: `translate(-50%, -50%) rotate(${selectedBlock.rotation}deg) scaleX(${selectedBlock.flipH ? -1 : 1}) scaleY(${selectedBlock.flipV ? -1 : 1})`,
                          }}
                          className="opacity-35 pointer-events-none"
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
                          <div className="relative h-full w-full overflow-hidden">
                            <div
                              style={{
                                position: 'absolute',
                                width: `${(100 / Math.max(1, selectedBlock.crop.width)) * 100}%`,
                                height: `${(100 / Math.max(1, selectedBlock.crop.height)) * 100}%`,
                                left: `${-(selectedBlock.crop.x / Math.max(1, selectedBlock.crop.width)) * 100}%`,
                                top: `${-(selectedBlock.crop.y / Math.max(1, selectedBlock.crop.height)) * 100}%`,
                              }}
                            >
                              <img
                                src={selectedBlock.srcUrl}
                                alt=""
                                referrerPolicy="no-referrer"
                                draggable={false}
                                style={{
                                  position: 'absolute',
                                  left: '50%',
                                  top: '50%',
                                  maxWidth: 'none',
                                  width: `${((selectedBlock.naturalWidth || 1000) / (stageSelectedRot?.rotW || 1000)) * 100}%`,
                                  height: `${((selectedBlock.naturalHeight || 1000) / (stageSelectedRot?.rotH || 1000)) * 100}%`,
                                  transform: `translate(-50%, -50%) rotate(${selectedBlock.rotation}deg) scaleX(${selectedBlock.flipH ? -1 : 1}) scaleY(${selectedBlock.flipV ? -1 : 1})`,
                                }}
                                className="pointer-events-none select-none"
                              />
                            </div>
                            <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                              {Array.from({ length: 9 }).map((_, idx) => (
                                <div key={idx} className="border border-white/25" />
                              ))}
                            </div>
                          </div>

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
                              className={`absolute h-3 w-3 rounded-xs border border-slate-900 bg-white shadow-sm ${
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

                    {/* Fine Crop Sliders */}
                    <div className="grid grid-cols-4 gap-2 text-[11px]">
                      <div>
                        <span className="text-slate-500">X</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Math.round(100 - selectedBlock.crop.width))}
                          value={Math.round(selectedBlock.crop.x)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, crop: { ...blk.crop, x: val } }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500">Y</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Math.round(100 - selectedBlock.crop.height))}
                          value={Math.round(selectedBlock.crop.y)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, crop: { ...blk.crop, y: val } }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500">W {Math.round(selectedBlock.crop.width)}%</span>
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
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <span className="text-slate-500">H {Math.round(selectedBlock.crop.height)}%</span>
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
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 2: SIZE, NO-CROP SHRINK & FIT PLACEMENT */}
                {studioTab === 'size' && (
                  <div className="space-y-3">
                    {/* Keep Full Image vs Fill */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950">
                      <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                        Fit Mode
                      </span>
                      <div className="inline-flex rounded-md bg-slate-200/70 p-0.5 dark:bg-slate-800">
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
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                            selectedBlock.fitMode === 'contain'
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <Minimize2 className="h-3 w-3" />
                          Full Image (No Crop)
                        </button>
                        <button
                          type="button"
                          onClick={() => updateSelectedBlock((blk) => ({ ...blk, fitMode: 'cover' }))}
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                            selectedBlock.fitMode === 'cover'
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          <Maximize2 className="h-3 w-3" />
                          Fill Frame
                        </button>
                      </div>
                    </div>

                    {/* Display Width % & Row Slot (Full vs Side-by-Side) */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px]">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Size in Mobile
                          </span>
                          <span className="font-mono font-semibold text-blue-600 tabular-nums">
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
                        <div className="flex flex-wrap gap-1">
                          {SCALE_WIDTH_PRESETS.map((p) => (
                            <button
                              key={p.value}
                              type="button"
                              onClick={() =>
                                updateSelectedBlock((blk) => ({ ...blk, widthPercent: p.value }))
                              }
                              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                selectedBlock.widthPercent === p.value
                                  ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-600 dark:bg-blue-600'
                                  : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                          Row Placement &amp; Align
                        </span>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => updateSelectedBlock((blk) => ({ ...blk, colSpan: 'full' }))}
                            className={`inline-flex flex-1 items-center justify-center gap-1 rounded border py-1 text-[11px] font-medium ${
                              selectedBlock.colSpan === 'full'
                                ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-600 dark:bg-blue-600'
                                : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <Square className="h-3 w-3" />
                            Full Row
                          </button>
                          <button
                            type="button"
                            onClick={() => updateSelectedBlock((blk) => ({ ...blk, colSpan: 'half' }))}
                            className={`inline-flex flex-1 items-center justify-center gap-1 rounded border py-1 text-[11px] font-medium ${
                              selectedBlock.colSpan === 'half'
                                ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-600 dark:bg-blue-600'
                                : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <Columns2 className="h-3 w-3" />
                            2-Col Half
                          </button>
                        </div>

                        <div className="inline-flex w-full rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
                          {(
                            [
                              { id: 'left', icon: AlignLeft },
                              { id: 'center', icon: AlignCenter },
                              { id: 'right', icon: AlignRight },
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
                                className={`flex flex-1 items-center justify-center rounded py-1 ${
                                  selectedBlock.align === item.id
                                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                                    : 'text-slate-500'
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Top Margin + Export Shrink */}
                    <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-2.5 sm:grid-cols-2 dark:border-slate-800">
                      <div>
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-600 dark:text-slate-400">Top Spacing (Upar Gap)</span>
                          <span className="font-mono tabular-nums">{selectedBlock.marginTop}px</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={48}
                          value={selectedBlock.marginTop}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, marginTop: val }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>

                      <div>
                        <div className="mb-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          File Pixel Width
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {EXPORT_PIXEL_PRESETS.map((opt) => (
                            <button
                              key={opt.label}
                              type="button"
                              onClick={() =>
                                updateSelectedBlock((blk) => ({ ...blk, targetMaxWidth: opt.maxW }))
                              }
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                selectedBlock.targetMaxWidth === opt.maxW
                                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                                  : 'border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="inline-flex rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                        {(['webp', 'png', 'jpeg'] as OutputFormat[]).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() =>
                              updateSelectedBlock((blk) => ({ ...blk, outputFormat: fmt }))
                            }
                            className={`flex-1 rounded py-1 font-mono text-[10px] font-medium uppercase ${
                              selectedBlock.outputFormat === fmt
                                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {fmt}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-500">Qual</span>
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
                          className="h-1.5 flex-1 accent-blue-600 disabled:opacity-40"
                        />
                        <span className="w-8 text-right font-mono text-[10px] tabular-nums">
                          {selectedBlock.outputFormat === 'png'
                            ? 'Max'
                            : `${selectedBlock.outputQuality}%`}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 3: DESIGN */}
                {studioTab === 'design' && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3 text-[11px]">
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Radius</span>
                          <span className="font-mono tabular-nums">{selectedBlock.borderRadius}px</span>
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
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Padding</span>
                          <span className="font-mono tabular-nums">{selectedBlock.padding}px</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={24}
                          value={selectedBlock.padding}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, padding: val }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {FRAME_BG_SWATCHES.map((sw) => (
                          <button
                            key={sw.value}
                            type="button"
                            onClick={() =>
                              updateSelectedBlock((blk) => ({ ...blk, frameBg: sw.value }))
                            }
                            className={`rounded border px-2 py-0.5 text-[10px] font-medium ${
                              selectedBlock.frameBg === sw.value
                                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                                : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {sw.label}
                          </button>
                        ))}
                      </div>

                      <div className="inline-flex rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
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
                            onClick={() => updateSelectedBlock((blk) => ({ ...blk, shadow: sh.id }))}
                            className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                              selectedBlock.shadow === sh.id
                                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {sh.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Bright</span>
                          <span className="font-mono">{selectedBlock.brightness}%</span>
                        </div>
                        <input
                          type="range"
                          min={60}
                          max={140}
                          value={selectedBlock.brightness}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, brightness: v }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Contrast</span>
                          <span className="font-mono">{selectedBlock.contrast}%</span>
                        </div>
                        <input
                          type="range"
                          min={60}
                          max={140}
                          value={selectedBlock.contrast}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, contrast: v }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Color</span>
                          <span className="font-mono">{selectedBlock.saturate}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={160}
                          value={selectedBlock.saturate}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, saturate: v }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-slate-200 pt-2 dark:border-slate-800">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={selectedBlock.showCaption}
                          onChange={(e) =>
                            updateSelectedBlock((blk) => ({ ...blk, showCaption: e.target.checked }))
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Add Caption / Price / Button</span>
                      </label>

                      {selectedBlock.showCaption && (
                        <div className="grid grid-cols-3 gap-1.5">
                          <input
                            type="text"
                            value={selectedBlock.captionTitle}
                            onChange={(e) =>
                              updateSelectedBlock((blk) => ({ ...blk, captionTitle: e.target.value }))
                            }
                            placeholder="Title"
                            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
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
                            placeholder="Subtitle"
                            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                          />
                          <input
                            type="text"
                            value={selectedBlock.ctaLabel}
                            onChange={(e) =>
                              updateSelectedBlock((blk) => ({ ...blk, ctaLabel: e.target.value }))
                            }
                            placeholder="Button"
                            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Check Output Size & Export Row */}
                <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCheckOutputSize()}
                        disabled={isCheckingOutput}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        {isCheckingOutput ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <SlidersHorizontal className="h-3 w-3" />
                        )}
                        Check Size
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDownloadEditedImage()}
                        disabled={isCheckingOutput}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-blue-700"
                      >
                        <Download className="h-3 w-3" />
                        Download
                      </button>

                      {isUnlocked && owner && repo && (
                        <button
                          type="button"
                          onClick={() => setShowSaveGitHub((p) => !p)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                        >
                          <Save className="h-3 w-3" />
                          Save GitHub
                        </button>
                      )}
                    </div>

                    {checkedOutput && (
                      <span className="font-mono text-[11px] font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
                        {checkedOutput.width}×{checkedOutput.height} · {formatBytes(checkedOutput.sizeBytes)}
                      </span>
                    )}
                  </div>

                  {showSaveGitHub && isUnlocked && owner && repo && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
                      <input
                        type="text"
                        value={saveFolder}
                        onChange={(e) => setSaveFolder(e.target.value)}
                        placeholder="folder"
                        className="w-24 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
                      />
                      <span className="font-mono text-xs text-slate-400">/</span>
                      <input
                        type="text"
                        value={saveName}
                        onChange={(e) => setSaveName(e.target.value)}
                        placeholder="filename"
                        className="min-w-[110px] flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveEditedToGitHub()}
                        disabled={isSavingToGitHub}
                        className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white dark:bg-blue-600"
                      >
                        {isSavingToGitHub ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Save className="h-3 w-3" />
                        )}
                        Push
                      </button>
                    </div>
                  )}

                  {outputError && (
                    <div className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                      {outputError}
                    </div>
                  )}

                  {savedCdnNotice && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                      <span className="truncate font-mono">{savedCdnNotice}</span>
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

        {/* RIGHT PANE (xl:col-span-7): DUAL MOBILE BOXES SIDE-BY-SIDE */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:col-span-7">
          {/* MOBILE 1: STAGE / CROP WORKBENCH -> SEND UP/DOWN/SLOT TO MAIN */}
          <section className="flex flex-col rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Mobile 1 · Stage
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  ({stageBlocks.length})
                </span>
              </div>
              {stageBlocks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setStageBlocks([]);
                    setSelectedStageId(null);
                  }}
                  className="text-[11px] text-slate-500 hover:text-red-600"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Transfer Bar: Fit Stage Image into Main Mobile (Top / Bottom / After / Replace) */}
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-800 dark:bg-slate-950">
              <button
                type="button"
                disabled={!selectedStageBlock}
                onClick={() =>
                  selectedStageBlock && pushStageBlockToMain(selectedStageBlock, 'top')
                }
                className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap dark:bg-blue-600"
              >
                <ArrowUp className="h-3 w-3" />
                Fit Top
              </button>
              <button
                type="button"
                disabled={!selectedStageBlock}
                onClick={() =>
                  selectedStageBlock && pushStageBlockToMain(selectedStageBlock, 'bottom')
                }
                className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap"
              >
                <ArrowDown className="h-3 w-3" />
                Fit Bottom
              </button>
              <button
                type="button"
                disabled={!selectedStageBlock || !selectedMainBlock}
                onClick={() =>
                  selectedStageBlock &&
                  pushStageBlockToMain(selectedStageBlock, 'replace-selected')
                }
                title="Replace selected image in Main Output"
                className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <Replace className="h-3 w-3" />
                Swap
              </button>
            </div>

            {/* Mobile 1 Phone Frame */}
            <div className="flex flex-1 justify-center overflow-x-auto">
              <div
                style={{
                  width: compactPhones ? '292px' : `${Math.min(pageConfig.deviceWidth, 410)}px`,
                }}
                className="shrink-0 overflow-hidden rounded-[28px] border-[6px] border-slate-800 bg-slate-800 shadow-md dark:border-slate-700"
              >
                <div className="flex items-center justify-between bg-slate-800 px-4 pt-1.5 pb-1.5 text-[10px] font-medium text-slate-300">
                  <span className="font-mono">Stage</span>
                  <div className="h-2.5 w-14 rounded-full bg-slate-950" />
                  <span className="font-mono">Crop</span>
                </div>

                <div
                  style={{
                    backgroundColor: pageConfig.pageBg,
                    padding: `${pageConfig.pagePadding}px`,
                    gap: `${pageConfig.blockGap}px`,
                  }}
                  className="grid min-h-[430px] max-h-[490px] grid-cols-2 content-start overflow-y-auto"
                >
                  {stageBlocks.length === 0 ? (
                    <div className="col-span-2 flex min-h-[380px] flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300/80 p-4 text-center">
                      <Layers className="h-6 w-6 text-slate-400" />
                      <div className="mt-2 text-xs font-semibold text-slate-700">
                        Mobile 1 (Crop &amp; Stage)
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Pick any image from Left. Crop/Rotate here, then press Fit Top or Fit Bottom to place it into Main Mobile 2.
                      </p>
                    </div>
                  ) : (
                    stageBlocks.map((blk) => {
                      const isActive = effectiveZone === 'stage' && selectedStageBlock?.id === blk.id;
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

                      return (
                        <div
                          key={blk.id}
                          style={{ marginTop: `${blk.marginTop}px` }}
                          className={`${blk.colSpan === 'half' ? 'col-span-1' : 'col-span-2'} flex w-full ${justifyClass}`}
                        >
                          <div
                            onClick={() => {
                              setSelectedStageId(blk.id);
                              setActiveZone('stage');
                            }}
                            style={{
                              width: `${blk.widthPercent}%`,
                              padding: `${blk.padding}px`,
                              backgroundColor: blk.frameBg,
                              borderRadius: `${blk.borderRadius}px`,
                            }}
                            className={`group relative cursor-pointer overflow-hidden transition-all ${shadowClass} ${
                              isActive
                                ? 'ring-2 ring-blue-600 ring-offset-1'
                                : 'hover:ring-1 hover:ring-blue-400'
                            }`}
                          >
                            <RenderedBlockImage
                              block={blk}
                              onMeasured={(w, h) => updateBlockMeasuredSize('stage', blk.id, w, h)}
                            />
                            {blk.showCaption &&
                              (blk.captionTitle || blk.captionSubtitle || blk.ctaLabel) && (
                                <div className="px-1 pt-1.5 pb-0.5">
                                  {blk.captionTitle && (
                                    <div className="text-[11px] font-semibold text-slate-900">
                                      {blk.captionTitle}
                                    </div>
                                  )}
                                  {blk.captionSubtitle && (
                                    <div className="text-[10px] text-slate-500">
                                      {blk.captionSubtitle}
                                    </div>
                                  )}
                                  {blk.ctaLabel && (
                                    <span className="mt-1 inline-block rounded bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-white">
                                      {blk.ctaLabel}
                                    </span>
                                  )}
                                </div>
                              )}

                            {/* Quick Send / Delete on Hover */}
                            <div className="absolute top-1 right-1 flex items-center gap-0.5 rounded bg-slate-950/80 p-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                              <button
                                type="button"
                                title="Send to Main Output"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  pushStageBlockToMain(blk, insertPosition);
                                }}
                                className="rounded p-1 text-emerald-300 hover:bg-emerald-600 hover:text-white"
                              >
                                <ArrowRight className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                aria-label="Delete staged image"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeBlockFromList('stage', blk.id);
                                }}
                                className="rounded p-1 text-red-300 hover:bg-red-600 hover:text-white"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center justify-between bg-slate-800 px-3 py-1.5 text-[10px] text-slate-300">
                  <span>Insert:</span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'top', label: 'Top' },
                        { id: 'after-selected', label: 'After Sel' },
                        { id: 'bottom', label: 'Bottom' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setInsertPosition(opt.id)}
                        className={`rounded px-1.5 py-0.5 ${
                          insertPosition === opt.id ? 'bg-blue-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* MOBILE 2: MAIN OUTPUT MOBILE */}
          <section className="flex flex-col rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Mobile 2 · Main Output
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  ({mainBlocks.length})
                </span>
              </div>

              <div className="flex items-center gap-1">
                {([360, 390, 430] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPageConfig((p) => ({ ...p, deviceWidth: w }))}
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                      pageConfig.deviceWidth === w
                        ? 'bg-slate-900 text-white dark:bg-blue-600'
                        : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Main Page Bg + Reorder Selected Bar */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center gap-1">
                {['#ffffff', '#f8fafc', '#fefce8', '#0f172a'].map((bg) => (
                  <button
                    key={bg}
                    type="button"
                    aria-label={`Set Main Mobile background ${bg}`}
                    onClick={() => setPageConfig((p) => ({ ...p, pageBg: bg }))}
                    style={{ backgroundColor: bg }}
                    className={`h-4 w-4 rounded border ${
                      pageConfig.pageBg === bg
                        ? 'border-blue-600 ring-1 ring-blue-600'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  />
                ))}
                <label className="ml-1 inline-flex cursor-pointer items-center gap-1 text-[10px] text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={pageConfig.showHeaderBar}
                    onChange={(e) =>
                      setPageConfig((p) => ({ ...p, showHeaderBar: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Title
                </label>
              </div>

              {selectedMainBlock && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveBlockInList('main', selectedMainBlock.id, -1)}
                    title="Move Up"
                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    ↑ Up
                  </button>
                  <button
                    type="button"
                    onClick={() => moveBlockInList('main', selectedMainBlock.id, 1)}
                    title="Move Down"
                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    ↓ Down
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setMainBlocks((prev) =>
                        prev.map((b) =>
                          b.id === selectedMainBlock.id
                            ? { ...b, colSpan: b.colSpan === 'full' ? 'half' : 'full' }
                            : b
                        )
                      )
                    }
                    title="Toggle Full Row / Half Width"
                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {selectedMainBlock.colSpan === 'full' ? '1-Col' : '2-Col'}
                  </button>
                </div>
              )}

              {mainBlocks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMainBlocks([]);
                    setSelectedMainId(null);
                  }}
                  className="text-[10px] font-medium text-red-600 hover:underline dark:text-red-400"
                >
                  Clear
                </button>
              )}
            </div>

            {pageConfig.showHeaderBar && (
              <input
                type="text"
                value={pageConfig.headerTitle}
                onChange={(e) => setPageConfig((p) => ({ ...p, headerTitle: e.target.value }))}
                placeholder="Mobile page header..."
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            )}

            {/* Mobile 2 Final Output Frame */}
            <div className="flex flex-1 justify-center overflow-x-auto">
              <div
                style={{
                  width: compactPhones ? '292px' : `${Math.min(pageConfig.deviceWidth, 430)}px`,
                }}
                className="shrink-0 overflow-hidden rounded-[28px] border-[6px] border-slate-950 bg-slate-950 shadow-lg dark:border-slate-700"
              >
                <div className="flex items-center justify-between bg-slate-950 px-4 pt-1.5 pb-1.5 text-[10px] font-medium text-slate-200">
                  <span className="font-mono">9:41</span>
                  <div className="h-2.5 w-14 rounded-full bg-slate-900" />
                  <span className="font-mono tabular-nums">{pageConfig.deviceWidth}w</span>
                </div>

                <div
                  style={{
                    backgroundColor: pageConfig.pageBg,
                    padding: `${pageConfig.pagePadding}px`,
                    gap: `${pageConfig.blockGap}px`,
                  }}
                  className="grid min-h-[430px] max-h-[490px] grid-cols-2 content-start overflow-y-auto"
                >
                  {pageConfig.showHeaderBar && (
                    <div
                      className={`col-span-2 border-b pb-1.5 text-xs font-semibold ${
                        pageConfig.pageBg === '#0f172a'
                          ? 'border-slate-800 text-white'
                          : 'border-slate-200 text-slate-900'
                      }`}
                    >
                      {pageConfig.headerTitle || 'Mobile Page Preview'}
                    </div>
                  )}

                  {mainBlocks.length === 0 ? (
                    <div className="col-span-2 flex min-h-[380px] flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300/80 p-4 text-center">
                      <Smartphone className="h-6 w-6 text-slate-400" />
                      <div
                        className={`mt-2 text-xs font-semibold ${
                          pageConfig.pageBg === '#0f172a' ? 'text-slate-200' : 'text-slate-800'
                        }`}
                      >
                        Mobile 2 (Main Output)
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Your final mobile page output renders here. Press Fit Top or Fit Bottom on Mobile 1 to add items.
                      </p>
                    </div>
                  ) : (
                    mainBlocks.map((blk, idx) => {
                      const isActive =
                        !cleanPreviewMode &&
                        effectiveZone === 'main' &&
                        selectedMainBlock?.id === blk.id;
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

                      return (
                        <div
                          key={blk.id}
                          style={{ marginTop: `${blk.marginTop}px` }}
                          className={`${blk.colSpan === 'half' ? 'col-span-1' : 'col-span-2'} flex w-full ${justifyClass}`}
                        >
                          <div
                            onClick={() => {
                              if (!cleanPreviewMode) {
                                setSelectedMainId(blk.id);
                                setActiveZone('main');
                              }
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
                                  ? 'cursor-pointer ring-2 ring-emerald-600 ring-offset-1'
                                  : 'cursor-pointer hover:ring-1 hover:ring-emerald-400'
                            }`}
                          >
                            <RenderedBlockImage
                              block={blk}
                              onMeasured={(w, h) => updateBlockMeasuredSize('main', blk.id, w, h)}
                            />

                            {blk.showCaption &&
                              (blk.captionTitle || blk.captionSubtitle || blk.ctaLabel) && (
                                <div className="px-1 pt-1.5 pb-0.5">
                                  {blk.captionTitle && (
                                    <div
                                      className={`text-[11px] font-semibold ${
                                        blk.frameBg === '#0f172a' || pageConfig.pageBg === '#0f172a'
                                          ? 'text-white'
                                          : 'text-slate-900'
                                      }`}
                                    >
                                      {blk.captionTitle}
                                    </div>
                                  )}
                                  {blk.captionSubtitle && (
                                    <div className="text-[10px] text-slate-500">
                                      {blk.captionSubtitle}
                                    </div>
                                  )}
                                  {blk.ctaLabel && (
                                    <span className="mt-1 inline-block rounded bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-white">
                                      {blk.ctaLabel}
                                    </span>
                                  )}
                                </div>
                              )}

                            {!cleanPreviewMode && (
                              <div className="absolute top-1 right-1 flex items-center gap-0.5 rounded bg-slate-950/80 p-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  aria-label="Move up"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    moveBlockInList('main', blk.id, -1);
                                  }}
                                  className="rounded p-1 text-white hover:bg-white/20 disabled:opacity-35"
                                >
                                  <ArrowUp className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === mainBlocks.length - 1}
                                  aria-label="Move down"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    moveBlockInList('main', blk.id, 1);
                                  }}
                                  className="rounded p-1 text-white hover:bg-white/20 disabled:opacity-35"
                                >
                                  <ArrowDown className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Remove from Main Output"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeBlockFromList('main', blk.id);
                                  }}
                                  className="rounded p-1 text-red-300 hover:bg-red-600 hover:text-white"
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

                <div className="flex justify-center bg-slate-950 py-1.5">
                  <div className="h-1 w-20 rounded-full bg-slate-700" />
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
