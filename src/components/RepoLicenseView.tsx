import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  FolderGit2,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Globe,
  Lock,
} from 'lucide-react';
import type { GitHubRepo, GitHubUser, MitLicenseStatus } from '../lib/githubApi';
import { generateMitLicenseText } from '../lib/githubApi';

interface RepoLicenseViewProps {
  githubUser: GitHubUser | null;
  repos: GitHubRepo[];
  selectedOwner: string;
  selectedRepo: string;
  selectedBranch: string;
  copyrightHolder: string;
  mitStatus: MitLicenseStatus | null;
  isLoadingRepos: boolean;
  isCheckingMit: boolean;
  onRefreshRepos: () => Promise<void>;
  onSelectRepo: (owner: string, repo: string, branch: string) => void;
  onCreatePublicRepo: (name: string, description: string) => Promise<void>;
  onCommitMitLicense: (holder: string) => Promise<void>;
  onUpdateCopyrightHolder: (holder: string) => void;
}

export const RepoLicenseView: React.FC<RepoLicenseViewProps> = ({
  githubUser,
  repos,
  selectedOwner,
  selectedRepo,
  selectedBranch,
  copyrightHolder,
  mitStatus,
  isLoadingRepos,
  isCheckingMit,
  onRefreshRepos,
  onSelectRepo,
  onCreatePublicRepo,
  onCommitMitLicense,
  onUpdateCopyrightHolder,
}) => {
  const [repoSearch, setRepoSearch] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoDesc, setNewRepoDesc] = useState('Public product & media assets hosted via jsDelivr under MIT License.');
  const [isCreating, setIsCreating] = useState(false);
  const [isCommittingMit, setIsCommittingMit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedBase, setCopiedBase] = useState(false);
  const [showMitPreview, setShowMitPreview] = useState(false);

  const activeRepoObj = repos.find(
    (r) => r.owner.login.toLowerCase() === selectedOwner.toLowerCase() && r.name.toLowerCase() === selectedRepo.toLowerCase()
  );

  const filteredRepos = repos.filter((r) =>
    r.full_name.toLowerCase().includes(repoSearch.trim().toLowerCase())
  );

  const cdnBaseUrl =
    selectedOwner && selectedRepo && selectedBranch
      ? `https://cdn.jsdelivr.net/gh/${selectedOwner}/${selectedRepo}@${selectedBranch}/`
      : '';

  const handleCreateRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    const cleanName = newRepoName.trim().replace(/\s+/g, '-');
    if (!cleanName) {
      setError('Enter a repository name (for example: store-cdn-images).');
      return;
    }

    setIsCreating(true);
    try {
      await onCreatePublicRepo(cleanName, newRepoDesc);
      setNewRepoName('');
      setShowCreateForm(false);
      setSuccessMsg(`Created public repository "${cleanName}" with MIT License enabled.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create repository.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleApplyMit = async () => {
    setError(null);
    setSuccessMsg(null);
    setIsCommittingMit(true);
    try {
      const holder = copyrightHolder.trim() || githubUser?.name || githubUser?.login || 'Contributors';
      await onCommitMitLicense(holder);
      setSuccessMsg('MIT LICENSE file committed to the repository root.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add MIT license.');
    } finally {
      setIsCommittingMit(false);
    }
  };

  const handleCopyBase = async () => {
    if (!cdnBaseUrl) return;
    await navigator.clipboard.writeText(cdnBaseUrl);
    setCopiedBase(true);
    setTimeout(() => setCopiedBase(false), 1800);
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Repository & MIT License
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Select a public GitHub repository for jsDelivr CDN hosting and ensure an MIT License is active so anyone can freely use the hosted images.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onRefreshRepos()}
            disabled={isLoadingRepos}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoadingRepos ? 'animate-spin' : ''}`} />
            Refresh Repos
          </button>
          <button
            type="button"
            onClick={() => setShowCreateForm((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Plus className="h-3.5 w-3.5" />
            New Public MIT Repo
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Create New Public MIT Repo Form */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateRepo}
          className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Create New Public Repository (Auto-initialized with MIT License)
            </h3>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="new-repo-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Repository Name
              </label>
              <input
                id="new-repo-name"
                type="text"
                value={newRepoName}
                onChange={(e) => setNewRepoName(e.target.value)}
                placeholder="e.g. product-cdn-assets"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="new-repo-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Description
              </label>
              <input
                id="new-repo-desc"
                type="text"
                value={newRepoDesc}
                onChange={(e) => setNewRepoDesc(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Visibility: Public · Default Branch: main · License: MIT
            </span>
            <button
              type="submit"
              disabled={isCreating}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {isCreating ? 'Creating...' : 'Create Public MIT Repo'}
            </button>
          </div>
        </form>
      )}

      {/* Selected Repository & MIT License Inspector */}
      {selectedOwner && selectedRepo && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <FolderGit2 className="h-5 w-5 text-slate-700 dark:text-slate-300" />
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <span className="font-mono">
                    {selectedOwner}/{selectedRepo}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                    branch: {selectedBranch}
                  </span>
                  <span className="text-slate-400">·</span>
                  {activeRepoObj?.private ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                      <Lock className="h-3 w-3" />
                      Private (jsDelivr requires Public)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <Globe className="h-3 w-3" />
                      Public CDN Ready
                    </span>
                  )}
                </div>
                {cdnBaseUrl && (
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono truncate max-w-md">{cdnBaseUrl}</span>
                    <button
                      type="button"
                      onClick={handleCopyBase}
                      className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {copiedBase ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedBase ? 'Copied' : 'Copy Base'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {activeRepoObj && (
              <a
                href={activeRepoObj.html_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              >
                Open on GitHub
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>

          {activeRepoObj?.private && (
            <div className="flex items-center gap-3 border-b border-amber-200 bg-amber-50 px-6 py-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                This repository is private. jsDelivr CDN only serves files from public GitHub repositories. Switch to a public repository or create a new public repository above.
              </span>
            </div>
          )}

          {/* MIT License Section */}
          <div className="px-6 py-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Scale
                  className={`mt-0.5 h-5 w-5 shrink-0 ${
                    mitStatus?.isMit
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {isCheckingMit
                      ? 'Checking repository license...'
                      : mitStatus?.isMit
                        ? 'MIT License Active — Open Commercial & Public Usage'
                        : mitStatus?.exists
                          ? `Existing License Found (${mitStatus.fileName}) — Not MIT`
                          : 'No MIT License Found in Repository'}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    {mitStatus?.isMit
                      ? `Verified ${mitStatus.fileName} in root. Anyone using your jsDelivr links has explicit MIT permission to reuse these images.`
                      : 'Commit an MIT LICENSE file to the repository root so anyone can freely embed and reuse your uploaded images.'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowMitPreview((prev) => !prev)}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {showMitPreview ? 'Hide License Text' : 'Preview MIT Text'}
              </button>
            </div>

            {!mitStatus?.isMit && (
              <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                <div className="min-w-[220px] flex-1">
                  <label
                    htmlFor="copyright-holder"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Copyright Holder Name (for MIT LICENSE)
                  </label>
                  <input
                    id="copyright-holder"
                    type="text"
                    value={copyrightHolder}
                    onChange={(e) => onUpdateCopyrightHolder(e.target.value)}
                    placeholder={githubUser?.name || githubUser?.login || 'Your Name or Brand'}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleApplyMit}
                  disabled={isCommittingMit}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Scale className="h-3.5 w-3.5" />
                  {isCommittingMit ? 'Committing LICENSE...' : 'Add MIT License to Repo'}
                </button>
              </div>
            )}

            {showMitPreview && (
              <pre className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                {mitStatus?.content ||
                  generateMitLicenseText(copyrightHolder || githubUser?.name || githubUser?.login || 'Contributors')}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* Repository Picker Table */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Your GitHub Repositories <span className="font-mono text-xs font-normal text-slate-500 tabular-nums">({repos.length})</span>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={repoSearch}
              onChange={(e) => setRepoSearch(e.target.value)}
              placeholder="Filter repositories..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        {isLoadingRepos ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="flex items-center justify-between px-6 py-3.5">
                <div className="h-4 w-48 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            ))}
          </div>
        ) : filteredRepos.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No matching repositories found. Create a new public MIT repository above to start uploading.
          </div>
        ) : (
          <div className="max-h-96 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
            {filteredRepos.map((repo) => {
              const isSelected =
                repo.owner.login.toLowerCase() === selectedOwner.toLowerCase() &&
                repo.name.toLowerCase() === selectedRepo.toLowerCase();
              return (
                <div
                  key={repo.id}
                  className={`flex flex-wrap items-center justify-between gap-3 px-6 py-3 text-sm transition-colors ${
                    isSelected
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                        {repo.full_name}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {repo.private ? 'Private' : 'Public'}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {repo.default_branch}
                      </span>
                      {repo.license?.spdx_id && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            {repo.license.spdx_id}
                          </span>
                        </>
                      )}
                    </div>
                    {repo.description && (
                      <p className="mt-0.5 text-xs text-slate-500 truncate dark:text-slate-400">
                        {repo.description}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectRepo(repo.owner.login, repo.name, repo.default_branch)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {isSelected ? 'Connected' : 'Use Repository'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
