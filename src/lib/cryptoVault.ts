const VAULT_STORAGE_KEY = 'gitcdn_encrypted_vault_v1';
const PREFS_STORAGE_KEY = 'gitcdn_repo_prefs_v1';
const PBKDF2_ITERATIONS = 210000;

export interface EncryptedVaultRecord {
  version: 1;
  algorithm: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  updatedAt: string;
  tokenHint: string;
}

export interface RepoPreferences {
  owner: string;
  repo: string;
  branch: string;
  copyrightHolder: string;
  recentFolders: string[];
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  if (!window.crypto?.subtle) {
    throw new Error('Web Crypto API is unavailable in this browser context. Please use HTTPS or localhost.');
  }

  const encoder = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function createTokenHint(token: string): string {
  const trimmed = token.trim();
  if (trimmed.length <= 10) {
    return '••••';
  }
  return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
}

export async function saveEncryptedToken(token: string, passphrase: string): Promise<EncryptedVaultRecord> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('GitHub token cannot be empty.');
  }
  if (passphrase.length < 4) {
    throw new Error('Vault passphrase must be at least 4 characters long.');
  }

  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);

  const encoder = new TextEncoder();
  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoder.encode(cleanToken)
  );

  const record: EncryptedVaultRecord = {
    version: 1,
    algorithm: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    updatedAt: new Date().toISOString(),
    tokenHint: createTokenHint(cleanToken),
  };

  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(record));
  return record;
}

export async function unlockEncryptedToken(passphrase: string): Promise<string> {
  const record = getVaultMetadata();
  if (!record) {
    throw new Error('No encrypted token found in local storage.');
  }

  const salt = base64ToBytes(record.salt);
  const iv = base64ToBytes(record.iv);
  const ciphertext = base64ToBytes(record.ciphertext);

  const key = await deriveAesKey(passphrase, salt);

  try {
    const decryptedBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    const decoder = new TextDecoder();
    return decoder.decode(decryptedBuffer);
  } catch {
    throw new Error('Incorrect vault passphrase. Unable to decrypt token.');
  }
}

export function getVaultMetadata(): EncryptedVaultRecord | null {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EncryptedVaultRecord;
    if (parsed && parsed.version === 1 && parsed.ciphertext && parsed.salt && parsed.iv) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearEncryptedVault(): void {
  localStorage.removeItem(VAULT_STORAGE_KEY);
}

export function saveRepoPreferences(prefs: RepoPreferences): void {
  localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
}

export function loadRepoPreferences(): RepoPreferences {
  const defaults: RepoPreferences = {
    owner: '',
    repo: '',
    branch: 'main',
    copyrightHolder: '',
    recentFolders: ['shirt', 'pant', 'gift'],
  };

  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<RepoPreferences>;
    return {
      owner: typeof parsed.owner === 'string' ? parsed.owner : '',
      repo: typeof parsed.repo === 'string' ? parsed.repo : '',
      branch: typeof parsed.branch === 'string' && parsed.branch ? parsed.branch : 'main',
      copyrightHolder: typeof parsed.copyrightHolder === 'string' ? parsed.copyrightHolder : '',
      recentFolders: Array.isArray(parsed.recentFolders) && parsed.recentFolders.length > 0
        ? parsed.recentFolders.filter((item): item is string => typeof item === 'string')
        : defaults.recentFolders,
    };
  } catch {
    return defaults;
  }
}
