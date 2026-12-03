export type CropPreset = 'original' | 'free' | '1:1' | '4:5' | '4:3' | '16:9' | '9:16';
export type FitMode = 'contain' | 'cover';
export type AlignMode = 'left' | 'center' | 'right';
export type ShadowPreset = 'none' | 'border' | 'soft' | 'elevated';
export type OutputFormat = 'webp' | 'png' | 'jpeg';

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
  crop: CropRect;
  cropPreset: CropPreset;
  fitMode: FitMode;
  widthPercent: number; // 20..100 % inside mobile box
  align: AlignMode;
  borderRadius: number; // px
  padding: number; // px
  frameBg: string; // 'transparent' or hex
  shadow: ShadowPreset;
  brightness: number; // 60..140
  contrast: number; // 60..140
  saturate: number; // 0..160
  targetMaxWidth: number | null; // null = keep cropped px, or 1200/800/480/320
  outputFormat: OutputFormat;
  outputQuality: number; // 40..100
  captionTitle: string;
  captionSubtitle: string;
  ctaLabel: string;
  showCaption: boolean;
}

export interface MobilePageConfig {
  deviceWidth: 360 | 390 | 430;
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
    crop: { ...DEFAULT_CROP },
    cropPreset: 'original',
    fitMode: 'contain',
    widthPercent: 100,
    align: 'center',
    borderRadius: 12,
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
  naturalHeight: number
): CropRect {
  if (preset === 'original' || preset === 'free' || naturalWidth <= 0 || naturalHeight <= 0) {
    return { ...DEFAULT_CROP };
  }
  const targetRatio = getPresetAspectRatio(preset);
  if (!targetRatio) return { ...DEFAULT_CROP };

  const sourceRatio = naturalWidth / naturalHeight;
  if (Math.abs(sourceRatio - targetRatio) < 0.01) {
    return { ...DEFAULT_CROP };
  }

  if (sourceRatio > targetRatio) {
    // Source is wider than target -> narrow width%
    const widthPct = Math.max(10, Math.min(100, (targetRatio / sourceRatio) * 100));
    return {
      x: (100 - widthPct) / 2,
      y: 0,
      width: widthPct,
      height: 100,
    };
  }
  // Source is taller than target -> shorten height%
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

export function getCroppedPixelDimensions(block: MobileImageBlock): {
  cropW: number;
  cropH: number;
  exportW: number;
  exportH: number;
} {
  const natW = block.naturalWidth || 800;
  const natH = block.naturalHeight || 800;
  const cropW = Math.max(1, Math.round((block.crop.width / 100) * natW));
  const cropH = Math.max(1, Math.round((block.crop.height / 100) * natH));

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

  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  const sx = Math.max(0, Math.round((block.crop.x / 100) * natW));
  const sy = Math.max(0, Math.round((block.crop.y / 100) * natH));
  const sw = Math.max(1, Math.min(natW - sx, Math.round((block.crop.width / 100) * natW)));
  const sh = Math.max(1, Math.min(natH - sy, Math.round((block.crop.height / 100) * natH)));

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
  ctx.drawImage(img, sx, sy, sw, sh, pad, pad, outImgW, outImgH);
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
  const scale = 2; // crisp 2x export
  const pageW = config.deviceWidth;
  const innerW = pageW - config.pagePadding * 2;

  const loadedBlocks = await Promise.all(
    blocks.map(async (blk) => {
      const { img, corsClean } = await loadCorsImage(blk.srcUrl, blk.fallbackUrl);
      if (!corsClean) {
        throw new Error(
          `Image "${blk.sourceName}" is hosted on a server that blocks canvas export. Replace with GitHub/ImageKit/Cloudinary or local image to export PNG.`
        );
      }
      const natW = img.naturalWidth;
      const natH = img.naturalHeight;
      const sx = Math.max(0, Math.round((blk.crop.x / 100) * natW));
      const sy = Math.max(0, Math.round((blk.crop.y / 100) * natH));
      const sw = Math.max(1, Math.min(natW - sx, Math.round((blk.crop.width / 100) * natW)));
      const sh = Math.max(1, Math.min(natH - sy, Math.round((blk.crop.height / 100) * natH)));

      const cardW = Math.max(40, Math.round((blk.widthPercent / 100) * innerW));
      const imgAreaW = Math.max(20, cardW - blk.padding * 2);
      const imgAreaH = Math.round(imgAreaW * (sh / sw));
      const captionH = blk.showCaption && (blk.captionTitle || blk.captionSubtitle || blk.ctaLabel) ? 62 : 0;
      const cardH = imgAreaH + blk.padding * 2 + captionH;

      return { blk, img, sx, sy, sw, sh, cardW, imgAreaW, imgAreaH, cardH, captionH };
    })
  );

  const headerH = config.showHeaderBar ? 48 : 0;
  const contentH =
    loadedBlocks.reduce((acc, item, idx) => acc + item.cardH + (idx > 0 ? config.blockGap : 0), 0) ||
    240;
  const totalH = Math.max(320, headerH + config.pagePadding * 2 + contentH);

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

  let cursorY = config.pagePadding;

  if (config.showHeaderBar) {
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(config.headerTitle || 'Mobile Showcase', config.pagePadding, cursorY + 22);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(config.pagePadding, cursorY + 34);
    ctx.lineTo(pageW - config.pagePadding, cursorY + 34);
    ctx.stroke();
    cursorY += headerH;
  }

  for (const item of loadedBlocks) {
    const { blk, img, sx, sy, sw, sh, cardW, imgAreaW, imgAreaH, cardH } = item;
    let cardX = config.pagePadding;
    if (blk.align === 'center') {
      cardX = config.pagePadding + Math.round((innerW - cardW) / 2);
    } else if (blk.align === 'right') {
      cardX = config.pagePadding + (innerW - cardW);
    }

    ctx.save();
    if (blk.shadow === 'soft' || blk.shadow === 'elevated') {
      ctx.shadowColor = blk.shadow === 'elevated' ? 'rgba(15, 23, 42, 0.18)' : 'rgba(15, 23, 42, 0.1)';
      ctx.shadowBlur = blk.shadow === 'elevated' ? 20 : 10;
      ctx.shadowOffsetY = blk.shadow === 'elevated' ? 8 : 3;
    }

    if (blk.frameBg !== 'transparent') {
      ctx.fillStyle = blk.frameBg;
      drawRoundedRectPath(ctx, cardX, cursorY, cardW, cardH, blk.borderRadius);
      ctx.fill();
    }
    ctx.restore();

    if (blk.shadow === 'border') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      drawRoundedRectPath(ctx, cardX, cursorY, cardW, cardH, blk.borderRadius);
      ctx.stroke();
    }

    const innerImgRadius = Math.max(0, blk.borderRadius - Math.round(blk.padding * 0.35));
    ctx.save();
    drawRoundedRectPath(ctx, cardX + blk.padding, cursorY + blk.padding, imgAreaW, imgAreaH, innerImgRadius);
    ctx.clip();
    ctx.filter = `brightness(${blk.brightness}%) contrast(${blk.contrast}%) saturate(${blk.saturate}%)`;
    ctx.drawImage(img, sx, sy, sw, sh, cardX + blk.padding, cursorY + blk.padding, imgAreaW, imgAreaH);
    ctx.restore();

    if (item.captionH > 0) {
      const textStartY = cursorY + blk.padding + imgAreaH + 22;
      if (blk.captionTitle) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillText(blk.captionTitle.slice(0, 38), cardX + blk.padding + 4, textStartY);
      }
      if (blk.captionSubtitle) {
        ctx.fillStyle = '#64748b';
        ctx.font = '400 11px "DM Sans", system-ui, sans-serif';
        ctx.fillText(blk.captionSubtitle.slice(0, 48), cardX + blk.padding + 4, textStartY + 18);
      }
    }

    cursorY += cardH + config.blockGap;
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
  const blockSnippets = blocks
    .map((blk) => {
      const justify =
        blk.align === 'left' ? 'flex-start' : blk.align === 'right' ? 'flex-end' : 'center';
      const boxShadow =
        blk.shadow === 'elevated'
          ? '0 12px 28px rgba(15, 23, 42, 0.16)'
          : blk.shadow === 'soft'
            ? '0 4px 12px rgba(15, 23, 42, 0.08)'
            : 'none';
      const border = blk.shadow === 'border' ? '1px solid #cbd5e1' : 'none';
      const cropAspect =
        blk.naturalWidth > 0 && blk.naturalHeight > 0
          ? `${Math.round((blk.crop.width / 100) * blk.naturalWidth)} / ${Math.round((blk.crop.height / 100) * blk.naturalHeight)}`
          : 'auto';

      const captionHtml =
        blk.showCaption && (blk.captionTitle || blk.captionSubtitle || blk.ctaLabel)
          ? `\n      <div style="padding: 10px 6px 4px;">
        ${blk.captionTitle ? `<div style="font-weight:600;font-size:14px;color:#0f172a;">${escapeHtml(blk.captionTitle)}</div>` : ''}
        ${blk.captionSubtitle ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${escapeHtml(blk.captionSubtitle)}</div>` : ''}
        ${blk.ctaLabel ? `<span style="display:inline-block;margin-top:8px;padding:6px 12px;background:#0f172a;color:#fff;font-size:12px;border-radius:8px;">${escapeHtml(blk.ctaLabel)}</span>` : ''}
      </div>`
          : '';

      const safeSrc = blk.srcUrl.startsWith('data:') ? blk.sourceName : blk.srcUrl;
      return `  <div style="display:flex;justify-content:${justify};">
    <div style="width:${blk.widthPercent}%;padding:${blk.padding}px;background:${escapeHtml(blk.frameBg)};border-radius:${blk.borderRadius}px;box-shadow:${boxShadow};border:${border};overflow:hidden;">
      <div style="aspect-ratio:${cropAspect};overflow:hidden;border-radius:${Math.max(0, blk.borderRadius - Math.round(blk.padding * 0.35))}px;">
        <img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(blk.sourceName)}" loading="lazy" style="width:100%;height:100%;display:block;object-fit:${blk.fitMode};filter:brightness(${blk.brightness}%) contrast(${blk.contrast}%) saturate(${blk.saturate}%);" />
      </div>${captionHtml}
    </div>
  </div>`;
    })
    .join('\n');

  const headerHtml = config.showHeaderBar
    ? `\n  <h2 style="margin:0 0 8px;font-size:16px;font-weight:700;color:#0f172a;">${escapeHtml(config.headerTitle)}</h2>`
    : '';

  return `<section style="max-width:${config.deviceWidth}px;margin:0 auto;padding:${config.pagePadding}px;background:${escapeHtml(config.pageBg)};display:flex;flex-direction:column;gap:${config.blockGap}px;font-family:system-ui,-apple-system,sans-serif;">${headerHtml}
${blockSnippets}
</section>`;
}
