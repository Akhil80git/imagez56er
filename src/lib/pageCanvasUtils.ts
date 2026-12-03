export type CropPreset = 'original' | 'free' | '1:1' | '4:5' | '4:3' | '16:9' | '9:16';
export type FitMode = 'contain' | 'cover';
export type AlignMode = 'left' | 'center' | 'right';
export type ShadowPreset = 'none' | 'border' | 'soft' | 'elevated';
export type OutputFormat = 'webp' | 'png' | 'jpeg';
export type BlockSpan = 'full' | 'half';

export interface CropRect {
  x: number; // 0..100 %
  y: number; // 0..100 %
  width: number; // 1..100 %
  height: number; // 1..100 %
}

export interface MobileImageBlock {
  id: string;
  sourceName: string;
  sourceFolder: string;
  sourceProvider: 'github' | 'imgbb' | 'imagekit' | 'cloudinary' | 'local';
  srcUrl: string;
  fallbackUrl?: string;
  naturalWidth: number;
  naturalHeight: number;
  rotation: number; // -180..180 deg (crop-source rotation)
  canvasRotation: number; // -180..180 deg (freeform card tilt/rotation on mobile canvas)
  flipH: boolean;
  flipV: boolean;
  crop: CropRect;
  cropPreset: CropPreset;
  fitMode: FitMode;
  colSpan: BlockSpan;
  widthPercent: number; // 10..100 % of phone width
  xPercent: number; // 0..95 % from left on freeform canvas
  yPx: number; // 0..4000 px from top in reference deviceWidth coordinates
  zIndex: number; // layering order for overlap
  leftPercent: number | null;
  align: AlignMode;
  marginTop: number;
  borderRadius: number; // px
  padding: number; // px
  frameBg: string; // 'transparent' or hex
  shadow: ShadowPreset;
  brightness: number; // 60..140
  contrast: number; // 60..140
  saturate: number; // 0..160
  targetMaxWidth: number | null;
  outputFormat: OutputFormat;
  outputQuality: number; // 40..100
  captionTitle: string;
  captionSubtitle: string;
  ctaLabel: string;
  showCaption: boolean;
}

export type DeviceCanvasWidth = 360 | 390 | 430 | 1024 | 1280 | 1440;

export interface MobilePageConfig {
  deviceWidth: DeviceCanvasWidth;
  pageBg: string;
  pagePadding: number;
  blockGap: number;
  showHeaderBar: boolean;
  headerTitle: string;
}

export interface RenderedImageOutput {
  blob: Blob;
  base64: string;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export const DEFAULT_CROP: CropRect = { x: 0, y: 0, width: 100, height: 100 };

export function createDefaultBlock(params: {
  sourceName: string;
  sourceFolder: string;
  sourceProvider: MobileImageBlock['sourceProvider'];
  srcUrl: string;
  fallbackUrl?: string;
  naturalWidth?: number;
  naturalHeight?: number;
}): MobileImageBlock {
  return {
    id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sourceName: params.sourceName,
    sourceFolder: params.sourceFolder,
    sourceProvider: params.sourceProvider,
    srcUrl: params.srcUrl,
    fallbackUrl: params.fallbackUrl,
    naturalWidth: params.naturalWidth || 0,
    naturalHeight: params.naturalHeight || 0,
    rotation: 0,
    canvasRotation: 0,
    flipH: false,
    flipV: false,
    crop: { ...DEFAULT_CROP },
    cropPreset: 'original',
    fitMode: 'contain',
    colSpan: 'full',
    widthPercent: 92,
    xPercent: 4,
    yPx: 14,
    zIndex: 1,
    leftPercent: null,
    align: 'center',
    marginTop: 0,
    borderRadius: 10,
    padding: 0,
    frameBg: 'transparent',
    shadow: 'soft',
    brightness: 100,
    contrast: 100,
    saturate: 100,
    targetMaxWidth: null,
    outputFormat: 'webp',
    outputQuality: 88,
    captionTitle: '',
    captionSubtitle: '',
    ctaLabel: '',
    showCaption: false,
  };
}

export function normalizeRotation(deg: number): number {
  let r = deg % 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  return Math.round(r);
}

export function getRotatedDimensions(
  naturalWidth: number,
  naturalHeight: number,
  rotationDeg: number
): { rotW: number; rotH: number } {
  const w = naturalWidth > 0 ? naturalWidth : 1000;
  const h = naturalHeight > 0 ? naturalHeight : 1000;
  const rad = (rotationDeg * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));
  return {
    rotW: Math.max(1, w * absCos + h * absSin),
    rotH: Math.max(1, w * absSin + h * absCos),
  };
}

