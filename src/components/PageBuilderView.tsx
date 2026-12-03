import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Code2,
  Copy,
  Crop,
  Download,
  ExternalLink,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  ImagePlus,
  Layers,
  LayoutGrid,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Rows3,
  Save,
  Scissors,
  Search,
  Send,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  uploadImageToGitHub,
  uploadTextFileToGitHub,
  type RepoImageItem,
} from '../lib/githubApi';
import type { ExternalUploadRecord } from '../lib/externalHostsApi';
import { formatBytes, sanitizeFileStem, sanitizeFolderPath } from '../lib/imageUtils';
import {
  computeCenteredCropForPreset,
  computeFreeCanvasHeightPx,
  createDefaultBlock,
  DEFAULT_CROP,
  estimateBlockHeightPx,
  generateMobilePageHtml,
  generateStandaloneMobileHtml,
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
  sidebarHidden?: boolean;
  onToggleSidebar?: () => void;
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
  onSavedToGitHub: (folder: string) => void;
  onNavigateVault: () => void;
}

type StudioTab = 'crop' | 'size' | 'design';
type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;
type StageTransformMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'rotate';
type EditingSource = 'draft' | 'stage';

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
  { label: '92%', value: 92 },
  { label: '60%', value: 60 },
  { label: '46%', value: 46 },
  { label: '30%', value: 30 },
  { label: '22%', value: 22 },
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
  sidebarHidden = false,
  onToggleSidebar,
  darkMode = false,
  onToggleDarkMode,
  onSavedToGitHub,
  onNavigateVault,
}) => {
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const mobile1CanvasRef = useRef<HTMLDivElement | null>(null);
  const localObjectUrlsRef = useRef<string[]>([]);

  const [localImages, setLocalImages] = useState<CatalogImageItem[]>([]);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [folderFilter, setFolderFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [insertMode, setInsertMode] = useState<'crop' | 'replace'>('crop');
  const [showUrlInput, setShowUrlInput] = useState<boolean>(false);
  const [customUrlInput, setCustomUrlInput] = useState<string>('');

  // Left workbench draft + Mobile 1 free-form canvas (automatically mirrored to Mobile 2!)
  const [draftBlock, setDraftBlock] = useState<MobileImageBlock | null>(null);
  const [stageBlocks, setStageBlocks] = useState<MobileImageBlock[]>([]);
  const [editingSource, setEditingSource] = useState<EditingSource>('draft');
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);

  const [studioTab, setStudioTab] = useState<StudioTab>('crop');

  const [pageConfig, setPageConfig] = useState<MobilePageConfig>({
    deviceWidth: 390,
    pageBg: '#ffffff',
    pagePadding: 14,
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

  // Live Real-Mobile QR Preview + Auto GitHub HTML Sync
  const [liveRoomId, setLiveRoomId] = useState<string>(
    () => `pg-${Math.random().toString(36).slice(2, 8)}`
  );
  const [serverLiveReady, setServerLiveReady] = useState<boolean>(true);
  const [showQrModal, setShowQrModal] = useState<boolean>(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedLiveUrl, setCopiedLiveUrl] = useState<boolean>(false);
  const [autoSyncGitHub, setAutoSyncGitHub] = useState<boolean>(true);
  const [ghSyncStatus, setGhSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [ghSyncUrl, setGhSyncUrl] = useState<string>('');
  const [ghSyncError, setGhSyncError] = useState<string | null>(null);
  const ghHtmlShaRef = useRef<string | null>(null);
  const ghSyncInFlightRef = useRef<boolean>(false);
  const ghPendingResyncRef = useRef<boolean>(false);
  const lastPushedHtmlRef = useRef<string>('');

  // Interactive crop drag state (Left Workbench)
  const [dragState, setDragState] = useState<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startCrop: CropRect;
  } | null>(null);

  // Interactive Mobile 1 free-form transform state (move anywhere / resize 4 corners / rotate card)
  const [stageTransform, setStageTransform] = useState<{
    mode: StageTransformMode;
    blockId: string;
    startX: number;
    startY: number;
    startWidthPct: number;
    startXPercent: number;
    startYPx: number;
    canvasWidthPx: number;
    centerX: number;
    centerY: number;
  } | null>(null);

  // Magnetic alignment guide lines shown ONLY during active drag
  const [snapGuides, setSnapGuides] = useState<{
    verticalPct: number | null;
    horizontalPx: number | null;
  }>({ verticalPct: null, horizontalPx: null });

  // Single live source of truth: Mobile 2 automatically mirrors Mobile 1 in real time
  const mainBlocks = stageBlocks;

  const canvasHeightPx = useMemo(
    () => computeFreeCanvasHeightPx(stageBlocks, pageConfig),
    [stageBlocks, pageConfig]
  );

  const sortedStageBlocks = useMemo(
    () => [...stageBlocks].sort((a, b) => a.zIndex - b.zIndex),
    [stageBlocks]
  );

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
    () => stageBlocks.find((b) => b.id === selectedStageId) ?? stageBlocks[stageBlocks.length - 1] ?? null,
    [stageBlocks, selectedStageId]
  );

  const activeSource: EditingSource = useMemo(() => {
    if (editingSource === 'stage' && selectedStageBlock) return 'stage';
    if (draftBlock) return 'draft';
    return 'stage';
  }, [editingSource, draftBlock, selectedStageBlock]);

  const selectedBlock = useMemo(() => {
    if (activeSource === 'draft') return draftBlock;
    return selectedStageBlock;
  }, [activeSource, draftBlock, selectedStageBlock]);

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
    if (activeSource === 'draft') {
      setDraftBlock((prev) => (prev ? updater(prev) : prev));
    } else {
      setStageBlocks((prev) => prev.map((b) => (b.id === selectedBlock.id ? updater(b) : b)));
    }
  };

  const updateBlockMeasuredSize = (
    target: 'draft' | 'stage',
    id: string,
    w: number,
    h: number
  ) => {
    if (target === 'draft') {
      setDraftBlock((prev) =>
        prev && prev.id === id ? { ...prev, naturalWidth: w, naturalHeight: h } : prev
      );
      return;
    }
    setStageBlocks((prev) =>
      prev.map((item) => (item.id === id ? { ...item, naturalWidth: w, naturalHeight: h } : item))
    );
  };

  const handleSelectCatalogImage = (item: CatalogImageItem) => {
    const fresh = createDefaultBlock({
      sourceName: item.name,
      sourceFolder: item.folder,
      sourceProvider: item.provider,
      srcUrl: item.srcUrl,
      fallbackUrl: item.fallbackUrl,
      naturalWidth: item.width,
      naturalHeight: item.height,
    });

    if (insertMode === 'replace' && selectedBlock && activeSource === 'stage') {
      const merged: MobileImageBlock = {
        ...fresh,
        id: selectedBlock.id,
        widthPercent: selectedBlock.widthPercent,
        xPercent: selectedBlock.xPercent,
        yPx: selectedBlock.yPx,
        zIndex: selectedBlock.zIndex,
        canvasRotation: selectedBlock.canvasRotation,
        borderRadius: selectedBlock.borderRadius,
        padding: selectedBlock.padding,
        frameBg: selectedBlock.frameBg,
        shadow: selectedBlock.shadow,
      };
      setStageBlocks((prev) => prev.map((b) => (b.id === selectedBlock.id ? merged : b)));
      return;
    }

    setDraftBlock(fresh);
    setEditingSource('draft');
  };

  const getPadPercent = useCallback(
    () => Number(((pageConfig.pagePadding / pageConfig.deviceWidth) * 100).toFixed(2)),
    [pageConfig.pagePadding, pageConfig.deviceWidth]
  );

  const getGapPercent = useCallback(
    () => Number(((pageConfig.blockGap / pageConfig.deviceWidth) * 100).toFixed(2)),
    [pageConfig.blockGap, pageConfig.deviceWidth]
  );

  const handleSendCurrentPartToMobile1 = (placement: 'below' | 'beside' = 'below') => {
    if (!selectedBlock) return;
    const padPct = getPadPercent();
    const gapPct = getGapPercent();
    const headerBottom = pageConfig.showHeaderBar ? 42 : pageConfig.pagePadding;

    setStageBlocks((prev) => {
      const maxZ = prev.reduce((m, b) => Math.max(m, b.zIndex), 0);
      const maxWidthAvail = Math.max(20, 100 - padPct * 2);

      if (placement === 'beside' && prev.length > 0) {
        const anchor =
          prev.find((b) => b.id === selectedStageId) ?? prev[prev.length - 1];
        const anchorRight = anchor.xPercent + anchor.widthPercent;
        const nextX = Number((anchorRight + gapPct).toFixed(2));
        const spaceRemaining = 100 - padPct - nextX;

        if (spaceRemaining >= 18) {
          const fitWidth = Number(
            Math.min(selectedBlock.widthPercent, spaceRemaining).toFixed(2)
          );
          const partCopy: MobileImageBlock = {
            ...selectedBlock,
            crop: { ...selectedBlock.crop },
            id: `stg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            xPercent: nextX,
            yPx: anchor.yPx,
            widthPercent: fitWidth,
            zIndex: maxZ + 1,
          };
          setSelectedStageId(partCopy.id);
          setEditingSource('stage');
          return [...prev, partCopy];
        }
      }

      // Default 'below': place neatly below lowest existing card with pageConfig.blockGap
      const lowestBottom = prev.reduce((max, b) => {
        const h = estimateBlockHeightPx(b, pageConfig.deviceWidth);
        return Math.max(max, b.yPx + h);
      }, 0);

      const widthPct = Math.min(selectedBlock.widthPercent, maxWidthAvail);
      const nextX = Number(
        Math.max(padPct, Math.min(100 - widthPct - padPct, (100 - widthPct) / 2)).toFixed(2)
      );
      const nextY =
        prev.length === 0 ? headerBottom : Math.round(lowestBottom + pageConfig.blockGap);

      const partCopy: MobileImageBlock = {
        ...selectedBlock,
        crop: { ...selectedBlock.crop },
        id: `stg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        xPercent: nextX,
        yPx: nextY,
        widthPercent: widthPct,
        zIndex: maxZ + 1,
      };
      setSelectedStageId(partCopy.id);
      setEditingSource('stage');
      return [...prev, partCopy];
    });
  };

  const handleStartAnotherPartFromCurrent = () => {
    if (!selectedBlock) return;
    const freshDraft = createDefaultBlock({
      sourceName: selectedBlock.sourceName,
      sourceFolder: selectedBlock.sourceFolder,
      sourceProvider: selectedBlock.sourceProvider,
      srcUrl: selectedBlock.srcUrl,
      fallbackUrl: selectedBlock.fallbackUrl,
      naturalWidth: selectedBlock.naturalWidth,
      naturalHeight: selectedBlock.naturalHeight,
    });
    setDraftBlock(freshDraft);
    setEditingSource('draft');
    setStudioTab('crop');
  };

  // Arrange all placed blocks left-to-right into clean rows using each block's width & custom gap
  const handleAutoArrangeRows = () => {
    if (stageBlocks.length === 0) return;
    const padPct = getPadPercent();
    const gapPct = getGapPercent();
    const startY = pageConfig.showHeaderBar ? 42 : pageConfig.pagePadding;

    // Preserve visual reading order (top-to-bottom, left-to-right)
    const ordered = [...stageBlocks].sort((a, b) =>
      Math.abs(a.yPx - b.yPx) <= 18 ? a.xPercent - b.xPercent : a.yPx - b.yPx
    );

    let cursorX = padPct;
    let cursorY = startY;
    let rowMaxH = 0;

    const updatedMap = new Map<string, MobileImageBlock>();
    for (const blk of ordered) {
      const wPct = Math.min(blk.widthPercent, 100 - padPct * 2);
      if (cursorX > padPct && cursorX + wPct > 100 - padPct + 0.5) {
        cursorX = padPct;
        cursorY = Math.round(cursorY + rowMaxH + pageConfig.blockGap);
        rowMaxH = 0;
      }
      const nextBlk: MobileImageBlock = {
        ...blk,
        xPercent: Number(cursorX.toFixed(2)),
        yPx: cursorY,
        widthPercent: Number(wPct.toFixed(2)),
      };
      updatedMap.set(blk.id, nextBlk);
      const h = estimateBlockHeightPx(nextBlk, pageConfig.deviceWidth);
      if (h > rowMaxH) rowMaxH = h;
      cursorX += wPct + gapPct;
    }

    setStageBlocks((prev) => prev.map((b) => updatedMap.get(b.id) ?? b));
  };

  // Stack all blocks vertically centered using exact custom gap
  const handleStackBlocksWithGap = () => {
    if (stageBlocks.length === 0) return;
    const startY = pageConfig.showHeaderBar ? 42 : pageConfig.pagePadding;
    const ordered = [...stageBlocks].sort((a, b) => a.yPx - b.yPx);
    let cursorY = startY;

    const updatedMap = new Map<string, MobileImageBlock>();
    for (const blk of ordered) {
      const nextX = Number(Math.max(0, (100 - blk.widthPercent) / 2).toFixed(2));
      const nextBlk: MobileImageBlock = {
        ...blk,
        xPercent: nextX,
        yPx: Math.round(cursorY),
      };
      updatedMap.set(blk.id, nextBlk);
      cursorY += estimateBlockHeightPx(nextBlk, pageConfig.deviceWidth) + pageConfig.blockGap;
    }
    setStageBlocks((prev) => prev.map((b) => updatedMap.get(b.id) ?? b));
  };

  const bringBlockToFront = (id: string) => {
    setStageBlocks((prev) => {
      const maxZ = prev.reduce((m, b) => Math.max(m, b.zIndex), 1);
      return prev.map((b) => (b.id === id ? { ...b, zIndex: maxZ + 1 } : b));
    });
  };

  const sendBlockToBack = (id: string) => {
    setStageBlocks((prev) => {
      const minZ = prev.reduce((m, b) => Math.min(m, b.zIndex), 1);
      const targetZ = minZ > 1 ? minZ - 1 : 1;
      if (minZ <= 1) {
        return prev.map((b) => (b.id === id ? { ...b, zIndex: 1 } : { ...b, zIndex: b.zIndex + 1 }));
      }
      return prev.map((b) => (b.id === id ? { ...b, zIndex: targetZ } : b));
    });
  };

  const removeStageBlock = useCallback(
    (id: string) => {
      setStageBlocks((prev) => {
        const next = prev.filter((b) => b.id !== id);
        if (selectedStageId === id) {
          setSelectedStageId(next[next.length - 1]?.id ?? null);
        }
        return next;
      });
    },
    [selectedStageId]
  );

  // Keyboard Delete / Backspace to remove selected Mobile 1 card when not typing inside an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeSource !== 'stage' || !selectedStageBlock) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeStageBlock(selectedStageBlock.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSource, selectedStageBlock, removeStageBlock]);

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

  // Interactive crop drag handlers in Left Workbench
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
    activeSource,
    selectedBlock?.cropPreset,
    selectedBlock?.rotation,
    selectedBlock?.naturalWidth,
    selectedBlock?.naturalHeight,
  ]);

  const startStageTransform = (
    e: React.PointerEvent<HTMLElement>,
    mode: StageTransformMode,
    blk: MobileImageBlock
  ) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedStageId(blk.id);
    setEditingSource('stage');

    const canvasRect = mobile1CanvasRef.current?.getBoundingClientRect();
    const canvasWidthPx = canvasRect && canvasRect.width > 0 ? canvasRect.width : pageConfig.deviceWidth;

    const cardEl = e.currentTarget.closest('[data-stage-card]') as HTMLElement | null;
    const cardRect = cardEl?.getBoundingClientRect();
    const centerX = cardRect ? cardRect.left + cardRect.width / 2 : e.clientX;
    const centerY = cardRect ? cardRect.top + cardRect.height / 2 : e.clientY;

    setStageTransform({
      mode,
      blockId: blk.id,
      startX: e.clientX,
      startY: e.clientY,
      startWidthPct: blk.widthPercent,
      startXPercent: blk.xPercent,
      startYPx: blk.yPx,
      canvasWidthPx,
      centerX,
      centerY,
    });
  };

  // Free-form Mobile 1 pointer drag (anywhere + overlap + magnetic snap guides), resize (10..100%), and rotate knob
  useEffect(() => {
    if (!stageTransform) return;

    const scale = stageTransform.canvasWidthPx / pageConfig.deviceWidth;
    const padPct = (pageConfig.pagePadding / pageConfig.deviceWidth) * 100;
    const gapPct = (pageConfig.blockGap / pageConfig.deviceWidth) * 100;
    const headerTop = pageConfig.showHeaderBar ? 42 : pageConfig.pagePadding;

    const handlePointerMove = (e: PointerEvent) => {
      const dxPx = e.clientX - stageTransform.startX;
      const dyPx = e.clientY - stageTransform.startY;
      const dxPct = (dxPx / Math.max(120, stageTransform.canvasWidthPx)) * 100;
      const dyRefPx = dyPx / Math.max(0.25, scale);

      let activeVGuide: number | null = null;
      let activeHGuide: number | null = null;

      setStageBlocks((prev) => {
        const current = prev.find((b) => b.id === stageTransform.blockId);
        if (!current) return prev;
        const others = prev.filter((b) => b.id !== stageTransform.blockId);

        if (stageTransform.mode === 'move') {
          const maxLeft = Math.max(0, 100 - current.widthPercent);
          let nextX = Math.max(0, Math.min(maxLeft, stageTransform.startXPercent + dxPct));
          let nextY = Math.max(0, Math.min(3500, stageTransform.startYPx + dyRefPx));

          if (!e.shiftKey) {
            // Magnetic X snapping (center, canvas padding edges, and other cards + custom gap)
            const snapXPxThreshold = (7 / pageConfig.deviceWidth) * 100;
            const centerTargetX = (100 - current.widthPercent) / 2;
            const rightPadTargetX = Math.max(0, 100 - padPct - current.widthPercent);
            const xCandidates: Array<{ x: number; guidePct: number }> = [
              { x: padPct, guidePct: padPct },
              { x: centerTargetX, guidePct: 50 },
              { x: rightPadTargetX, guidePct: 100 - padPct },
            ];
            for (const o of others) {
              xCandidates.push({ x: o.xPercent, guidePct: o.xPercent });
              xCandidates.push({
                x: o.xPercent + o.widthPercent + gapPct,
                guidePct: o.xPercent + o.widthPercent + gapPct,
              });
              xCandidates.push({
                x: o.xPercent - current.widthPercent - gapPct,
                guidePct: o.xPercent - gapPct,
              });
            }

            let bestXDist = snapXPxThreshold;
            for (const cand of xCandidates) {
              if (cand.x < 0 || cand.x > maxLeft) continue;
              const d = Math.abs(nextX - cand.x);
              if (d < bestXDist) {
                bestXDist = d;
                nextX = cand.x;
                activeVGuide = cand.guidePct;
              }
            }

            // Magnetic Y snapping (top padding, other tops for rows, other bottoms + custom gap)
            const snapYPxThreshold = 7;
            const yCandidates: Array<{ y: number; guidePx: number }> = [
              { y: headerTop, guidePx: headerTop },
            ];
            for (const o of others) {
              const oh = estimateBlockHeightPx(o, pageConfig.deviceWidth);
              yCandidates.push({ y: o.yPx, guidePx: o.yPx });
              yCandidates.push({
                y: o.yPx + oh + pageConfig.blockGap,
                guidePx: o.yPx + oh + pageConfig.blockGap,
              });
            }
            let bestYDist = snapYPxThreshold;
            for (const cand of yCandidates) {
              const d = Math.abs(nextY - cand.y);
              if (d < bestYDist) {
                bestYDist = d;
                nextY = cand.y;
                activeHGuide = cand.guidePx;
              }
            }
          }

          const snappedX = Number(nextX.toFixed(2));
          const snappedY = Math.round(nextY);
          return prev.map((blk) =>
            blk.id === stageTransform.blockId
              ? { ...blk, xPercent: snappedX, yPx: snappedY }
              : blk
          );
        }

        if (stageTransform.mode === 'rotate') {
          const rad = Math.atan2(
            e.clientY - stageTransform.centerY,
            e.clientX - stageTransform.centerX
          );
          let deg = normalizeRotation((rad * 180) / Math.PI + 90);
          if (!e.shiftKey) {
            for (const snap of [0, 90, -90, 180, -180]) {
              if (Math.abs(deg - snap) <= 4) {
                deg = snap === -180 ? 180 : snap;
                break;
              }
            }
          }
          return prev.map((blk) =>
            blk.id === stageTransform.blockId ? { ...blk, canvasRotation: deg } : blk
          );
        }

        if (stageTransform.mode === 'ne' || stageTransform.mode === 'se') {
          const maxW = Math.max(10, 100 - stageTransform.startXPercent);
          const nextW = Number(
            Math.max(10, Math.min(maxW, stageTransform.startWidthPct + dxPct)).toFixed(1)
          );
          return prev.map((blk) =>
            blk.id === stageTransform.blockId ? { ...blk, widthPercent: nextW } : blk
          );
        }

        // 'nw' or 'sw': anchor right edge
        const rightEdge = Math.min(
          100,
          stageTransform.startXPercent + stageTransform.startWidthPct
        );
        const nextX = Math.max(
          0,
          Math.min(rightEdge - 10, stageTransform.startXPercent + dxPct)
        );
        const nextW = Number(Math.max(10, Math.min(100, rightEdge - nextX)).toFixed(1));
        return prev.map((blk) =>
          blk.id === stageTransform.blockId
            ? { ...blk, widthPercent: nextW, xPercent: Number(nextX.toFixed(2)) }
            : blk
        );
      });

      setSnapGuides({ verticalPct: activeVGuide, horizontalPx: activeHGuide });
    };

    const handlePointerUp = () => {
      setStageTransform(null);
      setSnapGuides({ verticalPct: null, horizontalPx: null });
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [
    stageTransform,
    pageConfig.deviceWidth,
    pageConfig.pagePadding,
    pageConfig.blockGap,
    pageConfig.showHeaderBar,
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
    if (mainBlocks.length === 0) return;
    const html = generateStandaloneMobileHtml(mainBlocks, pageConfig);
    await navigator.clipboard.writeText(html);
    setCopiedHtml(true);
    setTimeout(() => setCopiedHtml(false), 1800);
  };

  const liveMobileUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const ghVal =
      isUnlocked && owner && repo ? `${owner}/${repo}/${branch || 'main'}` : '';
    if (serverLiveReady) {
      return ghVal
        ? `${origin}/live/${liveRoomId}?gh=${encodeURIComponent(ghVal)}`
        : `${origin}/live/${liveRoomId}`;
    }
    return ghVal
      ? `${origin}/?live=${encodeURIComponent(liveRoomId)}&gh=${encodeURIComponent(ghVal)}`
      : `${origin}/?live=${encodeURIComponent(liveRoomId)}`;
  }, [liveRoomId, serverLiveReady, isUnlocked, owner, repo, branch]);

  const hasLocalOnlyMainImages = useMemo(
    () => mainBlocks.some((b) => b.srcUrl.startsWith('blob:') || b.srcUrl.startsWith('data:')),
    [mainBlocks]
  );

  // Auto-sync live Mobile 2 state to server room immediately
  useEffect(() => {
    let cancelled = false;
    const innerHtml = generateMobilePageHtml(mainBlocks, pageConfig);
    const pushRoom = async () => {
      try {
        const res = await fetch(`/api/live-page/${encodeURIComponent(liveRoomId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            innerHtml,
            pageBg: pageConfig.pageBg,
            deviceWidth: pageConfig.deviceWidth,
            count: mainBlocks.length,
            title: pageConfig.headerTitle || 'Live Mobile View',
          }),
        });
        const contentType = res.headers.get('content-type') || '';
        if (!cancelled) {
          setServerLiveReady(res.ok && contentType.includes('application/json'));
        }
      } catch {
        if (!cancelled) {
          setServerLiveReady(false);
        }
      }
    };
    void pushRoom();
    return () => {
      cancelled = true;
    };
  }, [liveRoomId, mainBlocks, pageConfig]);

  const syncGitHubHtmlNow = useCallback(
    async (force = false) => {
      if (!isUnlocked || !token || !owner || !repo) return;
      const html = generateStandaloneMobileHtml(mainBlocks, pageConfig);
      if (!force && html === lastPushedHtmlRef.current) return;

      if (ghSyncInFlightRef.current) {
        ghPendingResyncRef.current = true;
        return;
      }

      ghSyncInFlightRef.current = true;
      setGhSyncStatus('syncing');
      setGhSyncError(null);

      try {
        const res = await uploadTextFileToGitHub({
          token,
          owner,
          repo,
          branch: branch || 'main',
          fullPath: 'live-page/index.html',
          contentText: html,
          knownSha: ghHtmlShaRef.current,
          commitMessage:
            mainBlocks.length === 0
              ? 'Init blank live-page/index.html via GitCDN Studio'
              : `Auto-sync ${mainBlocks.length} mobile block(s) to live-page/index.html`,
        });
        ghHtmlShaRef.current = res.sha;
        lastPushedHtmlRef.current = html;
        setGhSyncUrl(res.htmlUrl);
        setGhSyncStatus('synced');
      } catch (err) {
        setGhSyncStatus('error');
        setGhSyncError(err instanceof Error ? err.message : 'GitHub live HTML sync failed.');
      } finally {
        ghSyncInFlightRef.current = false;
        if (ghPendingResyncRef.current) {
          ghPendingResyncRef.current = false;
          void syncGitHubHtmlNow(true);
        }
      }
    },
    [isUnlocked, token, owner, repo, branch, mainBlocks, pageConfig]
  );

  // Auto-commit live HTML to GitHub whenever Mobile 1 -> Mobile 2 changes or QR modal opens
  useEffect(() => {
    if (!autoSyncGitHub || !isUnlocked || !token || !owner || !repo) return;
    if (mainBlocks.length === 0 && !showQrModal) return;

    const timer = window.setTimeout(() => {
      void syncGitHubHtmlNow(false);
    }, 850);
    return () => window.clearTimeout(timer);
  }, [autoSyncGitHub, isUnlocked, token, owner, repo, mainBlocks, pageConfig, showQrModal, syncGitHubHtmlNow]);

  // Generate QR code image whenever QR modal opens or live URL updates
  useEffect(() => {
    if (!showQrModal || !liveMobileUrl) return;
    let active = true;
    QRCode.toDataURL(liveMobileUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [showQrModal, liveMobileUrl]);

  const selectedDims = selectedBlock ? getCroppedPixelDimensions(selectedBlock) : null;
  const stageSelectedRot = selectedBlock
    ? getRotatedDimensions(
        selectedBlock.naturalWidth || 1000,
        selectedBlock.naturalHeight || 1000,
        selectedBlock.rotation
      )
    : null;

  return (
    <div className="grid h-full grid-cols-1 gap-2.5 xl:grid-cols-12">
      {/* LEFT PANE (5/12): IMAGE PICKER + PART CROP & DESIGN WORKBENCH */}
      <div className="flex min-h-0 flex-col gap-2.5 xl:col-span-5">
        {/* 1. Compact Image Selector */}
        <section className="shrink-0 rounded-xl border border-slate-200 bg-white p-2.5 space-y-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              {onToggleSidebar && (
                <button
                  type="button"
                  onClick={onToggleSidebar}
                  title={sidebarHidden ? 'Show sidebar' : 'Expand full workspace'}
                  className="hidden rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 lg:inline-flex dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {sidebarHidden ? (
                    <PanelLeftOpen className="h-3.5 w-3.5" />
                  ) : (
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              {onToggleDarkMode && (
                <button
                  type="button"
                  onClick={onToggleDarkMode}
                  title={darkMode ? 'Light theme' : 'Dark theme'}
                  className="hidden rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 lg:inline-flex dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                </button>
              )}
              <FolderOpen className="h-3.5 w-3.5 text-slate-500" />
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Images
              </span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                ({filteredCatalog.length})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <div className="inline-flex rounded-md bg-slate-100 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setInsertMode('crop')}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                    insertMode === 'crop'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  + New Part
                </button>
                <button
                  type="button"
                  onClick={() => setInsertMode('replace')}
                  disabled={!selectedBlock || activeSource === 'draft'}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium whitespace-nowrap disabled:opacity-45 ${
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
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <ImagePlus className="h-3 w-3" />
                File
              </button>
              <button
                type="button"
                onClick={() => setShowUrlInput((p) => !p)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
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
              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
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
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-1 pr-2 pl-6 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {filteredCatalog.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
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
            <div className="grid max-h-28 grid-cols-5 gap-1.5 overflow-y-auto pr-0.5">
              {filteredCatalog.map((item) => {
                const isDrafting =
                  activeSource === 'draft' && draftBlock?.srcUrl === item.srcUrl;
                const inCanvas = stageBlocks.some((b) => b.srcUrl === item.srcUrl);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectCatalogImage(item)}
                    title={`${item.folder}/${item.name}`}
                    className={`group relative flex flex-col overflow-hidden rounded-md border text-left transition-colors ${
                      isDrafting
                        ? 'border-blue-600 ring-1 ring-blue-600'
                        : inCanvas
                          ? 'border-emerald-500 bg-emerald-50/30 dark:border-emerald-500'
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
                    <div className="truncate px-1 py-0.5 font-mono text-[9px] text-slate-700 dark:text-slate-300">
                      {item.name}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Crop, Rotate, Free Canvas Size & Design Workbench */}
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          {!selectedBlock ? (
            <div className="flex flex-1 flex-col items-center justify-center py-8 text-center space-y-2">
              <Scissors className="h-6 w-6 text-slate-400" />
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Upar kisi image par click karein
              </div>
              <p className="max-w-xs text-[11px] text-slate-500 dark:text-slate-400">
                Image ko crop/design karke{' '}
                <strong className="text-slate-700 dark:text-slate-200">Mobile 1</strong> me bhejein.
                Mobile 1 me kisi bhi image ko drag karke kahin bhi rakhein, chhota-bada karein ya overlap karein —{' '}
                <strong className="text-slate-700 dark:text-slate-200">Mobile 2</strong> automatic live dikhayega.
              </p>
            </div>
          ) : (
            <>
              {/* Active Block Header + Workbench Tabs */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        activeSource === 'draft'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          : 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                      }`}
                    >
                      {activeSource === 'draft' ? 'Draft Part' : 'Canvas Layer'}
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
                    <span>W: {Math.round(selectedBlock.widthPercent)}%</span>
                    {activeSource === 'stage' && (
                      <>
                        <span>·</span>
                        <span>
                          X:{Math.round(selectedBlock.xPercent)}% Y:{Math.round(selectedBlock.yPx)}px
                        </span>
                        {selectedBlock.canvasRotation !== 0 && (
                          <>
                            <span>·</span>
                            <span>Tilt:{selectedBlock.canvasRotation}°</span>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                  {(
                    [
                      { id: 'crop', label: 'Crop', icon: Crop },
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

              {/* Scrollable Workbench Body */}
              <div className="flex-1 overflow-y-auto py-2.5 space-y-2.5 pr-0.5">
                {/* TAB 1: CROP & ROTATE */}
                {studioTab === 'crop' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1">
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
                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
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
                            canvasRotation: 0,
                            flipH: false,
                            flipV: false,
                            cropPreset: 'original',
                            crop: { ...DEFAULT_CROP },
                          }))
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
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
                          title="Rotate Source 90° Left"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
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
                          title="Rotate Source 90° Right"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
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
                          className={`rounded border px-1.5 py-0.5 text-[11px] ${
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
                          className={`rounded border px-1.5 py-0.5 text-[11px] ${
                            selectedBlock.flipV
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          }`}
                        >
                          <FlipVertical2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-1 items-center gap-2 min-w-[130px]">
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
                        <span className="w-8 text-right font-mono text-[11px] tabular-nums text-slate-800 dark:text-slate-200">
                          {selectedBlock.rotation}°
                        </span>
                      </div>
                    </div>

                    {/* Visual Drag Crop Stage */}
                    <div className="flex justify-center rounded-lg border border-slate-200 bg-slate-950 p-2 dark:border-slate-800">
                      <div
                        ref={cropStageRef}
                        style={{
                          aspectRatio: stageSelectedRot
                            ? `${stageSelectedRot.rotW} / ${stageSelectedRot.rotH}`
                            : '4 / 3',
                        }}
                        className="relative h-48 max-w-full select-none overflow-hidden"
                      >
                        <img
                          src={selectedBlock.srcUrl}
                          alt={selectedBlock.sourceName}
                          referrerPolicy="no-referrer"
                          draggable={false}
                          onLoad={(e) => {
                            const w = e.currentTarget.naturalWidth;
                            const h = e.currentTarget.naturalHeight;
                            if (
                              w > 0 &&
                              h > 0 &&
                              (selectedBlock.naturalWidth !== w ||
                                selectedBlock.naturalHeight !== h)
                            ) {
                              updateBlockMeasuredSize(activeSource, selectedBlock.id, w, h);
                            }
                          }}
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

                        {/* Active Crop Region */}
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
                          className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(2,6,23,0.58)]"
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
                    <div className="grid grid-cols-4 gap-2 text-[10px]">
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

                {/* TAB 2: SIZE, FREE POSITION, OVERLAP & FIT */}
                {studioTab === 'size' && (
                  <div className="space-y-3">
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
                          Full Image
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

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px]">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Card Width
                          </span>
                          <span className="font-mono font-semibold text-blue-600 tabular-nums">
                            {Math.round(selectedBlock.widthPercent)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          value={Math.round(selectedBlock.widthPercent)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({
                              ...blk,
                              widthPercent: val,
                              xPercent: Math.min(blk.xPercent, Math.max(0, 100 - val)),
                            }));
                          }}
                          className="h-1.5 w-full accent-blue-600"
                        />
                        <div className="flex flex-wrap gap-1">
                          {SCALE_WIDTH_PRESETS.map((p) => (
                            <button
                              key={p.value}
                              type="button"
                              onClick={() =>
                                updateSelectedBlock((blk) => ({
                                  ...blk,
                                  widthPercent: p.value,
                                  xPercent: Math.min(blk.xPercent, Math.max(0, 100 - p.value)),
                                }))
                              }
                              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                Math.round(selectedBlock.widthPercent) === p.value
                                  ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-600 dark:bg-blue-600'
                                  : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Overlap Layer &amp; Tilt
                          </span>
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                            Z:{selectedBlock.zIndex} · {selectedBlock.canvasRotation}°
                          </span>
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={activeSource !== 'stage'}
                            onClick={() => bringBlockToFront(selectedBlock.id)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <ArrowUp className="h-3 w-3" />
                            Bring Front
                          </button>
                          <button
                            type="button"
                            disabled={activeSource !== 'stage'}
                            onClick={() => sendBlockToBack(selectedBlock.id)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <ArrowDown className="h-3 w-3" />
                            Send Back
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-slate-500">Tilt</span>
                          <input
                            type="range"
                            min={-180}
                            max={180}
                            value={selectedBlock.canvasRotation}
                            onChange={(e) => {
                              const deg = Number(e.target.value);
                              updateSelectedBlock((blk) => ({ ...blk, canvasRotation: deg }));
                            }}
                            className="h-1.5 flex-1 accent-blue-600"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedBlock((blk) => ({ ...blk, canvasRotation: 0 }))
                            }
                            className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 dark:border-slate-700 dark:text-slate-300"
                          >
                            0°
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Free Coordinates + Image Gap */}
                    <div className="grid grid-cols-3 gap-2 border-t border-slate-200 pt-2.5 text-[11px] dark:border-slate-800">
                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Left X</span>
                          <span className="font-mono tabular-nums">{Math.round(selectedBlock.xPercent)}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Math.round(100 - selectedBlock.widthPercent))}
                          value={Math.round(selectedBlock.xPercent)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, xPercent: val }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Top Y</span>
                          <span className="font-mono tabular-nums">{Math.round(selectedBlock.yPx)}px</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(600, canvasHeightPx)}
                          value={Math.round(selectedBlock.yPx)}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateSelectedBlock((blk) => ({ ...blk, yPx: val }));
                          }}
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between">
                          <span className="text-slate-600 dark:text-slate-400">Image Gap</span>
                          <span className="font-mono tabular-nums">{pageConfig.blockGap}px</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={48}
                          value={pageConfig.blockGap}
                          onChange={(e) =>
                            setPageConfig((p) => ({ ...p, blockGap: Number(e.target.value) }))
                          }
                          className="mt-1 h-1.5 w-full accent-blue-600"
                        />
                      </div>
                    </div>

                    <div className="border-t border-slate-200 pt-2 dark:border-slate-800">
                      <div className="mb-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Export Resolution &amp; Format
                      </div>
                      <div className="flex flex-wrap gap-1 mb-2">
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

                {/* Check Size / Download / GitHub Save */}
                <div className="space-y-2 border-t border-slate-200 pt-2 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCheckOutputSize()}
                        disabled={isCheckingOutput}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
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
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Download className="h-3 w-3" />
                        Download
                      </button>
                      {isUnlocked && owner && repo && (
                        <button
                          type="button"
                          onClick={() => setShowSaveGitHub((p) => !p)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                        >
                          <Save className="h-3 w-3" />
                          GitHub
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

              {/* Sticky Primary Send-Part Footer */}
              <div className="flex shrink-0 items-center justify-between gap-1.5 border-t border-slate-200 pt-2 dark:border-slate-800">
                {activeSource === 'draft' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSendCurrentPartToMobile1('below')}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send to Mobile 1
                    </button>
                    {stageBlocks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSendCurrentPartToMobile1('beside')}
                        title="Place beside selected image in the same row"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                        Same Row
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleStartAnotherPartFromCurrent}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-blue-600 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300"
                    >
                      <Scissors className="h-3.5 w-3.5" />
                      Crop Another Part From Image
                    </button>
                    <button
                      type="button"
                      onClick={() => removeStageBlock(selectedBlock.id)}
                      title="Delete selected layer"
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* RIGHT PANE (7/12): FREE-FORM MOBILE 1 (EDIT) -> AUTO-SYNCED MOBILE 2 (READ-ONLY OUTPUT) */}
      <div className="grid min-h-0 grid-cols-1 gap-2.5 md:grid-cols-2 xl:col-span-7">
        {/* MOBILE 1: TRUE FREE-FORM DRAG, RESIZE, OVERLAP & ROTATE CANVAS */}
        <section className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
          {/* Compact Top Toolbar (Clean Header, Zero Floating Card Icons) */}
          <div className="mb-2 flex min-h-[38px] shrink-0 flex-wrap items-center justify-between gap-1 border-b border-slate-100 pb-2 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              <Smartphone className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Mobile 1
              </span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                ({stageBlocks.length})
              </span>

              {/* Custom Gap Input */}
              <label
                title="Gap between images (px)"
                className="ml-1 inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <span>Gap</span>
                <input
                  type="number"
                  min={0}
                  max={48}
                  value={pageConfig.blockGap}
                  onChange={(e) =>
                    setPageConfig((p) => ({
                      ...p,
                      blockGap: Math.max(0, Math.min(48, Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-8 bg-transparent text-center font-mono text-[10px] font-semibold text-slate-900 focus:outline-none dark:text-slate-100"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {selectedStageBlock && (
                <>
                  <button
                    type="button"
                    title="Bring Forward (Overlay Top)"
                    onClick={() => bringBlockToFront(selectedStageBlock.id)}
                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Front
                  </button>
                  <button
                    type="button"
                    title="Send Backward"
                    onClick={() => sendBlockToBack(selectedStageBlock.id)}
                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    title="Remove selected image"
                    onClick={() => removeStageBlock(selectedStageBlock.id)}
                    className="rounded border border-red-200 bg-red-50 p-1 text-red-600 hover:bg-red-100 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </>
              )}

              {stageBlocks.length > 1 && (
                <>
                  <button
                    type="button"
                    title="Auto-pack small images side by side into multi-image rows with exact Gap"
                    onClick={handleAutoArrangeRows}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <LayoutGrid className="h-3 w-3" />
                    Rows
                  </button>
                  <button
                    type="button"
                    title="Stack all images vertically with exact Gap"
                    onClick={handleStackBlocksWithGap}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Rows3 className="h-3 w-3" />
                    Stack
                  </button>
                </>
              )}

              {stageBlocks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setStageBlocks([]);
                    setSelectedStageId(null);
                  }}
                  title="Clear Mobile 1 & Mobile 2"
                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Identical Full-Height Mobile 1 Shell */}
          <div className="flex min-h-0 flex-1 items-stretch justify-center overflow-hidden">
            <div
              style={{ maxWidth: `${pageConfig.deviceWidth}px` }}
              className="flex h-full min-h-[520px] w-full flex-col overflow-hidden rounded-[30px] border-[6px] border-slate-900 bg-slate-900 shadow-lg dark:border-slate-700"
            >
              {/* Identical Status Bar */}
              <div className="flex h-7 shrink-0 items-center justify-between bg-slate-900 px-5 text-[10px] font-medium text-slate-200">
                <span className="font-mono">Mobile 1 · Edit</span>
                <div className="h-2.5 w-16 rounded-full bg-slate-950" />
                <span className="font-mono tabular-nums">{pageConfig.deviceWidth}w</span>
              </div>

              {/* Scrollable Free-Form Mobile Canvas Viewport */}
              <div
                style={{ backgroundColor: pageConfig.pageBg }}
                className="flex-1 overflow-x-hidden overflow-y-auto"
              >
                <div
                  ref={mobile1CanvasRef}
                  onClick={() => setSelectedStageId(null)}
                  style={{
                    backgroundColor: pageConfig.pageBg,
                    aspectRatio: `${pageConfig.deviceWidth} / ${canvasHeightPx}`,
                  }}
                  className="relative w-full select-none overflow-hidden"
                >
                  {pageConfig.showHeaderBar && (
                    <div
                      style={{
                        paddingLeft: `${pageConfig.pagePadding}px`,
                        paddingRight: `${pageConfig.pagePadding}px`,
                      }}
                      className={`relative z-[999] flex h-[40px] items-center border-b text-xs font-semibold ${
                        pageConfig.pageBg === '#0f172a'
                          ? 'border-slate-800 text-white'
                          : 'border-slate-200 text-slate-900'
                      }`}
                    >
                      {pageConfig.headerTitle || 'Mobile Page Preview'}
                    </div>
                  )}

                  {stageBlocks.length === 0 ? (
                    <div className="absolute inset-4 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300/80 p-5 text-center">
                      <Layers className="h-7 w-7 text-slate-400" />
                      <div className="mt-2 text-xs font-semibold text-slate-700">
                        Free Mobile Canvas
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Left se images bhejein. Har image ko freely kahin bhi drag, overlap, resize ya rotate karein — Mobile 2 me automatic live dikhega.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Magnetic Alignment Guides (only during active drag) */}
                      {snapGuides.verticalPct !== null && (
                        <div
                          style={{ left: `${snapGuides.verticalPct}%` }}
                          className="pointer-events-none absolute top-0 bottom-0 z-[950] w-px bg-blue-500/80"
                        />
                      )}
                      {snapGuides.horizontalPx !== null && (
                        <div
                          style={{ top: `${(snapGuides.horizontalPx / canvasHeightPx) * 100}%` }}
                          className="pointer-events-none absolute right-0 left-0 z-[950] h-px bg-blue-500/80"
                        />
                      )}

                      {sortedStageBlocks.map((blk) => {
                        const isActive =
                          activeSource === 'stage' && selectedStageBlock?.id === blk.id;
                        const isDraggingThis = stageTransform?.blockId === blk.id;
                        const topPct = (blk.yPx / canvasHeightPx) * 100;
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
                            data-stage-card={blk.id}
                            onPointerDown={(e) => startStageTransform(e, 'move', blk)}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedStageId(blk.id);
                              setEditingSource('stage');
                            }}
                            style={{
                              position: 'absolute',
                              left: `${blk.xPercent}%`,
                              top: `${topPct}%`,
                              width: `${blk.widthPercent}%`,
                              zIndex: blk.zIndex,
                              transform:
                                blk.canvasRotation !== 0
                                  ? `rotate(${blk.canvasRotation}deg)`
                                  : undefined,
                              transformOrigin: 'center center',
                              touchAction: 'none',
                            }}
                            className={`overflow-visible cursor-move ${
                              isDraggingThis ? '' : 'transition-[box-shadow]'
                            }`}
                          >
                            {/* Clean Image Card Surface */}
                            <div
                              style={{
                                padding: `${blk.padding}px`,
                                backgroundColor: blk.frameBg,
                                borderRadius: `${blk.borderRadius}px`,
                              }}
                              className={`overflow-hidden ${shadowClass} ${
                                isActive
                                  ? 'ring-2 ring-blue-600'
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
                            </div>

                            {/* Pure Minimalist Transform Handles Only (No Card Icon Bars) */}
                            {isActive && (
                              <>
                                {/* Top Circular Rotation Knob */}
                                <div className="pointer-events-none absolute -top-5 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center">
                                  <button
                                    type="button"
                                    title="Drag to rotate card (Shift for free angle)"
                                    onPointerDown={(e) => startStageTransform(e, 'rotate', blk)}
                                    style={{ touchAction: 'none' }}
                                    className="pointer-events-auto flex h-4 w-4 items-center justify-center rounded-full border border-white bg-blue-600 text-white shadow cursor-grab active:cursor-grabbing"
                                  >
                                    <RotateCw className="h-2.5 w-2.5" />
                                  </button>
                                </div>

                                {/* 4 Corner Resize Squares */}
                                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                                  <div
                                    key={corner}
                                    title="Drag corner to shrink or enlarge"
                                    onPointerDown={(e) => startStageTransform(e, corner, blk)}
                                    style={{ touchAction: 'none' }}
                                    className={`absolute z-30 h-3 w-3 rounded-[2px] border-2 border-blue-600 bg-white shadow-sm ${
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

                                {/* Live Coordinate Tooltip ONLY While Actively Dragging/Resizing/Rotating */}
                                {isDraggingThis && (
                                  <div className="pointer-events-none absolute -bottom-5 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded bg-slate-950/90 px-1.5 py-0.5 font-mono text-[9px] font-medium text-white tabular-nums shadow">
                                    {Math.round(blk.xPercent)}%, {Math.round(blk.yPx)}px · {Math.round(blk.widthPercent)}% · {blk.canvasRotation}°
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              </div>

              {/* Identical Home Bar */}
              <div className="flex h-4 shrink-0 items-center justify-center bg-slate-900">
                <div className="h-1 w-20 rounded-full bg-slate-700" />
              </div>
            </div>
          </div>
        </section>

        {/* MOBILE 2: AUTO-MIRRORED FINAL READ-ONLY OUTPUT */}
        <section className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
          {/* Compact Top Header Bar */}
          <div className="mb-2 flex min-h-[38px] shrink-0 flex-wrap items-center justify-between gap-1 border-b border-slate-100 pb-2 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              <Smartphone className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Mobile 2 · Live
              </span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                ({mainBlocks.length})
              </span>

              <div className="ml-1 flex items-center gap-0.5">
                {([360, 390, 430] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPageConfig((p) => ({ ...p, deviceWidth: w }))}
                    className={`rounded px-1 py-0.5 font-mono text-[9px] ${
                      pageConfig.deviceWidth === w
                        ? 'bg-slate-900 text-white dark:bg-blue-600'
                        : 'border border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {/* Screen Background Swatches */}
              <div className="flex items-center gap-0.5 pr-1">
                {['#ffffff', '#f8fafc', '#fefce8', '#0f172a'].map((bg) => (
                  <button
                    key={bg}
                    type="button"
                    aria-label={`Set Mobile background ${bg}`}
                    onClick={() => setPageConfig((p) => ({ ...p, pageBg: bg }))}
                    style={{ backgroundColor: bg }}
                    className={`h-3.5 w-3.5 rounded-xs border ${
                      pageConfig.pageBg === bg
                        ? 'border-blue-600 ring-1 ring-blue-600'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleDownloadMobilePagePng()}
                disabled={mainBlocks.length === 0 || isExportingPage}
                title="Download Mobile 2 PNG"
                className="inline-flex items-center gap-0.5 rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600"
              >
                {isExportingPage ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Download className="h-3 w-3" />
                )}
                PNG
              </button>

              <button
                type="button"
                onClick={() => setShowQrModal(true)}
                title="Scan QR to view real mobile live preview (auto-updates live)"
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                  showQrModal || ghSyncStatus === 'synced'
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-emerald-600/50 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300'
                }`}
              >
                <QrCode className="h-3 w-3" />
                QR Live
              </button>

              <button
                type="button"
                onClick={() => void handleCopyMobileHtml()}
                disabled={mainBlocks.length === 0}
                title="Copy Full Responsive Mobile HTML"
                className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {copiedHtml ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Code2 className="h-3 w-3" />
                )}
                {copiedHtml ? 'Copied' : 'HTML'}
              </button>
            </div>
          </div>

          {/* Identical Full-Height Mobile 2 Read-Only Shell */}
          <div className="flex min-h-0 flex-1 items-stretch justify-center overflow-hidden">
            <div
              style={{ maxWidth: `${pageConfig.deviceWidth}px` }}
              className="flex h-full min-h-[520px] w-full flex-col overflow-hidden rounded-[30px] border-[6px] border-slate-900 bg-slate-900 shadow-lg dark:border-slate-700"
            >
              {/* Identical Status Bar */}
              <div className="flex h-7 shrink-0 items-center justify-between bg-slate-900 px-5 text-[10px] font-medium text-slate-200">
                <span className="font-mono">9:41</span>
                <div className="h-2.5 w-16 rounded-full bg-slate-950" />
                <span className="font-mono tabular-nums">{pageConfig.deviceWidth}w</span>
              </div>

              {/* Read-Only Auto-Mirrored Free Canvas Output */}
              <div
                style={{ backgroundColor: pageConfig.pageBg }}
                className="flex-1 overflow-x-hidden overflow-y-auto"
              >
                <div
                  style={{
                    backgroundColor: pageConfig.pageBg,
                    aspectRatio: `${pageConfig.deviceWidth} / ${canvasHeightPx}`,
                  }}
                  className="relative w-full overflow-hidden"
                >
                  {pageConfig.showHeaderBar && (
                    <div
                      style={{
                        paddingLeft: `${pageConfig.pagePadding}px`,
                        paddingRight: `${pageConfig.pagePadding}px`,
                      }}
                      className={`relative z-[999] flex h-[40px] items-center border-b text-xs font-semibold ${
                        pageConfig.pageBg === '#0f172a'
                          ? 'border-slate-800 text-white'
                          : 'border-slate-200 text-slate-900'
                      }`}
                    >
                      {pageConfig.headerTitle || 'Mobile Page Preview'}
                    </div>
                  )}

                  {mainBlocks.length === 0 ? (
                    <div className="absolute inset-4 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300/80 p-5 text-center">
                      <Smartphone className="h-7 w-7 text-slate-400" />
                      <div
                        className={`mt-2 text-xs font-semibold ${
                          pageConfig.pageBg === '#0f172a' ? 'text-slate-200' : 'text-slate-800'
                        }`}
                      >
                        Mobile 2 · Live Output
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Mobile 1 me jo bhi set, drag, resize ya overlap karenge, exact clean output yahan live dikhega.
                      </p>
                    </div>
                  ) : (
                    sortedStageBlocks.map((blk) => {
                      const topPct = (blk.yPx / canvasHeightPx) * 100;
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
                          onClick={() => {
                            setSelectedStageId(blk.id);
                            setEditingSource('stage');
                          }}
                          style={{
                            position: 'absolute',
                            left: `${blk.xPercent}%`,
                            top: `${topPct}%`,
                            width: `${blk.widthPercent}%`,
                            zIndex: blk.zIndex,
                            padding: `${blk.padding}px`,
                            backgroundColor: blk.frameBg,
                            borderRadius: `${blk.borderRadius}px`,
                            transform:
                              blk.canvasRotation !== 0
                                ? `rotate(${blk.canvasRotation}deg)`
                                : undefined,
                            transformOrigin: 'center center',
                          }}
                          className={`overflow-hidden cursor-pointer ${shadowClass}`}
                        >
                          <RenderedBlockImage block={blk} />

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
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Identical Home Bar */}
              <div className="flex h-4 shrink-0 items-center justify-center bg-slate-900">
                <div className="h-1 w-20 rounded-full bg-slate-700" />
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* LIVE MOBILE QR + AUTO GITHUB HTML SYNC MODAL */}
      {showQrModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={() => setShowQrModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <QrCode className="h-4 w-4 text-emerald-600" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Real Mobile Live QR Sync
                  </h3>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Scan QR on your phone first (blank page opens), then arrange images in Mobile 1 to see exact Mobile 2 output live on phone.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                aria-label="Close QR modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* QR Display */}
            <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Mobile Live Preview QR Code"
                  className="h-52 w-52 rounded-lg border border-slate-200 bg-white p-1"
                />
              ) : (
                <div className="flex h-52 w-52 items-center justify-center rounded-lg border border-slate-200 bg-white">
                  <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
                </div>
              )}

              <div className="mt-3 flex w-full items-center gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={liveMobileUrl}
                  className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(liveMobileUrl);
                    setCopiedLiveUrl(true);
                    setTimeout(() => setCopiedLiveUrl(false), 1600);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  {copiedLiveUrl ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copiedLiveUrl ? 'Copied' : 'Copy'}
                </button>
                <a
                  href={liveMobileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-blue-600"
                >
                  <ExternalLink className="h-3 w-3" />
                  Open
                </a>
              </div>
            </div>

            {/* Live Page & Auto GitHub Sync Controls */}
            <div className="space-y-2.5 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Phone Screen State
                </span>
                <span
                  className={`font-mono text-[11px] font-medium ${
                    mainBlocks.length === 0
                      ? 'text-slate-500'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {mainBlocks.length === 0
                    ? 'Blank Page Ready'
                    : `Live (${mainBlocks.length} layer${mainBlocks.length > 1 ? 's' : ''})`}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoSyncGitHub}
                    onChange={(e) => setAutoSyncGitHub(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Auto-push HTML to GitHub</span>
                </label>

                {isUnlocked && owner && repo ? (
                  <button
                    type="button"
                    onClick={() => void syncGitHubHtmlNow(true)}
                    disabled={ghSyncStatus === 'syncing'}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    {ghSyncStatus === 'syncing' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    Push Now
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowQrModal(false);
                      onNavigateVault();
                    }}
                    className="rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white dark:bg-blue-600"
                  >
                    Connect GitHub
                  </button>
                )}
              </div>

              {isUnlocked && owner && repo && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono truncate">
                    {owner}/{repo}/live-page/index.html
                  </span>
                  {ghSyncStatus === 'syncing' && (
                    <span className="text-blue-600 dark:text-blue-400">Saving to GitHub...</span>
                  )}
                  {ghSyncStatus === 'synced' && ghSyncUrl && (
                    <a
                      href={ghSyncUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-emerald-700 underline dark:text-emerald-400"
                    >
                      Synced on GitHub
                    </a>
                  )}
                </div>
              )}

              {ghSyncError && (
                <div className="rounded bg-red-50 px-2 py-1 text-[11px] text-red-700 dark:bg-red-950/40 dark:text-red-300">
                  {ghSyncError}
                </div>
              )}

              {hasLocalOnlyMainImages && (
                <div className="rounded bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                  Note: Local device photos (blob URLs) won&apos;t load on another phone. Use GitHub, ImgBB, ImageKit, or Cloudinary images for live phone view.
                </div>
              )}

              {typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-') && (
                <div className="rounded bg-blue-50 px-2 py-1.5 text-[11px] text-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
                  Tip: On your public Vercel/Render URL, scanning with any phone camera opens immediately without login.
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setLiveRoomId(`pg-${Math.random().toString(36).slice(2, 8)}`);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                <RefreshCw className="h-3 w-3" />
                New Blank QR
              </button>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
