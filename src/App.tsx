import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FolderGit2,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Menu,
  Moon,
  Scale,
  Sun,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  clearEncryptedVault,
  getVaultMetadata,
  loadRepoPreferences,
  saveEncryptedToken,
  saveRepoPreferences,
  unlockEncryptedToken,
  type EncryptedVaultRecord,
  type RepoPreferences,
} from './lib/cryptoVault';
import {
  checkMitLicense,
  commitMitLicense,
  createPublicMitRepository,
  deleteImageFromGitHub,
  listRepoImages,
  listUserRepositories,
  verifyGitHubToken,
  type GitHubRepo,
  type GitHubUser,
  type MitLicenseStatus,
  type RepoImageItem,
} from './lib/githubApi';
import { TokenVaultView } from './components/TokenVaultView';
import { RepoLicenseView } from './components/RepoLicenseView';
import { BulkUploaderView } from './components/BulkUploaderView';
import { AssetLibraryView } from './components/AssetLibraryView';

type ActiveTab = 'upload' | 'library' | 'repo' | 'vault';

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gitcdn_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [vaultMeta, setVaultMeta] = useState<EncryptedVaultRecord | null>(() => getVaultMetadata());
  const [token, setToken] = useState<string | null>(null);
  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const [prefs, setPrefs] = useState<RepoPreferences>(() => loadRepoPreferences());
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [isLoadingRepos, setIsLoadingRepos] = useState(false);

  const [mitStatus, setMitStatus] = useState<MitLicenseStatus | null>(null);
  const [isCheckingMit, setIsCheckingMit] = useState(false);

  const [images, setImages] = useState<RepoImageItem[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [isLoadingImages, setIsLoadingImages] = useState(false);
  const [imagesError, setImagesError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('vault');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('gitcdn_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage quota errors
    }
  }, [darkMode]);

  const updatePrefs = useCallback((updater: (prev: RepoPreferences) => RepoPreferences) => {
    setPrefs((prev) => {
      const next = updater(prev);
      saveRepoPreferences(next);
      return next;
    });
  }, []);

  const syncRepoData = useCallback(
    async (activeToken: string, owner: string, repo: string, branch: string) => {
      if (!owner || !repo) {
        setImages([]);
        setFolders([]);
        setMitStatus(null);
        return;
      }

      setIsCheckingMit(true);
      setIsLoadingImages(true);
      setImagesError(null);

      try {
        const [licenseRes, treeRes] = await Promise.all([
          checkMitLicense(activeToken, owner, repo, branch),
          listRepoImages(activeToken, owner, repo, branch),
        ]);
        setMitStatus(licenseRes);
        setImages(treeRes.images);
        setFolders(treeRes.folders);
      } catch (err) {
        setImagesError(err instanceof Error ? err.message : 'Unable to fetch repository contents.');
      } finally {
        setIsCheckingMit(false);
        setIsLoadingImages(false);
      }
    },
    []
  );

  const initializeSession = useCallback(
    async (plainToken: string) => {
      setIsVerifying(true);
      setAuthError(null);
      try {
        const user = await verifyGitHubToken(plainToken);
        setToken(plainToken);
        setGithubUser(user);

        setIsLoadingRepos(true);
        const userRepos = await listUserRepositories(plainToken);
        setRepos(userRepos);
        setIsLoadingRepos(false);

        const currentPrefs = loadRepoPreferences();
        let targetOwner = currentPrefs.owner;
        let targetRepo = currentPrefs.repo;
        let targetBranch = currentPrefs.branch;

        const matchingExisting = userRepos.find(
          (r) =>
            r.owner.login.toLowerCase() === targetOwner.toLowerCase() &&
            r.name.toLowerCase() === targetRepo.toLowerCase()
        );

        if (!matchingExisting) {
          const firstPublic = userRepos.find((r) => !r.private) ?? userRepos[0];
          if (firstPublic) {
            targetOwner = firstPublic.owner.login;
            targetRepo = firstPublic.name;
            targetBranch = firstPublic.default_branch;
          } else {
            targetOwner = '';
            targetRepo = '';
            targetBranch = 'main';
          }
        }

        const nextPrefs: RepoPreferences = {
          ...currentPrefs,
          owner: targetOwner,
          repo: targetRepo,
          branch: targetBranch,
          copyrightHolder: currentPrefs.copyrightHolder || user.name || user.login,
        };
        setPrefs(nextPrefs);
        saveRepoPreferences(nextPrefs);

        if (targetOwner && targetRepo) {
          await syncRepoData(plainToken, targetOwner, targetRepo, targetBranch);
          setActiveTab('upload');
        } else {
          setActiveTab('repo');
        }
      } catch (err) {
        setToken(null);
        setGithubUser(null);
        setAuthError(err instanceof Error ? err.message : 'GitHub token verification failed.');
        throw err;
      } finally {
        setIsVerifying(false);
        setIsLoadingRepos(false);
      }
    },
    [syncRepoData]
  );

  const handleSaveAndUnlock = async (plainToken: string, passphrase: string) => {
    setIsVerifying(true);
    setAuthError(null);
    try {
      // Verify token with GitHub first before saving encrypted vault
      await verifyGitHubToken(plainToken);
      const record = await saveEncryptedToken(plainToken, passphrase);
      setVaultMeta(record);
      await initializeSession(plainToken);
    } catch (err) {
      setIsVerifying(false);
      throw err;
    }
  };

  const handleUnlockExisting = async (passphrase: string) => {
    setIsVerifying(true);
    setAuthError(null);
    try {
      const decryptedToken = await unlockEncryptedToken(passphrase);
      await initializeSession(decryptedToken);
    } catch (err) {
      setIsVerifying(false);
      throw err;
    }
  };

  const handleLockVault = () => {
    setToken(null);
    setGithubUser(null);
    setRepos([]);
    setImages([]);
    setFolders([]);
    setMitStatus(null);
    setAuthError(null);
    setActiveTab('vault');
  };

  const handleWipeVault = () => {
    clearEncryptedVault();
    setVaultMeta(null);
    handleLockVault();
  };

  const handleRefreshRepos = async () => {
    if (!token) return;
    setIsLoadingRepos(true);
    try {
      const userRepos = await listUserRepositories(token);
      setRepos(userRepos);
    } finally {
      setIsLoadingRepos(false);
    }
  };

  const handleSelectRepo = (owner: string, repo: string, branch: string) => {
    updatePrefs((prev) => ({ ...prev, owner, repo, branch }));
    if (token) {
      void syncRepoData(token, owner, repo, branch);
    }
  };

  const handleCreatePublicRepo = async (name: string, description: string) => {
    if (!token) return;
    const created = await createPublicMitRepository(token, name, description);
    setRepos((prev) => [created, ...prev]);
    updatePrefs((prev) => ({
      ...prev,
      owner: created.owner.login,
      repo: created.name,
      branch: created.default_branch || 'main',
    }));
    // Wait briefly for GitHub's auto_init branch creation to settle
    await new Promise((r) => setTimeout(r, 900));
    await syncRepoData(token, created.owner.login, created.name, created.default_branch || 'main');
  };

  const handleCommitMitLicense = async (holder: string) => {
    if (!token || !prefs.owner || !prefs.repo) return;
    updatePrefs((prev) => ({ ...prev, copyrightHolder: holder }));
    await commitMitLicense(
      token,
      prefs.owner,
      prefs.repo,
      prefs.branch,
      holder,
      mitStatus?.fileName === 'LICENSE' ? mitStatus.sha : null
    );
    const updated = await checkMitLicense(token, prefs.owner, prefs.repo, prefs.branch);
    setMitStatus(updated);
  };

  const handleUploadComplete = (uploadedFolder: string) => {
    updatePrefs((prev) => ({
      ...prev,
      recentFolders: Array.from(new Set([uploadedFolder, ...prev.recentFolders])).slice(0, 10),
    }));
    if (token && prefs.owner && prefs.repo) {
      void syncRepoData(token, prefs.owner, prefs.repo, prefs.branch);
    }
  };

  const handleDeleteImage = async (item: RepoImageItem) => {
    if (!token || !prefs.owner || !prefs.repo) return;
    await deleteImageFromGitHub({
      token,
      owner: prefs.owner,
      repo: prefs.repo,
      branch: prefs.branch,
      fullPath: item.path,
      sha: item.sha,
    });
    setImages((prev) => prev.filter((img) => img.path !== item.path));
  };

  const existingImageCountsByFolder = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const img of images) {
      counts[img.folder] = (counts[img.folder] ?? 0) + 1;
    }
    return counts;
  }, [images]);

  const isUnlocked = Boolean(token && githubUser);

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    disabled?: boolean;
    count?: number;
  }> = [
    { id: 'upload', label: 'Upload Images', icon: UploadCloud, disabled: !isUnlocked },
    {
      id: 'library',
      label: 'CDN Library',
      icon: ImageIcon,
      disabled: !isUnlocked,
      count: isUnlocked ? images.length : undefined,
    },
    { id: 'repo', label: 'Repo & MIT', icon: FolderGit2, disabled: !isUnlocked },
    { id: 'vault', label: 'Token Vault', icon: KeyRound },
  ];

  const activePageTitle =
    activeTab === 'upload'
      ? 'Upload Images'
      : activeTab === 'library'
        ? 'CDN Library'
        : activeTab === 'repo'
          ? 'Repository & MIT License'
          : 'Encrypted Token Vault';

  const navigateTo = (tab: ActiveTab) => {
    if (!isUnlocked && tab !== 'vault') return;
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0 dark:border-slate-800 dark:bg-slate-900 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
          <button
            type="button"
            onClick={() => navigateTo(isUnlocked ? 'upload' : 'vault')}
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-slate-100"
          >
            GitCDN Studio
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={item.disabled}
                onClick={() => navigateTo(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white dark:bg-blue-600'
                    : item.disabled
                      ? 'cursor-not-allowed text-slate-400 dark:text-slate-600'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      isActive ? 'text-slate-300 dark:text-blue-100' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Bottom Connection Summary */}
        <div className="border-t border-slate-200 p-4 space-y-3 dark:border-slate-800">
          {isUnlocked && prefs.owner && prefs.repo ? (
            <div className="space-y-2 text-xs">
              <div className="text-slate-500 dark:text-slate-400">Active Target</div>
              <button
                type="button"
                onClick={() => navigateTo('repo')}
                className="block w-full text-left font-mono font-medium text-slate-900 truncate hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
              >
                {prefs.owner}/{prefs.repo}
              </button>
              <div className="flex items-center gap-1.5">
                <Scale
                  className={`h-3.5 w-3.5 shrink-0 ${
                    mitStatus?.isMit ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <span
                  className={
                    mitStatus?.isMit
                      ? 'font-medium text-emerald-700 dark:text-emerald-400'
                      : 'font-medium text-amber-700 dark:text-amber-400'
                  }
                >
                  {mitStatus?.isMit ? 'MIT License Active' : 'MIT License Missing'}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>{vaultMeta ? 'Vault locked in storage' : 'No token configured'}</span>
            </div>
          )}

          {isUnlocked && (
            <button
              type="button"
              onClick={handleLockVault}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Lock className="h-3.5 w-3.5" />
              Lock Vault
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-400 sm:inline">
                {prefs.owner && prefs.repo && isUnlocked ? `${prefs.owner}/${prefs.repo}` : 'Workspace'}
              </span>
              <span className="hidden text-slate-300 sm:inline dark:text-slate-700">/</span>
              <h1 className="font-semibold text-slate-900 truncate dark:text-slate-100">
                {activePageTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {isUnlocked ? (
              <button
                type="button"
                onClick={() => navigateTo(activeTab === 'upload' ? 'library' : 'upload')}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {activeTab === 'upload' ? (
                  <>
                    <ImageIcon className="h-3.5 w-3.5" />
                    Browse CDN
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-3.5 w-3.5" />
                    Upload Images
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigateTo('vault')}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 dark:bg-blue-600"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {vaultMeta ? 'Unlock Vault' : 'Connect Token'}
              </button>
            )}
          </div>
        </header>

        {/* Viewport Body */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-6xl">
            {activeTab === 'vault' && (
              <TokenVaultView
                vaultMeta={vaultMeta}
                isUnlocked={isUnlocked}
                githubUser={githubUser}
                authError={authError}
                isVerifying={isVerifying}
                onSaveAndUnlock={handleSaveAndUnlock}
                onUnlockExisting={handleUnlockExisting}
                onLockVault={handleLockVault}
                onWipeVault={handleWipeVault}
              />
            )}

            {activeTab === 'repo' && isUnlocked && (
              <RepoLicenseView
                githubUser={githubUser}
                repos={repos}
                selectedOwner={prefs.owner}
                selectedRepo={prefs.repo}
                selectedBranch={prefs.branch}
                copyrightHolder={prefs.copyrightHolder}
                mitStatus={mitStatus}
                isLoadingRepos={isLoadingRepos}
                isCheckingMit={isCheckingMit}
                onRefreshRepos={handleRefreshRepos}
                onSelectRepo={handleSelectRepo}
                onCreatePublicRepo={handleCreatePublicRepo}
                onCommitMitLicense={handleCommitMitLicense}
                onUpdateCopyrightHolder={(holder) =>
                  updatePrefs((prev) => ({ ...prev, copyrightHolder: holder }))
                }
              />
            )}

            {activeTab === 'upload' && isUnlocked && token && (
              <BulkUploaderView
                token={token}
                owner={prefs.owner}
                repo={prefs.repo}
                branch={prefs.branch}
                canPush={
                  repos.find(
                    (r) =>
                      r.owner.login.toLowerCase() === prefs.owner.toLowerCase() &&
                      r.name.toLowerCase() === prefs.repo.toLowerCase()
                  )?.permissions?.push ?? true
                }
                existingFolders={folders}
                recentFolders={prefs.recentFolders}
                existingImageCountsByFolder={existingImageCountsByFolder}
                onUploadComplete={handleUploadComplete}
                onNavigateRepo={() => navigateTo('repo')}
                onNavigateVault={() => navigateTo('vault')}
              />
            )}

            {activeTab === 'library' && isUnlocked && (
              <AssetLibraryView
                owner={prefs.owner}
                repo={prefs.repo}
                branch={prefs.branch}
                images={images}
                folders={folders}
                isLoading={isLoadingImages}
                error={imagesError}
                onRefresh={async () => {
                  if (token && prefs.owner && prefs.repo) {
                    await syncRepoData(token, prefs.owner, prefs.repo, prefs.branch);
                  }
                }}
                onDeleteImage={handleDeleteImage}
                onNavigateUpload={() => navigateTo('upload')}
                onNavigateRepo={() => navigateTo('repo')}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
