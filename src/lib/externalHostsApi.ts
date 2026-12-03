export type ExternalProviderId = 'imgbb' | 'imagekit' | 'cloudinary';

export interface ExternalUploadRecord {
  id: string;
  provider: ExternalProviderId;
  name: string;
  folder: string;
  url: string;
  thumbnailUrl?: string;
  deleteUrl?: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  uploadedAt: string;
}

const HISTORY_STORAGE_KEY = 'gitcdn_external_history_v1';

export function loadExternalUploadHistory(): ExternalUploadRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ExternalUploadRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveExternalUploadHistory(records: ExternalUploadRecord[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(records.slice(0, 200)));
  } catch {
    // Ignore storage quota errors
  }
}

export async function uploadToImgBB(params: {
  apiKey: string;
  base64: string;
  name: string;
  expirationSeconds?: number;
}): Promise<{
  url: string;
  displayUrl: string;
  thumbUrl?: string;
  deleteUrl?: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}> {
  const form = new FormData();
  form.append('key', params.apiKey.trim());
  form.append('image', params.base64);
  if (params.name.trim()) {
    form.append('name', params.name.trim());
  }
  if (params.expirationSeconds && params.expirationSeconds >= 60) {
    form.append('expiration', String(Math.round(params.expirationSeconds)));
  }

  const res = await fetch('https://api.imgbb.com/1/upload', {
    method: 'POST',
    body: form,
  });

  const payload = (await res.json()) as {
    success?: boolean;
    error?: { message?: string };
    data?: {
      url?: string;
      display_url?: string;
      delete_url?: string;
      size?: number | string;
      width?: number | string;
      height?: number | string;
      thumb?: { url?: string };
    };
  };

  if (!res.ok || !payload.success || !payload.data?.url) {
    throw new Error(payload.error?.message || `ImgBB upload failed (${res.status})`);
  }

  return {
    url: payload.data.url,
    displayUrl: payload.data.display_url || payload.data.url,
    thumbUrl: payload.data.thumb?.url || payload.data.url,
    deleteUrl: payload.data.delete_url,
    sizeBytes: Number(payload.data.size) || 0,
    width: Number(payload.data.width) || undefined,
    height: Number(payload.data.height) || undefined,
  };
}

async function computeHmacSha1Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sigBuffer = await window.crypto.subtle.sign('HMAC', key, encoder.encode(message));
  const bytes = new Uint8Array(sigBuffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function uploadToImageKit(params: {
  publicKey: string;
  privateKey: string;
  base64: string;
  mimeType: string;
  fileName: string;
  folder?: string;
  useUniqueFileName?: boolean;
}): Promise<{
  url: string;
  thumbnailUrl?: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}> {
  const token =
    typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const expire = Math.floor(Date.now() / 1000) + 1800; // 30 minutes (< 1 hr required by ImageKit)
  const signature = await computeHmacSha1Hex(params.privateKey.trim(), `${token}${expire}`);

  const form = new FormData();
  form.append('file', `data:${params.mimeType};base64,${params.base64}`);
  form.append('fileName', params.fileName);
  form.append('publicKey', params.publicKey.trim());
  form.append('signature', signature);
  form.append('expire', String(expire));
  form.append('token', token);
  form.append('useUniqueFileName', params.useUniqueFileName ? 'true' : 'false');

  if (params.folder?.trim()) {
    const cleanFolder = params.folder.trim().replace(/^\/+/, '');
    if (cleanFolder) {
      form.append('folder', `/${cleanFolder}`);
    }
  }

  const res = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
    method: 'POST',
    body: form,
  });

  const payload = (await res.json()) as {
    url?: string;
    thumbnailUrl?: string;
    size?: number;
    width?: number;
    height?: number;
    message?: string;
    help?: string;
  };

  if (!res.ok || !payload.url) {
    throw new Error(payload.message || payload.help || `ImageKit upload failed (${res.status})`);
  }

  return {
    url: payload.url,
    thumbnailUrl: payload.thumbnailUrl || payload.url,
    sizeBytes: payload.size || 0,
    width: payload.width,
    height: payload.height,
  };
}

export async function uploadToCloudinary(params: {
  cloudName: string;
  uploadPreset: string;
  base64: string;
  mimeType: string;
  folder?: string;
  publicId?: string;
}): Promise<{
  url: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}> {
  const cleanCloud = params.cloudName.trim();
  const form = new FormData();
  form.append('file', `data:${params.mimeType};base64,${params.base64}`);
  form.append('upload_preset', params.uploadPreset.trim());

  if (params.folder?.trim()) {
    form.append('folder', params.folder.trim().replace(/^\/+|\/+$/g, ''));
  }
  if (params.publicId?.trim()) {
    form.append('public_id', params.publicId.trim());
  }

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cleanCloud)}/image/upload`,
    {
      method: 'POST',
      body: form,
    }
  );

  const payload = (await res.json()) as {
    secure_url?: string;
    url?: string;
    bytes?: number;
    width?: number;
    height?: number;
    error?: { message?: string };
  };

  const finalUrl = payload.secure_url || payload.url;
  if (!res.ok || !finalUrl) {
    throw new Error(payload.error?.message || `Cloudinary upload failed (${res.status})`);
  }

  return {
    url: finalUrl,
    sizeBytes: payload.bytes || 0,
    width: payload.width,
    height: payload.height,
  };
}
