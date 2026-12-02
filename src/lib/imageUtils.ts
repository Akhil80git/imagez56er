export interface ProcessedImageResult {
  base64: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  width: number;
  height: number;
}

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

export async function processImageForUpload(
  file: File,
  options: { convertToWebp: boolean; quality: number }
): Promise<ProcessedImageResult> {
  const originalExt = getExtensionFromFilename(file.name);
  const canCanvasConvert =
    options.convertToWebp &&
    originalExt !== 'svg' &&
    originalExt !== 'gif' &&
    file.type !== 'image/svg+xml' &&
    file.type !== 'image/gif';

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

    if (canCanvasConvert && imgEl && width > 0 && height > 0) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(imgEl, 0, 0, width, height);
        const webpBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/webp', Math.min(1, Math.max(0.4, options.quality)))
        );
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