export function estimateBlockHeightPx(block: MobileImageBlock, deviceWidth: number): number {
  const cardW = (block.widthPercent / 100) * deviceWidth;
  const imgAreaW = Math.max(8, cardW - block.padding * 2);
  const { rotW, rotH } = getRotatedDimensions(
    block.naturalWidth || 1000,
    block.naturalHeight || 1000,
    block.rotation
  );
  const cropW = Math.max(1, (block.crop.width / 100) * rotW);
  const cropH = Math.max(1, (block.crop.height / 100) * rotH);
  const imgAreaH = imgAreaW * (cropH / cropW);
  const captionH =
    block.showCaption && (block.captionTitle || block.captionSubtitle || block.ctaLabel) ? 54 : 0;
  return Math.max(24, Math.round(imgAreaH + block.padding * 2 + captionH));
}

export function computeFreeCanvasHeightPx(
  blocks: MobileImageBlock[],
  config: MobilePageConfig
): number {
  const isDesktop = config.deviceWidth >= 768;
  const minH = isDesktop
    ? Math.round(config.deviceWidth * 0.56)
    : Math.round(config.deviceWidth * 2.15);
  if (blocks.length === 0) return minH;
  const headerOffset = config.showHeaderBar ? 44 : 0;
  let maxBottom = headerOffset;
  for (const blk of blocks) {
    const h = estimateBlockHeightPx(blk, config.deviceWidth);
    const bottom = blk.yPx + h + Math.max(16, config.pagePadding);
    if (bottom > maxBottom) maxBottom = bottom;
  }
  return Math.max(minH, Math.ceil(maxBottom));
}

export function getPresetAspectRatio(preset: CropPreset): number | null {
  switch (preset) {
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '4:3':
      return 4 / 3;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    default:
      return null;
  }
}

export function computeCenteredCropForPreset(
  preset: CropPreset,
  naturalWidth: number,
  naturalHeight: number,
  rotationDeg = 0
): CropRect {
  if (preset === 'original' || preset === 'free' || naturalWidth <= 0 || naturalHeight <= 0) {
    return { ...DEFAULT_CROP };
  }
  const targetRatio = getPresetAspectRatio(preset);
  if (!targetRatio) return { ...DEFAULT_CROP };

  const { rotW, rotH } = getRotatedDimensions(naturalWidth, naturalHeight, rotationDeg);
  const sourceRatio = rotW / rotH;
  if (Math.abs(sourceRatio - targetRatio) < 0.01) {
    return { ...DEFAULT_CROP };
  }

  if (sourceRatio > targetRatio) {
    const widthPct = Math.max(10, Math.min(100, (targetRatio / sourceRatio) * 100));
    return {
      x: (100 - widthPct) / 2,
      y: 0,
      width: widthPct,
      height: 100,
    };
  }
  const heightPct = Math.max(10, Math.min(100, (sourceRatio / targetRatio) * 100));
  return {
    x: 0,
    y: (100 - heightPct) / 2,
    width: 100,
    height: heightPct,
  };
}

