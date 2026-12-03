export type ImageProcessMode = 'optimize-webp' | 'enhance-upscale' | 'original';
export type EnhanceOutputFormat = 'png' | 'webp' | 'jpeg';

export interface ProcessImageOptions {
  mode: ImageProcessMode;
  quality: number; // 0.4 - 1.0
  scaleFactor?: number; // 1 - 6
  outputFormat?: EnhanceOutputFormat;
  sharpenAmount?: number; // 0 - 1
  targetSizeBytes?: number | null; // optional custom target size
}

export interface ProcessedImageResult {
  base64: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  width: number;
  height: number;
  previewBlobUrl?: string;
}

export const JSDELIVR_MAX_BYTES = 20 * 1024 * 1024; // 20 MB jsDelivr CDN limit
const MAX_CANVAS_EDGE = 6400;
const MAX_CANVAS_PIXELS = 32_000_000; // ~32 MP safe browser canvas ceiling

export const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'svg',
  'avif',
  'bmp',
  'ico',
]);

export function isImagePath(filePath: string): boolean {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_EXTENSIONS.has(ext);
}

export function sanitizeFolderPath(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) =>
      segment
        .trim()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '')
    )
    .filter(Boolean)
    .join('/');
}

export function sanitizeFileStem(input: string): string {
  const stem = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return stem || 'image';
}

export function getExtensionFromFilename(filename: string): string {
  const parts = filename.split('.');
  if (parts.length < 2) return 'png';
  const ext = parts.pop()?.toLowerCase() ?? 'png';
  return ext.replace(/[^a-z0-9]/g, '') || 'png';
}

