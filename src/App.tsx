import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  FolderGit2,
  Image as ImageIcon,
  ImagePlus,
  KeyRound,
  Lock,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  Smartphone,
  Sparkles,
  Sun,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  clearEncryptedVault,
  clearHostsVault,
  getHostsVaultMetadata,
  getVaultMetadata,
  loadRepoPreferences,
  saveEncryptedHostCredentials,
  saveEncryptedToken,
  saveRepoPreferences,
  unlockEncryptedHostCredentials,
  unlockEncryptedToken,
  type EncryptedHostsVaultRecord,
  type EncryptedVaultRecord,
  type ExternalHostCredentials,
  type RepoPreferences,
} from './lib/cryptoVault';
import {
  loadExternalUploadHistory,
  saveExternalUploadHistory,
  type ExternalProviderId,
  type ExternalUploadRecord,
} from './lib/externalHostsApi';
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
import { ExternalHostView } from './components/ExternalHostView';
import { PageBuilderView } from './components/PageBuilderView';

type ActiveTab = 'upload' | 'library' | 'repo' | 'vault' | 'page' | ExternalProviderId;

const LiveQueryViewer: React.FC<{ ghRef: string; ghPath?: string }> = ({
  ghRef,
  ghPath = 'live-page/index.html',
}) => {
  const cacheKey = `gitcdn_live_cache:${ghRef}:${ghPath}`;
  const [bodyHtml, setBodyHtml] = useState<string>(() => {
    try {
      return sessionStorage.getItem(cacheKey) || '';
    } catch {
      return '';
    }
  });
  const [pageBg, setPageBg] = useState<string>('#ffffff');
  const [desktopMaxW, setDesktopMaxW] = useState<number>(390);

  useEffect(() => {
    let active = true;
    let lastSha = '';
    let lastHash = '';
    let lastFetchAt = 0;

    const applyHtml = (html: string) => {
      if (!active || !html) return;
      const hash = `${html.length}:${html.slice(0, 80)}:${html.slice(-80)}`;
      if (hash === lastHash) return;
      lastHash = hash;

      const bgMatch = html.match(/background:\s*([^;"}]+)/i);
      if (bgMatch?.[1]) setPageBg(bgMatch[1].trim());

      const wMatch = html.match(
        /@media\s*\(min-width:\s*640px\)\s*\{\s*\.gitcdn-mobile-canvas\s*\{\s*max-width:\s*(\d+)px/i
      );
      if (wMatch?.[1]) setDesktopMaxW(Number(wMatch[1]));

      const match = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      const inner = match ? match[1] : html;
      const nextBody = inner.includes('<img') ? inner : '';
      setBodyHtml(nextBody);
      try {
        if (nextBody) {
          sessionStorage.setItem(cacheKey, nextBody);
        } else {
          sessionStorage.removeItem(cacheKey);
        }
      } catch {
        // ignore storage errors
      }
    };

    const fetchOnce = async () => {
      if (!ghRef) return;
      const parts = ghRef.split('/');
      if (parts.length < 3) return;
      const owner = parts[0];
      const repo = parts[1];
      const branch = parts.slice(2).join('/');
      lastFetchAt = Date.now();

      try {
        const res = await fetch(
          `/api/gh-live?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&branch=${encodeURIComponent(branch)}&path=${encodeURIComponent(ghPath)}&lastSha=${encodeURIComponent(lastSha)}`,
          { cache: 'no-store' }
        );
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const json = (await res.json()) as {
            ok?: boolean;
            changed?: boolean;
            commitSha?: string;
            html?: string;
          };
          if (json.commitSha) lastSha = json.commitSha;
          if (json.changed && json.html) {
            applyHtml(json.html);
          }
          return;
        }
      } catch {
        // fallback below if /api/gh-live endpoint is unavailable
      }

      try {
        const cleanPath = ghPath
          .split('/')
          .filter(Boolean)
          .map((s) => encodeURIComponent(s))
          .join('/');
        const rawRes = await fetch(
          `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${cleanPath}`,
          { cache: 'no-store' }
        );
        if (rawRes.ok) {
          const html = await rawRes.text();
          applyHtml(html);
        }
      } catch {
        // ignore transient network error
      }
    };

    void fetchOnce();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastFetchAt < 20000) return;
      void fetchOnce();
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [ghRef, ghPath, cacheKey]);

  return (
    <div style={{ background: pageBg }} className="min-h-dvh w-full">
      <style>{`
        .gitcdn-mobile-canvas { width: 100% !important; max-width: 100% !important; margin: 0 auto !important; box-sizing: border-box !important; }
        @media (min-width: 640px) { .gitcdn-mobile-canvas { max-width: ${desktopMaxW}px !important; } }
        .gitcdn-view-mobile { display: block; width: 100%; }
        .gitcdn-view-desktop { display: none; width: 100%; }
        @media (min-width: 768px) {
          .gitcdn-view-mobile { display: none !important; }
          .gitcdn-view-desktop { display: block !important; }
        }
      `}</style>
      <div dangerouslySetInnerHTML={{ __html: bodyHtml }} />
    </div>
  );
};

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const pathMatch = window.location.pathname.match(/^\/live\/([a-zA-Z0-9_-]{2,64})\/?$/);
  const liveId = params.get('live') || pathMatch?.[1] || null;
  const ghRef = params.get('gh') ?? '';
  const ghPath = params.get('p') || 'live-page/index.html';

  if (liveId) {
    return <LiveQueryViewer ghRef={ghRef} ghPath={ghPath} />;
  }

  return <StudioWorkspace />;
}

function StudioWorkspace() {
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

  // Encrypted External Hosts Vault & Session State (passphrase stays strictly in memory)
  const [hostsVaultMeta, setHostsVaultMeta] = useState<EncryptedHostsVaultRecord | null>(() =>
    getHostsVaultMetadata()
  );
  const [hostCredentials, setHostCredentials] = useState<ExternalHostCredentials | null>(null);
  const [isHostsUnlocked, setIsHostsUnlocked] = useState(false);
  const [sessionPassphrase, setSessionPassphrase] = useState<string | null>(null);
  const [externalHistory, setExternalHistory] = useState<ExternalUploadRecord[]>(() =>
    loadExternalUploadHistory()
  );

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
  const [sidebarHidden, setSidebarHidden] = useState(false);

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
          setActiveTab((curr) =>
            curr === 'imgbb' ||
            curr === 'imagekit' ||
            curr === 'cloudinary' ||
            curr === 'page'
              ? curr
              : 'upload'
          );
        } else {
          setActiveTab((curr) =>
            curr === 'imgbb' ||
            curr === 'imagekit' ||
            curr === 'cloudinary' ||
            curr === 'page'
              ? curr
              : 'repo'
          );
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

  const tryAutoUnlockHosts = async (passphrase: string) => {
    if (!getHostsVaultMetadata()) return;
    try {
      const creds = await unlockEncryptedHostCredentials(passphrase);
      setHostCredentials(creds);
      setIsHostsUnlocked(true);
    } catch {
      // Different passphrase for hosts vault; user can unlock separately in host tab
    }
  };

  const handleSaveAndUnlock = async (plainToken: string, passphrase: string) => {
    setIsVerifying(true);
    setAuthError(null);
    try {
      await verifyGitHubToken(plainToken);
      const record = await saveEncryptedToken(plainToken, passphrase);
      setVaultMeta(record);
      setSessionPassphrase(passphrase);
      await initializeSession(plainToken);
      await tryAutoUnlockHosts(passphrase);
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
      setSessionPassphrase(passphrase);
      await initializeSession(decryptedToken);
      await tryAutoUnlockHosts(passphrase);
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
    setHostCredentials(null);
    setIsHostsUnlocked(false);
    setSessionPassphrase(null);
    setActiveTab('vault');
  };

  const handleWipeVault = () => {
    clearEncryptedVault();
    setVaultMeta(null);
    setToken(null);
    setGithubUser(null);
    setRepos([]);
    setImages([]);
    setFolders([]);
    setMitStatus(null);
    setAuthError(null);
    setActiveTab('vault');
  };

  const handleSaveHostCredentials = async (
    nextCreds: ExternalHostCredentials,
    passphraseOverride?: string
  ) => {
    const pass = passphraseOverride ?? sessionPassphrase;
    if (!pass) {
      throw new Error('Enter a vault passphrase to encrypt host API keys.');
    }
    const record = await saveEncryptedHostCredentials(nextCreds, pass);
    setHostsVaultMeta(record);
    setHostCredentials(nextCreds);
    setIsHostsUnlocked(true);
    setSessionPassphrase(pass);
  };

  const handleUnlockHosts = async (passphrase: string) => {
    const creds = await unlockEncryptedHostCredentials(passphrase);
    setHostCredentials(creds);
    setIsHostsUnlocked(true);
    setSessionPassphrase(passphrase);
  };

  const handleLockHosts = () => {
    setHostCredentials(null);
    setIsHostsUnlocked(false);
    setSessionPassphrase(null);
  };

  const handleClearHosts = () => {
    clearHostsVault();
    setHostsVaultMeta(null);
    setHostCredentials(null);
    setIsHostsUnlocked(false);
  };

  const handleAddExternalHistory = (records: ExternalUploadRecord[]) => {
    setExternalHistory((prev) => {
      const next = [...records, ...prev].slice(0, 200);
      saveExternalUploadHistory(next);
      return next;
    });
  };

  const handleDeleteExternalHistory = (id: string) => {
    setExternalHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveExternalUploadHistory(next);
      return next;
    });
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

  const externalCountsByProvider = useMemo(() => {
    const counts: Record<ExternalProviderId, number> = {
      imgbb: 0,
      imagekit: 0,
      cloudinary: 0,
    };
    for (const rec of externalHistory) {
      counts[rec.provider] = (counts[rec.provider] ?? 0) + 1;
    }
    return counts;
  }, [externalHistory]);

  const isUnlocked = Boolean(token && githubUser);

  type NavItem = {
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    disabled?: boolean;
    count?: number;
  };

  const githubNavItems: NavItem[] = [
    { id: 'upload', label: 'Upload Images', icon: UploadCloud, disabled: !isUnlocked },
    {
      id: 'library',
      label: 'CDN Library',
      icon: ImageIcon,
      disabled: !isUnlocked,
      count: isUnlocked ? images.length : undefined,
    },
    { id: 'repo', label: 'Repo & MIT', icon: FolderGit2, disabled: !isUnlocked },
  ];

  const externalHostNavItems: NavItem[] = [
    {
      id: 'imgbb',
      label: 'ImgBB Host',
      icon: ImagePlus,
      count: externalCountsByProvider.imgbb > 0 ? externalCountsByProvider.imgbb : undefined,
    },
    {
      id: 'imagekit',
      label: 'ImageKit CDN',
      icon: Sparkles,
      count: externalCountsByProvider.imagekit > 0 ? externalCountsByProvider.imagekit : undefined,
    },
    {
      id: 'cloudinary',
      label: 'Cloudinary CDN',
      icon: Cloud,
      count:
        externalCountsByProvider.cloudinary > 0 ? externalCountsByProvider.cloudinary : undefined,
    },
  ];

  const activePageTitle =
    activeTab === 'upload'
      ? 'Upload Images'
      : activeTab === 'library'
        ? 'CDN Library'
        : activeTab === 'repo'
          ? 'Repository & MIT License'
          : activeTab === 'page'
            ? 'Page'
            : activeTab === 'imgbb'
              ? 'ImgBB Direct Host'
              : activeTab === 'imagekit'
                ? 'ImageKit CDN'
                : activeTab === 'cloudinary'
                  ? 'Cloudinary CDN'
                  : 'Encrypted Token Vault';

  const isExternalTab =
    activeTab === 'imgbb' || activeTab === 'imagekit' || activeTab === 'cloudinary';

  const navigateTo = (tab: ActiveTab) => {
    const requiresGitHub = tab === 'upload' || tab === 'library' || tab === 'repo';
    if (!isUnlocked && requiresGitHub) return;
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const renderNavButton = (item: NavItem) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        disabled={item.disabled}
        onClick={() => navigateTo(item.id)}
        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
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
  };

  return (
    <div className="flex h-screen overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Fixed Vertical Navigation Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex h-full w-60 shrink-0 flex-col border-r border-slate-200 bg-white transition-all duration-200 lg:static dark:border-slate-800 dark:bg-slate-900 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        } ${sidebarHidden ? 'lg:hidden' : 'lg:translate-x-0'}`}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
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

        <nav className="flex-1 overflow-y-auto p-3 space-y-5">
          <div>
            <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              GitHub + jsDelivr
            </div>
            <div className="space-y-1">{githubNavItems.map(renderNavButton)}</div>
          </div>

          <div>
            <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Free Image Hosts
            </div>
            <div className="space-y-1">{externalHostNavItems.map(renderNavButton)}</div>
          </div>

          <div>
            <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Mobile Designer
            </div>
            <div className="space-y-1">
              {renderNavButton({
                id: 'page',
                label: 'Page',
                icon: Smartphone,
              })}
            </div>
          </div>

          <div>
            <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Security
            </div>
            <div className="space-y-1">
              {renderNavButton({ id: 'vault', label: 'Token Vault', icon: KeyRound })}
            </div>
          </div>
        </nav>

        {/* Sidebar Bottom Connection Summary */}
        <div className="shrink-0 border-t border-slate-200 p-4 space-y-3 dark:border-slate-800">
          {isUnlocked && prefs.owner && prefs.repo ? (
            <div className="space-y-2 text-xs">
              <div className="text-slate-500 dark:text-slate-400">Active GitHub Target</div>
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
              <span>{vaultMeta ? 'GitHub vault locked' : 'GitHub not connected'}</span>
            </div>
          )}

          {(isUnlocked || isHostsUnlocked) && (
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

      {/* Main Content Workspace (Scrolls Independently) */}
      <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar (hidden on desktop in Page Designer for full-height dual-mobile view) */}
        <header
          className={`${
            activeTab === 'page' ? 'flex h-11 lg:hidden' : 'flex h-14'
          } shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-5 dark:border-slate-800 dark:bg-slate-900`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarHidden((prev) => !prev)}
              aria-label={sidebarHidden ? 'Show sidebar' : 'Hide sidebar'}
              title={sidebarHidden ? 'Show sidebar' : 'Expand workspace'}
              className="hidden rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 lg:inline-flex dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {sidebarHidden ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>

            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-400 sm:inline">
                {isExternalTab
                  ? 'Free Image Hosts'
                  : activeTab === 'page'
                    ? 'Mobile Designer'
                    : prefs.owner && prefs.repo && isUnlocked
                      ? `${prefs.owner}/${prefs.repo}`
                      : 'Workspace'}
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

        {/* Scrollable Viewport Body */}
        <main
          className={`flex-1 ${
            activeTab === 'page'
              ? 'overflow-y-auto xl:overflow-hidden p-2 lg:p-2.5'
              : 'overflow-y-auto p-4 sm:p-6 lg:p-8'
          }`}
        >
          <div className={`mx-auto ${activeTab === 'page' ? 'h-full max-w-none' : 'max-w-6xl'}`}>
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
                existingImages={images}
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

            {isExternalTab && (
              <ExternalHostView
                provider={activeTab}
                hostsVaultMeta={hostsVaultMeta}
                hostCredentials={hostCredentials}
                isHostsUnlocked={isHostsUnlocked}
                hasSessionPassphrase={Boolean(sessionPassphrase)}
                history={externalHistory}
                onSaveCredentials={handleSaveHostCredentials}
                onUnlockHosts={handleUnlockHosts}
                onLockHosts={handleLockHosts}
                onClearHosts={handleClearHosts}
                onAddHistoryRecords={handleAddExternalHistory}
                onDeleteHistoryRecord={handleDeleteExternalHistory}
              />
            )}

            {activeTab === 'page' && (
              <PageBuilderView
                isUnlocked={isUnlocked}
                token={token}
                owner={prefs.owner}
                repo={prefs.repo}
                branch={prefs.branch}
                repoImages={images}
                externalHistory={externalHistory}
                sidebarHidden={sidebarHidden}
                onToggleSidebar={() => setSidebarHidden((prev) => !prev)}
                darkMode={darkMode}
                onToggleDarkMode={() => setDarkMode((prev) => !prev)}
                onSavedToGitHub={handleUploadComplete}
                onNavigateVault={() => navigateTo('vault')}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