export function loadCorsImage(
  srcUrl: string,
  fallbackUrl?: string
): Promise<{ img: HTMLImageElement; corsClean: boolean }> {
  const tryLoad = (url: string, withCors: boolean) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      if (withCors) {
        img.crossOrigin = 'anonymous';
      }
      img.referrerPolicy = 'no-referrer';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = url;
    });

  return (async () => {
    try {
      const img = await tryLoad(srcUrl, true);
      return { img, corsClean: true };
    } catch {
      if (fallbackUrl && fallbackUrl !== srcUrl) {
        try {
          const img = await tryLoad(fallbackUrl, true);
          return { img, corsClean: true };
        } catch {
          // continue to non-CORS fallback
        }
      }
      const img = await tryLoad(srcUrl, false);
      return { img, corsClean: false };
    }
  })();
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to encode blob.'));
        return;
      }
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode image bytes.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function renderRotatedSourceCanvas(
  img: HTMLImageElement,
  rotationDeg: number,
  flipH: boolean,
  flipV: boolean
): HTMLCanvasElement {
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  const { rotW, rotH } = getRotatedDimensions(natW, natH, rotationDeg);
  const w = Math.round(rotW);
  const h = Math.round(rotH);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  ctx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
  return canvas;
}

export function getCroppedPixelDimensions(block: MobileImageBlock): {
  cropW: number;
  cropH: number;
  exportW: number;
  exportH: number;
} {
  const { rotW, rotH } = getRotatedDimensions(
    block.naturalWidth || 800,
    block.naturalHeight || 800,
    block.rotation
  );
  const cropW = Math.max(1, Math.round((block.crop.width / 100) * rotW));
  const cropH = Math.max(1, Math.round((block.crop.height / 100) * rotH));

  if (block.targetMaxWidth && block.targetMaxWidth > 0 && cropW > block.targetMaxWidth) {
    const scale = block.targetMaxWidth / cropW;
    return {
      cropW,
      cropH,
      exportW: Math.max(1, Math.round(cropW * scale)),
      exportH: Math.max(1, Math.round(cropH * scale)),
    };
  }
  return { cropW, cropH, exportW: cropW, exportH: cropH };
}

export async function renderBlockImageOutput(
  block: MobileImageBlock,
  options: { includeDesignFrame: boolean }
): Promise<RenderedImageOutput> {
  const { img, corsClean } = await loadCorsImage(block.srcUrl, block.fallbackUrl);
  if (!corsClean) {
    throw new Error(
      'This remote image host blocks browser canvas export (CORS). Upload the image via GitHub, ImageKit, or Cloudinary to export pixels.'
    );
  }

  const rotatedSource = renderRotatedSourceCanvas(img, block.rotation, block.flipH, block.flipV);
  const rotW = rotatedSource.width;
  const rotH = rotatedSource.height;

  const sx = Math.max(0, Math.round((block.crop.x / 100) * rotW));
  const sy = Math.max(0, Math.round((block.crop.y / 100) * rotH));
  const sw = Math.max(1, Math.min(rotW - sx, Math.round((block.crop.width / 100) * rotW)));
  const sh = Math.max(1, Math.min(rotH - sy, Math.round((block.crop.height / 100) * rotH)));

  let outImgW = sw;
  let outImgH = sh;
  if (block.targetMaxWidth && block.targetMaxWidth > 0 && sw > block.targetMaxWidth) {
    const ratio = block.targetMaxWidth / sw;
    outImgW = Math.max(1, Math.round(sw * ratio));
    outImgH = Math.max(1, Math.round(sh * ratio));
  }

  const pad = options.includeDesignFrame ? Math.round((block.padding / 390) * outImgW) : 0;
  const radius = options.includeDesignFrame ? Math.round((block.borderRadius / 390) * outImgW) : 0;
  const canvasW = outImgW + pad * 2;
  const canvasH = outImgH + pad * 2;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas context unavailable.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (options.includeDesignFrame && block.frameBg !== 'transparent') {
    ctx.fillStyle = block.frameBg;
    drawRoundedRectPath(ctx, 0, 0, canvasW, canvasH, radius + Math.round(pad * 0.4));
    ctx.fill();
  } else if (block.outputFormat === 'jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasW, canvasH);
  }

  ctx.save();
  if (options.includeDesignFrame && radius > 0) {
    drawRoundedRectPath(ctx, pad, pad, outImgW, outImgH, radius);
    ctx.clip();
  }
  ctx.filter = `brightness(${block.brightness}%) contrast(${block.contrast}%) saturate(${block.saturate}%)`;
  ctx.drawImage(rotatedSource, sx, sy, sw, sh, pad, pad, outImgW, outImgH);
  ctx.restore();

  const mimeType =
    block.outputFormat === 'png'
      ? 'image/png'
      : block.outputFormat === 'jpeg'
        ? 'image/jpeg'
        : 'image/webp';
  const extension = block.outputFormat === 'jpeg' ? 'jpg' : block.outputFormat;
  const qualityArg =
    block.outputFormat === 'png' ? undefined : Math.min(1, Math.max(0.35, block.outputQuality / 100));

  const blob = await canvasToBlob(canvas, mimeType, qualityArg);
  if (!blob) {
    throw new Error('Could not encode output image.');
  }
  const base64 = await blobToBase64(blob);

  return {
    blob,
    base64,
    mimeType,
    extension,
    width: canvasW,
    height: canvasH,
    sizeBytes: blob.size,
  };
}

