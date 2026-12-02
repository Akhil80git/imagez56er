import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  Unlock,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';
import type { EncryptedVaultRecord } from '../lib/cryptoVault';
import type { GitHubUser } from '../lib/githubApi';

interface TokenVaultViewProps {
  vaultMeta: EncryptedVaultRecord | null;
  isUnlocked: boolean;
  githubUser: GitHubUser | null;
  authError: string | null;
  isVerifying: boolean;
  onSaveAndUnlock: (token: string, passphrase: string) => Promise<void>;
  onUnlockExisting: (passphrase: string) => Promise<void>;
  onLockVault: () => void;
  onWipeVault: () => void;
}

export const TokenVaultView: React.FC<TokenVaultViewProps> = ({
  vaultMeta,
  isUnlocked,
  githubUser,
  authError,
  isVerifying,
  onSaveAndUnlock,
  onUnlockExisting,
  onLockVault,
  onWipeVault,
}) => {
  const [tokenInput, setTokenInput] = useState('');
  const [passphraseInput, setPassphraseInput] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [showReplaceForm, setShowReplaceForm] = useState(false);
  const [showPatGuide, setShowPatGuide] = useState(false);

  const handleCreateOrUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const cleanToken = tokenInput.trim();
    if (!cleanToken) {
      setLocalError('Please paste your GitHub Personal Access Token.');
      return;
    }
    if (passphraseInput.length < 4) {
      setLocalError('Passphrase must be at least 4 characters long.');
      return;
    }
    if (passphraseInput !== confirmPassphrase) {
      setLocalError('Passphrases do not match.');
      return;
    }

    try {
      await onSaveAndUnlock(cleanToken, passphraseInput);
      setTokenInput('');
      setPassphraseInput('');
      setConfirmPassphrase('');
      setShowReplaceForm(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to save encrypted token.');
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!unlockPassphrase) {
      setLocalError('Enter your vault passphrase to unlock.');
      return;
    }

    try {
      await onUnlockExisting(unlockPassphrase);
      setUnlockPassphrase('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to unlock vault.');
    }
  };

  const displayError = localError || authError;

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Encrypted Token Vault
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Your GitHub token is encrypted locally with AES-256-GCM and a PBKDF2-SHA256 derived key before being saved to browser storage. Plaintext tokens are never written to disk.
        </p>
      </div>

      {displayError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{displayError}</span>
        </div>
      )}

      {/* Unlocked State */}
      {isUnlocked && githubUser && !showReplaceForm && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-5 dark:border-slate-800">
            <div className="flex items-center gap-4">
              <img
                src={githubUser.avatar_url}
                alt={githubUser.login}
                referrerPolicy="no-referrer"
                className="h-12 w-12 rounded-full border border-slate-200 object-cover dark:border-slate-700"
              />
              <div>
                <div className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
                  <span>{githubUser.name || githubUser.login}</span>
                  <span className="text-xs font-normal text-slate-400">·</span>
                  <a
                    href={githubUser.html_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    @{githubUser.login}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Vault Unlocked in Memory
                  </span>
                  {vaultMeta && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{vaultMeta.tokenHint}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {githubUser.tokenKind === 'fine-grained'
                          ? 'Fine-grained PAT'
                          : githubUser.tokenKind === 'classic'
                            ? 'Classic PAT'
                            : 'AES-256-GCM'}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onLockVault}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Lock className="h-3.5 w-3.5" />
                Lock Vault
              </button>
              <button
                type="button"
                onClick={() => setShowReplaceForm(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <KeyRound className="h-3.5 w-3.5" />
                Update Token
              </button>
            </div>
          </div>

          {githubUser.tokenKind === 'classic' &&
            !githubUser.oauthScopes?.includes('repo') &&
            !githubUser.oauthScopes?.includes('public_repo') && (
              <div className="flex items-start gap-2.5 border-b border-amber-200 bg-amber-50 px-6 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  This Classic PAT does not have <code className="font-mono">public_repo</code> or <code className="font-mono">repo</code> scope, so uploads will be rejected. Click <strong>Update Token</strong> to save a token with write access.
                </span>
              </div>
            )}

          <div className="grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-slate-800">
            <div className="px-6 py-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Encryption Cipher</div>
              <div className="mt-1 font-mono text-sm font-medium text-slate-900 dark:text-slate-100">
                AES-256-GCM
              </div>
            </div>
            <div className="px-6 py-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Key Derivation</div>
              <div className="mt-1 font-mono text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">
                PBKDF2 · 210,000 iter
              </div>
            </div>
            <div className="px-6 py-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">API Transport</div>
              <div className="mt-1 font-mono text-sm font-medium text-slate-900 dark:text-slate-100">
                Direct Browser → GitHub
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 dark:border-slate-800">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Need to remove credentials from this browser?
            </span>
            {!confirmWipe ? (
              <button
                type="button"
                onClick={() => setConfirmWipe(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Stored Vault
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-xs text-red-600 dark:text-red-400">Delete encrypted vault?</span>
                <button
                  type="button"
                  onClick={() => {
                    onWipeVault();
                    setConfirmWipe(false);
                  }}
                  className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700"
                >
                  Confirm Wipe
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmWipe(false)}
                  className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Locked State (Vault exists in localStorage, needs passphrase) */}
      {!isUnlocked && vaultMeta && !showReplaceForm && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-5 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Unlock Saved GitHub Token
                </h3>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono">{vaultMeta.tokenHint}</span>
                  <span aria-hidden="true">·</span>
                  <span>Encrypted {new Date(vaultMeta.updatedAt).toLocaleDateString()}</span>
                </div>
              </div>
            </div>
          </div>

          <form onSubmit={handleUnlock} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="unlock-passphrase"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Vault Passphrase
              </label>
              <input
                id="unlock-passphrase"
                type="password"
                value={unlockPassphrase}
                onChange={(e) => setUnlockPassphrase(e.target.value)}
                placeholder="Enter your vault passphrase to decrypt"
                autoComplete="current-password"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setShowReplaceForm(true)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  Use a different token
                </button>
                {!confirmWipe ? (
                  <button
                    type="button"
                    onClick={() => setConfirmWipe(true)}
                    className="text-xs font-medium text-red-600 hover:text-red-700 dark:text-red-400"
                  >
                    Forgot passphrase? Wipe vault
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onWipeVault();
                        setConfirmWipe(false);
                      }}
                      className="rounded bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700"
                    >
                      Confirm Wipe
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmWipe(false)}
                      className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={isVerifying}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Unlock className="h-4 w-4" />
                {isVerifying ? 'Decrypting & Verifying...' : 'Unlock Vault'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Setup / Replace Token Form */}
      {(!vaultMeta || showReplaceForm) && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {vaultMeta ? 'Replace Stored GitHub Token' : 'Connect GitHub Personal Access Token'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Encrypted in your browser using a passphrase only you know.
                </p>
              </div>
            </div>
            {showReplaceForm && (
              <button
                type="button"
                onClick={() => {
                  setShowReplaceForm(false);
                  setLocalError(null);
                }}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              >
                Cancel
              </button>
            )}
          </div>

          <form onSubmit={handleCreateOrUpdate} className="mt-5 space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="github-pat"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  GitHub Personal Access Token (PAT)
                </label>
                <button
                  type="button"
                  onClick={() => setShowPatGuide((prev) => !prev)}
                  className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  {showPatGuide ? 'Hide token instructions' : 'How to create a token?'}
                </button>
              </div>
              <div className="relative mt-1.5">
                <input
                  id="github-pat"
                  type={showToken ? 'text' : 'password'}
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="ghp_... or github_pat_..."
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pr-10 pl-3.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((prev) => !prev)}
                  aria-label={showToken ? 'Hide token' : 'Show token'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {showPatGuide && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-2 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Required GitHub Token Permissions (to allow uploads)
                </div>
                <ol className="list-decimal space-y-1.5 pl-4">
                  <li>
                    Open{' '}
                    <a
                      href="https://github.com/settings/tokens?type=beta"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      GitHub Fine-grained Tokens
                    </a>
                    , and under <strong>Repository access</strong> choose <strong>All repositories</strong> or <strong>Only select repositories</strong> (do <em>not</em> select &ldquo;Public Repositories (read-only)&rdquo;, because that blocks uploads).
                  </li>
                  <li>
                    Expand <strong>Repository permissions</strong> and set <strong>Contents</strong> to <strong>Read and write</strong> (Metadata stays Read-only).
                  </li>
                  <li>
                    Alternatively, you can use a{' '}
                    <a
                      href="https://github.com/settings/tokens/new?scopes=public_repo"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Classic Token
                    </a>{' '}
                    with the <code className="font-mono">public_repo</code> (or <code className="font-mono">repo</code>) scope checked.
                  </li>
                </ol>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="vault-passphrase"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Create Vault Passphrase
                </label>
                <input
                  id="vault-passphrase"
                  type="password"
                  value={passphraseInput}
                  onChange={(e) => setPassphraseInput(e.target.value)}
                  placeholder="Min 4 characters"
                  autoComplete="new-password"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="confirm-passphrase"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Confirm Passphrase
                </label>
                <input
                  id="confirm-passphrase"
                  type="password"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Re-enter passphrase"
                  autoComplete="new-password"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your passphrase is never stored anywhere. Remember it to unlock on future visits.
              </p>
              <button
                type="submit"
                disabled={isVerifying}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <ShieldCheck className="h-4 w-4" />
                {isVerifying ? 'Encrypting & Connecting...' : 'Encrypt & Save Token'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
