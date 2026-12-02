import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
  X,
  AlertTriangle,
} from 'lucide-react';
import type { RepoImageItem } from '../lib/githubApi';
import { formatBytes } from '../lib/imageUtils';

interface AssetLibraryViewProps {
  owner: string;
  repo: string;
  branch: string;
  images: RepoImageItem[];
  folders: string[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onDeleteImage: (item: RepoImageItem) => Promise<void>;
  onNavigateUpload: () => void;
  onNavigateRepo: () => void;
}

type ViewMode = 'grid' | 'table';
type CopyType = 'cdn' | 'raw' | 'html' | 'markdown' | 'css';

export const AssetLibraryView: React.FC<AssetLibraryViewProps> = ({
  owner,
  repo,
  branch,
  images,
  folders,
  isLoading,
  error,
  onRefresh,
  onDeleteImage,
  onNavigateUpload,
  onNavigateRepo,
}) => {
  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [inspectedItem, setInspectedItem] = useState<RepoImageItem | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const folderCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const img of images) {
      counts[img.folder] = (counts[img.folder] ?? 0) + 1;
    }
    return counts;
  }, [images]);

  const activeFolderTabs = useMemo(() => {
    const set = new Set<string>(folders);
    for (const img of images) {
      set.add(img.folder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [folders, images]);

  const filteredImages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return images.filter((img) => {
      if (selectedFolder !== 'all' && img.folder !== selectedFolder) {
        return false;
      }
      if (q && !img.path.toLowerCase().includes(q) && !img.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [images, selectedFolder, searchQuery]);

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1600);
  };

  const formatSnippet = (item: RepoImageItem, type: CopyType): string => {
    if (type === 'cdn') return item.cdnUrl;
    if (type === 'raw') return item.rawUrl;
    if (type === 'html') return `<img src="${item.cdnUrl}" alt="${item.name}" loading="lazy" />`;
    if (type === 'markdown') return `![${item.name}](${item.cdnUrl})`;
    return `background-image: url('${item.cdnUrl}');`;
  };

  const toggleSelectPath = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleCopySelectedJson = async () => {
    const chosen = filteredImages.filter((img) => selectedPaths.has(img.path));
    if (chosen.length === 0) return;
    await copyText(
      'batch-json',
      JSON.stringify(
        chosen.map((c) => ({
          folder: c.folder,
          name: c.name,
          path: c.path,
          cdnUrl: c.cdnUrl,
        })),
        null,
        2
      )
    );
  };

  const handleCopySelectedUrls = async () => {
    const chosen = filteredImages.filter((img) => selectedPaths.has(img.path));
    if (chosen.length === 0) return;
    await copyText('batch-urls', chosen.map((c) => c.cdnUrl).join('\n'));
  };

  const executeDelete = async (item: RepoImageItem) => {
    setDeleteError(null);
    setDeletingPath(item.path);
    try {
      await onDeleteImage(item);
      setConfirmDeletePath(null);
      if (inspectedItem?.path === item.path) {
        setInspectedItem(null);
      }
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        next.delete(item.path);
        return next;
      });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete image from GitHub.');
    } finally {
      setDeletingPath(null);
    }
  };

  if (!owner || !repo) {
    return (
      <div className="max-w-2xl rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
        <ImageIcon className="mx-auto h-10 w-10 text-slate-400" />
        <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
          No Repository Connected
        </h3>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Connect a GitHub repository to browse folders and copy jsDelivr CDN links.
        </p>
        <button
          type="button"
          onClick={onNavigateRepo}
          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          Select Repository
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            jsDelivr CDN Library
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
            <span className="font-mono text-xs text-slate-800 dark:text-slate-200">
              {owner}/{repo}@{branch}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{images.length} images</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{activeFolderTabs.length} folders</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={isLoading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Sync Repo
          </button>
          <button
            type="button"
            onClick={onNavigateUpload}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <UploadCloud className="h-3.5 w-3.5" />
            Upload Images
          </button>
        </div>
      </div>

      {(error || deleteError) && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{deleteError || error}</span>
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
        {/* Folder Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setSelectedFolder('all')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              selectedFolder === 'all'
                ? 'bg-slate-900 text-white dark:bg-blue-600'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            All <span className="font-mono tabular-nums opacity-75">({images.length})</span>
          </button>
          {activeFolderTabs.map((folder) => (
            <button
              key={folder}
              type="button"
              onClick={() => setSelectedFolder(folder)}
              className={`rounded-md px-3 py-1.5 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                selectedFolder === folder
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {folder} <span className="tabular-nums opacity-75">({folderCounts[folder] ?? 0})</span>
            </button>
          ))}
        </div>

        {/* Search & View Switch */}
        <div className="flex items-center gap-2">
          <div className="relative w-52 sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search image path..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              className={`rounded-md p-1.5 ${
                viewMode === 'grid'
                  ? 'bg-slate-900 text-white dark:bg-slate-700'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              className={`rounded-md p-1.5 ${
                viewMode === 'table'
                  ? 'bg-slate-900 text-white dark:bg-slate-700'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Multi-Select Batch Bar */}
      {selectedPaths.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs dark:border-blue-900/60 dark:bg-blue-950/30">
          <span className="font-medium text-blue-900 tabular-nums dark:text-blue-200">
            {selectedPaths.size} image{selectedPaths.size === 1 ? '' : 's'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopySelectedUrls()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700"
            >
              {copiedKey === 'batch-urls' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === 'batch-urls' ? 'Copied URLs' : 'Copy URLs'}
            </button>
            <button
              type="button"
              onClick={() => void handleCopySelectedJson()}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-white px-3 py-1.5 font-medium text-blue-900 hover:bg-blue-50 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-200"
            >
              {copiedKey === 'batch-json' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === 'batch-json' ? 'Copied JSON' : 'Copy JSON'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedPaths(new Set())}
              className="px-2 py-1 text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Loading / Empty / Content States */}
      {isLoading && images.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-60 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            />
          ))}
        </div>
      ) : filteredImages.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <ImageIcon className="mx-auto h-9 w-9 text-slate-400" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
            {images.length === 0 ? 'No images in this repository yet' : 'No images match your filter'}
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {images.length === 0
              ? 'Upload your first batch of images (e.g. shirt, pant, gift) to generate jsDelivr CDN links.'
              : 'Try selecting a different folder or clearing your search query.'}
          </p>
          {images.length === 0 && (
            <button
              type="button"
              onClick={onNavigateUpload}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <UploadCloud className="h-3.5 w-3.5" />
              Upload First Images
            </button>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredImages.map((img) => {
            const isChecked = selectedPaths.has(img.path);
            return (
              <div
                key={img.path}
                className={`group flex flex-col overflow-hidden rounded-xl border bg-white transition-colors dark:bg-slate-900 ${
                  isChecked
                    ? 'border-blue-600 ring-1 ring-blue-600'
                    : 'border-slate-200 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                }`}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100 dark:bg-slate-950">
                  <img
                    src={img.cdnUrl}
                    alt={img.name}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    onError={(e) => {
                      const target = e.currentTarget;
                      if (target.src !== img.rawUrl) {
                        target.src = img.rawUrl;
                      }
                    }}
                    onClick={() => setInspectedItem(img)}
                    className="h-full w-full cursor-pointer object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  />
                  <label className="absolute top-2.5 left-2.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-slate-300/80 bg-white/90 shadow-xs backdrop-blur-xs dark:border-slate-700 dark:bg-slate-900/90">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelectPath(img.path)}
                      aria-label={`Select ${img.path}`}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                  </label>
                </div>

                <div className="flex flex-1 flex-col justify-between p-3.5 space-y-3">
                  <div>
                    <button
                      type="button"
                      onClick={() => setInspectedItem(img)}
                      className="block w-full text-left font-mono text-xs font-semibold text-slate-900 truncate hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                    >
                      {img.name}
                    </button>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono truncate">{img.folder}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums shrink-0">{formatBytes(img.size)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void copyText(img.path, img.cdnUrl)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                    >
                      {copiedKey === img.path ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy CDN
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setInspectedItem(img)}
                      aria-label={`Inspect ${img.name}`}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="w-10 px-4 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all visible"
                      checked={filteredImages.length > 0 && filteredImages.every((i) => selectedPaths.has(i.path))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedPaths(new Set(filteredImages.map((i) => i.path)));
                        } else {
                          setSelectedPaths(new Set());
                        }
                      }}
                      className="rounded border-slate-300 text-blue-600"
                    />
                  </th>
                  <th className="px-4 py-2.5 font-medium">Asset</th>
                  <th className="px-4 py-2.5 font-medium">Folder</th>
                  <th className="px-4 py-2.5 font-medium text-right">Size</th>
                  <th className="px-4 py-2.5 font-medium">jsDelivr CDN URL</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredImages.map((img) => (
                  <tr key={img.path} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-2">
                      <input
                        type="checkbox"
                        checked={selectedPaths.has(img.path)}
                        onChange={() => toggleSelectPath(img.path)}
                        aria-label={`Select ${img.path}`}
                        className="rounded border-slate-300 text-blue-600"
                      />
                    </td>
                    <td className="px-4 py-2">
                      <button
                        type="button"
                        onClick={() => setInspectedItem(img)}
                        className="flex items-center gap-2.5 text-left"
                      >
                        <img
                          src={img.cdnUrl}
                          alt={img.name}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={(e) => {
                            if (e.currentTarget.src !== img.rawUrl) e.currentTarget.src = img.rawUrl;
                          }}
                          className="h-8 w-8 rounded border border-slate-200 object-cover dark:border-slate-700"
                        />
                        <span className="font-mono font-medium text-slate-900 hover:text-blue-600 dark:text-slate-100">
                          {img.name}
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-2 font-mono text-slate-600 dark:text-slate-400">
                      {img.folder}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {formatBytes(img.size)}
                    </td>
                    <td className="max-w-xs px-4 py-2 font-mono text-slate-500 truncate dark:text-slate-400">
                      {img.cdnUrl}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void copyText(img.path, img.cdnUrl)}
                          className="rounded-md border border-slate-200 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          {copiedKey === img.path ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setInspectedItem(img)}
                          className="rounded-md border border-slate-200 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          Details
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Asset Inspector Modal */}
      {inspectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => {
            setInspectedItem(null);
            setConfirmDeletePath(null);
          }}
        >
          <div
            className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div>
                <h3 className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {inspectedItem.path}
                </h3>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">{formatBytes(inspectedItem.size)}</span>
                  <span>·</span>
                  <span>MIT Licensed Public Asset</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInspectedItem(null);
                  setConfirmDeletePath(null);
                }}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-72 overflow-hidden bg-slate-100 p-4 text-center dark:bg-slate-950">
              <img
                src={inspectedItem.cdnUrl}
                alt={inspectedItem.name}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  if (e.currentTarget.src !== inspectedItem.rawUrl) {
                    e.currentTarget.src = inspectedItem.rawUrl;
                  }
                }}
                className="mx-auto max-h-64 rounded-lg object-contain"
              />
            </div>

            <div className="space-y-3 p-5">
              {(
                [
                  { label: 'jsDelivr CDN URL', type: 'cdn' as CopyType },
                  { label: 'HTML <img> Tag', type: 'html' as CopyType },
                  { label: 'Markdown', type: 'markdown' as CopyType },
                  { label: 'GitHub Raw URL', type: 'raw' as CopyType },
                ] as const
              ).map(({ label, type }) => {
                const value = formatSnippet(inspectedItem, type);
                const key = `modal-${type}`;
                return (
                  <div key={type} className="space-y-1">
                    <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      {label}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={value}
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-800 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      />
                      <button
                        type="button"
                        onClick={() => void copyText(key, value)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        {copiedKey === key ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedKey === key ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                );
              })}

              <div className="flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
                <a
                  href={inspectedItem.cdnUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Open in new tab
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>

                {confirmDeletePath !== inspectedItem.path ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePath(inspectedItem.path)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 hover:text-red-700 dark:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete from GitHub
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-red-600 dark:text-red-400">Confirm permanent delete?</span>
                    <button
                      type="button"
                      disabled={deletingPath === inspectedItem.path}
                      onClick={() => void executeDelete(inspectedItem)}
                      className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {deletingPath === inspectedItem.path ? 'Deleting...' : 'Delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePath(null)}
                      className="rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