export function getStemFromFilename(filename: string): string {
  const lastDot = filename.lastIndexOf('.');
  const rawStem = lastDot > 0 ? filename.slice(0, lastDot) : filename;
  return sanitizeFileStem(rawStem);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value < 10 && index > 0 ? value.toFixed(1) : Math.round(value)} ${units[index]}`;
}

function fileToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to read file bytes.'));
        return;
      }
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageDimensions(url: string): Promise<{ img: HTMLImageElement; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({ img, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => reject(new Error('Unable to decode image dimensions.'));
    img.src = url;
  });
}

function clampDimensions(width: number, height: number): { width: number; height: number } {
  let w = Math.max(1, Math.round(width));
  let h = Math.max(1, Math.round(height));

  if (w > MAX_CANVAS_EDGE || h > MAX_CANVAS_EDGE) {
    const ratio = Math.min(MAX_CANVAS_EDGE / w, MAX_CANVAS_EDGE / h);
    w = Math.max(1, Math.round(w * ratio));
    h = Math.max(1, Math.round(h * ratio));
  }

  if (w * h > MAX_CANVAS_PIXELS) {
    const pixelRatio = Math.sqrt(MAX_CANVAS_PIXELS / (w * h));
    w = Math.max(1, Math.round(w * pixelRatio));
    h = Math.max(1, Math.round(h * pixelRatio));
  }

  return { width: w, height: h };
}

function renderSteppedCanvas(
  source: HTMLImageElement,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  let currentCanvas = document.createElement('canvas');
  currentCanvas.width = srcW;
  currentCanvas.height = srcH;
  const initCtx = currentCanvas.getContext('2d');
  if (!initCtx) return currentCanvas;
  initCtx.imageSmoothingEnabled = true;
  initCtx.imageSmoothingQuality = 'high';
  initCtx.drawImage(source, 0, 0, srcW, srcH);

  let curW = srcW;
  let curH = srcH;

  // Step up or down in <= 1.75x increments for cleaner bicubic resampling
  while (curW !== targetW || curH !== targetH) {
    const stepUpW = targetW > curW ? Math.min(targetW, Math.round(curW * 1.75)) : Math.max(targetW, Math.round(curW * 0.6));
    const stepUpH = targetH > curH ? Math.min(targetH, Math.round(curH * 1.75)) : Math.max(targetH, Math.round(curH * 0.6));

    const nextW = Math.abs(targetW - stepUpW) <= 4 ? targetW : stepUpW;
    const nextH = Math.abs(targetH - stepUpH) <= 4 ? targetH : stepUpH;

    const nextCanvas = document.createElement('canvas');
    nextCanvas.width = nextW;
    nextCanvas.height = nextH;
    const nextCtx = nextCanvas.getContext('2d');
    if (!nextCtx) break;
    nextCtx.imageSmoothingEnabled = true;
    nextCtx.imageSmoothingQuality = 'high';
    nextCtx.drawImage(currentCanvas, 0, 0, nextW, nextH);

    currentCanvas = nextCanvas;
    curW = nextW;
    curH = nextH;
  }

  return currentCanvas;
}

function applyUnsharpMask(canvas: HTMLCanvasElement, amount: number): void {
  if (amount <= 0.01) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  // Guard huge canvases from blocking UI thread too long
  if (w * h > MAX_CANVAS_PIXELS) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const src = imgData.data;
  const out = new Uint8ClampedArray(src.length);

  // 3x3 sharpening kernel strength scaled gently (0..1 -> k in 0..0.45)
  const k = Math.min(0.45, Math.max(0, amount * 0.45));
  const center = 1 + 4 * k;
  const rowStride = w * 4;

  for (let y = 0; y < h; y++) {
    const yUp = y > 0 ? y - 1 : 0;
    const yDown = y < h - 1 ? y + 1 : h - 1;

    for (let x = 0; x < w; x++) {
      const idx = y * rowStride + x * 4;
      const xLeft = x > 0 ? x - 1 : 0;
      const xRight = x < w - 1 ? x + 1 : w - 1;

      const idxUp = yUp * rowStride + x * 4;
      const idxDown = yDown * rowStride + x * 4;
      const idxLeft = y * rowStride + xLeft * 4;
      const idxRight = y * rowStride + xRight * 4;

      for (let c = 0; c < 3; c++) {
        const val =
          src[idx + c] * center -
          (src[idxUp + c] + src[idxDown + c] + src[idxLeft + c] + src[idxRight + c]) * k;
        out[idx + c] = val < 0 ? 0 : val > 255 ? 255 : val;
      }
      out[idx + 3] = src[idx + 3];
    }
  }

  imgData.data.set(out);
  ctx.putImageData(imgData, 0, 0);
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
}

function getMimeForFormat(format: EnhanceOutputFormat): { mimeType: string; extension: string } {
  if (format === 'png') return { mimeType: 'image/png', extension: 'png' };
  if (format === 'jpeg') return { mimeType: 'image/jpeg', extension: 'jpg' };
  return { mimeType: 'image/webp', extension: 'webp' };
}

export async function processImageForUpload(
  file: File,
  options: ProcessImageOptions
): Promise<ProcessedImageResult> {
  const originalExt = getExtensionFromFilename(file.name);
  const isVectorOrAnimated =
    originalExt === 'svg' ||
    originalExt === 'gif' ||
    file.type === 'image/svg+xml' ||
    file.type === 'image/gif';

  const objectUrl = URL.createObjectURL(file);
  try {
    let width = 0;
    let height = 0;
    let imgEl: HTMLImageElement | null = null;

    try {
      const loaded = await loadImageDimensions(objectUrl);
      width = loaded.width;
      height = loaded.height;
      imgEl = loaded.img;
    } catch {
      // Fallback if SVG or non-standard image fails natural dimensions decode
    }

    if (options.mode === 'original' || isVectorOrAnimated || !imgEl || width <= 0 || height <= 0) {
      const base64 = await fileToBase64(file);
      return {
        base64,
        mimeType: file.type || `image/${originalExt}`,
        extension: originalExt,
        sizeBytes: file.size,
        width,
        height,
      };
    }

    if (options.mode === 'optimize-webp') {
      const canvas = renderSteppedCanvas(imgEl, width, height, width, height);
      const webpBlob = await canvasToBlob(canvas, 'image/webp', Math.min(1, Math.max(0.4, options.quality)));
      if (webpBlob) {
        const base64 = await fileToBase64(webpBlob);
        return {
          base64,
          mimeType: 'image/webp',
          extension: 'webp',
          sizeBytes: webpBlob.size,
          width,
          height,
        };
      }
    }

    // Mode: enhance-upscale
    const format = options.outputFormat ?? 'png';
    const { mimeType, extension } = getMimeForFormat(format);
    const sharpen = options.sharpenAmount ?? 0.35;
    const requestedScale = Math.min(6, Math.max(1, options.scaleFactor ?? 2));
    const targetBytes = options.targetSizeBytes && options.targetSizeBytes > 0 ? options.targetSizeBytes : null;

    let initialDims = clampDimensions(width * requestedScale, height * requestedScale);

    // If a large target size is specified (e.g., 5 MB or 20 MB), start with an appropriate resolution bump
    if (targetBytes && targetBytes > file.size * 2) {
      const estPixelsNeeded = format === 'png' ? targetBytes * 0.75 : targetBytes * 2.4;
      const neededScale = Math.sqrt(estPixelsNeeded / (width * height));
      const smartScale = Math.max(requestedScale, Math.min(6, neededScale));
      initialDims = clampDimensions(width * smartScale, height * smartScale);
    }

    let canvas = renderSteppedCanvas(imgEl, width, height, initialDims.width, initialDims.height);
    applyUnsharpMask(canvas, sharpen);

    let bestBlob = await canvasToBlob(canvas, mimeType, format === 'png' ? undefined : Math.min(1, Math.max(0.5, options.quality)));
    let finalWidth = canvas.width;
    let finalHeight = canvas.height;

    if (bestBlob && targetBytes) {
      // Case A: Blob is smaller than target -> try stepping resolution higher (up to browser canvas ceiling)
      if (bestBlob.size < targetBytes * 0.92 && (finalWidth < MAX_CANVAS_EDGE && finalHeight < MAX_CANVAS_EDGE)) {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (!bestBlob || bestBlob.size >= targetBytes * 0.95) break;
          const growthRatio = Math.min(1.6, Math.sqrt(targetBytes / Math.max(bestBlob.size, 1)));
          if (growthRatio <= 1.05) break;

          const nextDims = clampDimensions(finalWidth * growthRatio, finalHeight * growthRatio);
          if (nextDims.width === finalWidth && nextDims.height === finalHeight) break;

          canvas = renderSteppedCanvas(imgEl, width, height, nextDims.width, nextDims.height);
          applyUnsharpMask(canvas, sharpen);
          const candidate = await canvasToBlob(canvas, mimeType, format === 'png' ? undefined : 1.0);
          if (candidate) {
            bestBlob = candidate;
            finalWidth = canvas.width;
            finalHeight = canvas.height;
          }
        }
      }

      // Case B: Blob exceeds target -> binary-search quality (for lossy formats) or scale down gently
      if (bestBlob && bestBlob.size > targetBytes * 1.03) {
        if (format !== 'png') {
          let low = 0.25;
          let high = 1.0;
          for (let i = 0; i < 6; i++) {
            const mid = (low + high) / 2;
            const probe = await canvasToBlob(canvas, mimeType, mid);
            if (!probe) break;
            if (probe.size > targetBytes) {
              high = mid;
            } else {
              low = mid;
              bestBlob = probe;
            }
          }
        }

        // If still larger than target (e.g., PNG or lowest lossy quality), step resolution down until under target
        for (let step = 0; step < 5; step++) {
          if (!bestBlob || bestBlob.size <= targetBytes * 1.02) break;
          const shrinkRatio = Math.max(0.5, Math.min(0.9, Math.sqrt(targetBytes / bestBlob.size)));
          const nextDims = clampDimensions(finalWidth * shrinkRatio, finalHeight * shrinkRatio);
          if (nextDims.width >= finalWidth || nextDims.width < 64) break;
          canvas = renderSteppedCanvas(imgEl, width, height, nextDims.width, nextDims.height);
          applyUnsharpMask(canvas, sharpen * 0.5);
          const probe = await canvasToBlob(canvas, mimeType, format === 'png' ? undefined : 0.9);
          if (probe) {
            bestBlob = probe;
            finalWidth = canvas.width;
            finalHeight = canvas.height;
          }
        }
      }
    }

    if (bestBlob) {
      const base64 = await fileToBase64(bestBlob);
      return {
        base64,
        mimeType,
        extension,
        sizeBytes: bestBlob.size,
        width: finalWidth,
        height: finalHeight,
      };
    }

    const base64 = await fileToBase64(file);
    return {
      base64,
      mimeType: file.type || `image/${originalExt}`,
      extension: originalExt,
      sizeBytes: file.size,
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