export async function renderMobilePageToPng(
  blocks: MobileImageBlock[],
  config: MobilePageConfig
): Promise<Blob> {
  const scale = 2;
  const pageW = config.deviceWidth;
  const sorted = [...blocks].sort((a, b) => a.zIndex - b.zIndex);

  const prepared = await Promise.all(
    sorted.map(async (blk) => {
      const { img, corsClean } = await loadCorsImage(blk.srcUrl, blk.fallbackUrl);
      if (!corsClean) {
        throw new Error(
          `Image "${blk.sourceName}" is hosted on a server that blocks canvas export. Replace with GitHub/ImageKit/Cloudinary or local image to export PNG.`
        );
      }
      const rotatedCanvas = renderRotatedSourceCanvas(img, blk.rotation, blk.flipH, blk.flipV);
      const rotW = rotatedCanvas.width;
      const rotH = rotatedCanvas.height;
      const sx = Math.max(0, Math.round((blk.crop.x / 100) * rotW));
      const sy = Math.max(0, Math.round((blk.crop.y / 100) * rotH));
      const sw = Math.max(1, Math.min(rotW - sx, Math.round((blk.crop.width / 100) * rotW)));
      const sh = Math.max(1, Math.min(rotH - sy, Math.round((blk.crop.height / 100) * rotH)));

      const cardW = Math.max(24, Math.round((blk.widthPercent / 100) * pageW));
      const imgAreaW = Math.max(12, cardW - blk.padding * 2);
      const imgAreaH = Math.round(imgAreaW * (sh / sw));
      const captionH =
        blk.showCaption && (blk.captionTitle || blk.captionSubtitle || blk.ctaLabel) ? 54 : 0;
      const cardH = imgAreaH + blk.padding * 2 + captionH;
      const cardX = Math.round((blk.xPercent / 100) * pageW);
      const cardY = Math.round(blk.yPx);
      return { blk, rotatedCanvas, sx, sy, sw, sh, cardX, cardY, cardW, imgAreaW, imgAreaH, cardH, captionH };
    })
  );

  const isDesktop = pageW >= 768;
  const maxContentY = prepared.reduce(
    (max, item) => Math.max(max, item.cardY + item.cardH + config.pagePadding),
    config.showHeaderBar ? 60 : 320
  );
  const minPngH = isDesktop ? Math.round(pageW * 0.56) : Math.round(pageW * 1.65);
  const totalH = Math.max(minPngH, Math.ceil(maxContentY));

  const canvas = document.createElement('canvas');
  canvas.width = pageW * scale;
  canvas.height = totalH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  ctx.scale(scale, scale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = config.pageBg;
  ctx.fillRect(0, 0, pageW, totalH);

  if (config.showHeaderBar) {
    ctx.fillStyle = config.pageBg === '#0f172a' ? '#ffffff' : '#0f172a';
    ctx.font = '600 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(config.headerTitle || 'Mobile Showcase', config.pagePadding, 26);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(config.pagePadding, 36);
    ctx.lineTo(pageW - config.pagePadding, 36);
    ctx.stroke();
  }

  for (const item of prepared) {
    const { blk, rotatedCanvas, sx, sy, sw, sh, cardX, cardY, cardW, imgAreaW, imgAreaH, cardH } =
      item;
    const cx = cardX + cardW / 2;
    const cy = cardY + cardH / 2;

    ctx.save();
    if (blk.canvasRotation !== 0) {
      ctx.translate(cx, cy);
      ctx.rotate((blk.canvasRotation * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }

    ctx.save();
    if (blk.shadow === 'soft' || blk.shadow === 'elevated') {
      ctx.shadowColor =
        blk.shadow === 'elevated' ? 'rgba(15, 23, 42, 0.18)' : 'rgba(15, 23, 42, 0.1)';
      ctx.shadowBlur = blk.shadow === 'elevated' ? 20 : 10;
      ctx.shadowOffsetY = blk.shadow === 'elevated' ? 8 : 3;
    }

    if (blk.frameBg !== 'transparent') {
      ctx.fillStyle = blk.frameBg;
      drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, blk.borderRadius);
      ctx.fill();
    }
    ctx.restore();

    if (blk.shadow === 'border') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, blk.borderRadius);
      ctx.stroke();
    }

    const innerImgRadius = Math.max(0, blk.borderRadius - Math.round(blk.padding * 0.35));
    ctx.save();
    drawRoundedRectPath(
      ctx,
      cardX + blk.padding,
      cardY + blk.padding,
      imgAreaW,
      imgAreaH,
      innerImgRadius
    );
    ctx.clip();
    ctx.filter = `brightness(${blk.brightness}%) contrast(${blk.contrast}%) saturate(${blk.saturate}%)`;
    ctx.drawImage(
      rotatedCanvas,
      sx,
      sy,
      sw,
      sh,
      cardX + blk.padding,
      cardY + blk.padding,
      imgAreaW,
      imgAreaH
    );
    ctx.restore();

    if (item.captionH > 0) {
      const textStartY = cardY + blk.padding + imgAreaH + 20;
      if (blk.captionTitle) {
        ctx.fillStyle = blk.frameBg === '#0f172a' ? '#ffffff' : '#0f172a';
        ctx.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillText(blk.captionTitle.slice(0, 32), cardX + blk.padding + 4, textStartY);
      }
      if (blk.captionSubtitle) {
        ctx.fillStyle = '#64748b';
        ctx.font = '400 10px "DM Sans", system-ui, sans-serif';
        ctx.fillText(blk.captionSubtitle.slice(0, 40), cardX + blk.padding + 4, textStartY + 16);
      }
    }

    ctx.restore();
  }

  const blob = await canvasToBlob(canvas, 'image/png');
  if (!blob) throw new Error('Unable to render mobile page PNG.');
  return blob;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateMobilePageHtml(blocks: MobileImageBlock[], config: MobilePageConfig): string {
  const canvasH = computeFreeCanvasHeightPx(blocks, config);
  const sorted = [...blocks].sort((a, b) => a.zIndex - b.zIndex);

  const blockSnippets = sorted
    .map((blk) => {
      const boxShadow =
        blk.shadow === 'elevated'
          ? '0 12px 28px rgba(15, 23, 42, 0.16)'
          : blk.shadow === 'soft'
            ? '0 4px 12px rgba(15, 23, 42, 0.08)'
            : 'none';
      const border = blk.shadow === 'border' ? '1px solid #cbd5e1' : 'none';
      const natW = blk.naturalWidth || 1000;
      const natH = blk.naturalHeight || 1000;
      const { rotW, rotH } = getRotatedDimensions(natW, natH, blk.rotation);
      const cropAspect = `${Math.round((blk.crop.width / 100) * rotW)} / ${Math.round((blk.crop.height / 100) * rotH)}`;

      const captionHtml =
        blk.showCaption && (blk.captionTitle || blk.captionSubtitle || blk.ctaLabel)
          ? `\n      <div style="padding: 8px 6px 4px;">
        ${blk.captionTitle ? `<div style="font-weight:600;font-size:13px;color:#0f172a;">${escapeHtml(blk.captionTitle)}</div>` : ''}
        ${blk.captionSubtitle ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">${escapeHtml(blk.captionSubtitle)}</div>` : ''}
        ${blk.ctaLabel ? `<span style="display:inline-block;margin-top:6px;padding:5px 10px;background:#0f172a;color:#fff;font-size:11px;border-radius:6px;">${escapeHtml(blk.ctaLabel)}</span>` : ''}
      </div>`
          : '';

      const safeSrc = blk.srcUrl.startsWith('data:') ? blk.sourceName : blk.srcUrl;
      const innerTransform = `translate(-50%, -50%) rotate(${blk.rotation}deg) scaleX(${blk.flipH ? -1 : 1}) scaleY(${blk.flipV ? -1 : 1})`;
      const topPct = ((blk.yPx / canvasH) * 100).toFixed(3);
      const cardTransform =
        blk.canvasRotation !== 0
          ? `transform:rotate(${blk.canvasRotation}deg);transform-origin:center center;`
          : '';

      return `  <div style="position:absolute;left:${blk.xPercent.toFixed(2)}%;top:${topPct}%;width:${blk.widthPercent.toFixed(2)}%;z-index:${blk.zIndex};${cardTransform}padding:${blk.padding}px;background:${escapeHtml(blk.frameBg)};border-radius:${blk.borderRadius}px;box-shadow:${boxShadow};border:${border};overflow:hidden;box-sizing:border-box;">
    <div style="position:relative;width:100%;aspect-ratio:${cropAspect};overflow:hidden;border-radius:${Math.max(0, blk.borderRadius - Math.round(blk.padding * 0.35))}px;">
      <div style="position:absolute;width:${((100 / Math.max(1, blk.crop.width)) * 100).toFixed(3)}%;height:${((100 / Math.max(1, blk.crop.height)) * 100).toFixed(3)}%;left:${(-(blk.crop.x / Math.max(1, blk.crop.width)) * 100).toFixed(3)}%;top:${(-(blk.crop.y / Math.max(1, blk.crop.height)) * 100).toFixed(3)}%;">
        <img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(blk.sourceName)}" loading="lazy" style="position:absolute;left:50%;top:50%;max-width:none;width:${((natW / rotW) * 100).toFixed(3)}%;height:${((natH / rotH) * 100).toFixed(3)}%;transform:${innerTransform};object-fit:${blk.fitMode};filter:brightness(${blk.brightness}%) contrast(${blk.contrast}%) saturate(${blk.saturate}%);" />
      </div>
    </div>${captionHtml}
  </div>`;
    })
    .join('\n');

  const headerHtml =
    config.showHeaderBar && blocks.length > 0
      ? `\n  <h2 style="position:relative;z-index:999;margin:0;padding:${config.pagePadding}px ${config.pagePadding}px 6px;font-size:16px;font-weight:700;color:${config.pageBg === '#0f172a' ? '#ffffff' : '#0f172a'};">${escapeHtml(config.headerTitle)}</h2>`
      : '';

  return `<section class="gitcdn-mobile-canvas" style="position:relative;width:100%;max-width:${config.deviceWidth}px;aspect-ratio:${config.deviceWidth} / ${canvasH};margin:0 auto;box-sizing:border-box;overflow:hidden;background:${escapeHtml(config.pageBg)};font-family:system-ui,-apple-system,sans-serif;">${headerHtml}
${blockSnippets}
</section>`;
}

export function generateStandaloneMobileHtml(
  blocks: MobileImageBlock[],
  config: MobilePageConfig
): string {
  const sectionHtml = generateMobilePageHtml(blocks, config);
  const title = escapeHtml(config.headerTitle || 'Mobile Page');
  const safeBg = escapeHtml(config.pageBg || '#ffffff');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${title}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      min-height: 100dvh;
      background: ${safeBg};
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-text-size-adjust: 100%;
    }
    .gitcdn-mobile-canvas {
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 auto !important;
    }
    @media (min-width: 640px) {
      .gitcdn-mobile-canvas {
        max-width: ${config.deviceWidth}px !important;
      }
    }
  </style>
</head>
<body>
${sectionHtml}
</body>
</html>`;
}

export function generateResponsivePageHtml(params: {
  mobileBlocks: MobileImageBlock[];
  mobileConfig: MobilePageConfig;
  desktopBlocks: MobileImageBlock[];
  desktopConfig: MobilePageConfig;
}): string {
  const { mobileBlocks, mobileConfig, desktopBlocks, desktopConfig } = params;
  const hasMobile = mobileBlocks.length > 0;
  const hasDesktop = desktopBlocks.length > 0;

  if (!hasMobile && !hasDesktop) {
    return generateMobilePageHtml([], mobileConfig);
  }
  if (hasMobile && !hasDesktop) {
    return generateMobilePageHtml(mobileBlocks, mobileConfig);
  }
  if (!hasMobile && hasDesktop) {
    const deskSection = generateMobilePageHtml(desktopBlocks, desktopConfig).replace(
      'class="gitcdn-mobile-canvas"',
      'class="gitcdn-desktop-canvas"'
    );
    return `<style>
  .gitcdn-desktop-canvas { width: 100% !important; max-width: ${desktopConfig.deviceWidth}px !important; margin: 0 auto !important; box-sizing: border-box !important; }
</style>
${deskSection}`;
  }

  const mobSection = generateMobilePageHtml(mobileBlocks, mobileConfig);
  const deskSection = generateMobilePageHtml(desktopBlocks, desktopConfig).replace(
    'class="gitcdn-mobile-canvas"',
    'class="gitcdn-desktop-canvas"'
  );

  return `<style>
  .gitcdn-view-mobile { display: block; width: 100%; }
  .gitcdn-view-desktop { display: none; width: 100%; }
  .gitcdn-mobile-canvas { width: 100% !important; max-width: 100% !important; margin: 0 auto !important; box-sizing: border-box !important; }
  @media (min-width: 640px) {
    .gitcdn-mobile-canvas { max-width: ${mobileConfig.deviceWidth}px !important; }
  }
  @media (min-width: 768px) {
    .gitcdn-view-mobile { display: none !important; }
    .gitcdn-view-desktop { display: block !important; }
    .gitcdn-desktop-canvas { width: 100% !important; max-width: ${desktopConfig.deviceWidth}px !important; margin: 0 auto !important; box-sizing: border-box !important; }
  }
</style>
<div class="gitcdn-view-mobile">
${mobSection}
</div>
<div class="gitcdn-view-desktop">
${deskSection}
</div>`;
}

export function generateStandaloneResponsiveHtml(params: {
  mobileBlocks: MobileImageBlock[];
  mobileConfig: MobilePageConfig;
  desktopBlocks: MobileImageBlock[];
  desktopConfig: MobilePageConfig;
}): string {
  const { mobileBlocks, mobileConfig, desktopBlocks, desktopConfig } = params;
  const hasDesktop = desktopBlocks.length > 0;
  const hasMobile = mobileBlocks.length > 0;

  if (hasMobile && !hasDesktop) {
    return generateStandaloneMobileHtml(mobileBlocks, mobileConfig);
  }

  const bodySnippet = generateResponsivePageHtml(params);
  const title = escapeHtml(
    (hasDesktop ? desktopConfig.headerTitle : mobileConfig.headerTitle) || 'Responsive Showcase Page'
  );
  const mobBg = escapeHtml(mobileConfig.pageBg || '#ffffff');
  const deskBg = escapeHtml(desktopConfig.pageBg || '#ffffff');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${title}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      min-height: 100dvh;
      background: ${hasMobile ? mobBg : deskBg};
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-text-size-adjust: 100%;
    }
    @media (min-width: 768px) {
      html, body {
        background: ${hasDesktop ? deskBg : mobBg};
      }
    }
  </style>
</head>
<body>
${bodySnippet}
</body>
</html>`;
}
