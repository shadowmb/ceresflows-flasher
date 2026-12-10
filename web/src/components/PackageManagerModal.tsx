import React, { useEffect, useRef, useState } from 'react';
import { X, Download, Trash2, Search, Upload, Loader2, HardDrive, Package } from 'lucide-react';
import { api } from '../services/api';
import { useI18n } from '../i18n';
import { InfoTip } from './InfoTip';
import type { CatalogLibrary, InstalledLibrary, PackagesPayload, SearchLibraryResult } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  packages: PackagesPayload | null;
  onRefreshPackages: () => void;
  pkgBusy: boolean;
  pkgPercent: number;
  pkgETA: string;
  pkgStatusLine: string;
  pkgLogs: string[];
  onCancelOp: () => void;
  onStartPkgOp: (fn: () => Promise<unknown>) => void;
}

function fmtSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

export const PackageManagerModal: React.FC<Props> = ({
  open,
  onClose,
  packages,
  onRefreshPackages,
  pkgBusy,
  pkgPercent,
  pkgETA,
  pkgStatusLine,
  pkgLogs,
  onCancelOp,
  onStartPkgOp,
}) => {
  const { lang, t } = useI18n();
  const [tab, setTab] = useState<'cores' | 'libraries'>('cores');
  const [installedLibs, setInstalledLibs] = useState<InstalledLibrary[]>([]);
  const [catalogLibs, setCatalogLibs] = useState<CatalogLibrary[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<SearchLibraryResult[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const zipRef = useRef<HTMLInputElement>(null);

  const loadLibs = () => {
    api
      .getLibraries()
      .then((res) => {
        setInstalledLibs(res.installed || []);
        setCatalogLibs(res.catalog || []);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (!open) return;
    onRefreshPackages();
    loadLibs();
  }, [open, pkgBusy]);

  if (!open) return null;

  const handleSearch = async () => {
    if (!searchQ.trim()) return;
    setSearching(true);
    setHasSearched(true);
    try {
      const res = await api.searchLibraries(searchQ.trim());
      setSearchResults(Array.isArray(res) ? res : []);
    } finally {
      setSearching(false);
    }
  };

  const handleZipUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onStartPkgOp(() => api.importZipLibrary(file));
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="p-5 border-b border-slate-800 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Package className="w-5 h-5 text-emerald-400" /> {t('packages.title')}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">{t('packages.subtitle')}</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-3 bg-slate-950/60 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2">
            <button
              onClick={() => setTab('cores')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                tab === 'cores' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t('packages.tab_cores')}
            </button>
            <button
              onClick={() => setTab('libraries')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                tab === 'libraries' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t('packages.tab_libraries')} ({installedLibs.length})
            </button>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <span className="flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
              {t('packages.total_disk')}: <strong className="text-slate-200">{fmtSize(packages?.total_mb || 0)}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                disabled={pkgBusy}
                onClick={async () => {
                  await api.clearCache();
                  onRefreshPackages();
                }}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50 cursor-pointer"
              >
                {t('packages.clear_cache')} ({fmtSize(packages?.cache_mb || 0)})
              </button>
              <InfoTip text={t('help.build_cache')} align="right" />
            </div>
          </div>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {tab === 'cores' ? (
            <div className="space-y-3">
              {packages?.cores.map((core) => (
                <div
                  key={core.id}
                  className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-white text-sm">{core.name}</span>
                      <span className="text-xs font-mono text-slate-400">{core.id}@{core.version}</span>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                          core.installed
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {core.installed ? `${t('packages.installed')} (${fmtSize(core.disk_mb)})` : t('packages.not_installed')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">{lang === 'bg' ? core.description_bg : core.description_en}</p>
                    {!core.installed && (
                      <p className="text-[11px] text-slate-500">
                        ~{core.approx_download_mb} MB download → ~{fmtSize(core.approx_disk_mb)} on disk
                      </p>
                    )}
                  </div>
                  <div className="shrink-0">
                    {core.installed ? (
                      <button
                        disabled={pkgBusy}
                        onClick={() => onStartPkgOp(() => api.uninstallCore(core.id))}
                        className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> {t('packages.remove')}
                      </button>
                    ) : (
                      <button
                        disabled={pkgBusy}
                        onClick={() => onStartPkgOp(() => api.installCore(core.id, core.version))}
                        className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> {t('packages.install')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                    placeholder={t('packages.lib_search_placeholder')}
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <button
                  onClick={handleSearch}
                  disabled={searching || pkgBusy}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : t('packages.lib_search_btn')}
                </button>
                <input ref={zipRef} type="file" accept=".zip" className="hidden" onChange={handleZipUpload} />
                <button
                  disabled={pkgBusy}
                  onClick={() => zipRef.current?.click()}
                  className="px-3 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" /> {t('packages.import_zip')}
                </button>
                <InfoTip text={t('help.custom_libraries')} align="right" />
              </div>
              <p className="text-[11px] text-slate-500">{t('packages.local_libs_note')}</p>

              {hasSearched && !searching && searchResults.length === 0 && (
                <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-4 py-3">
                  {t('packages.lib_no_results')}
                </div>
              )}

              {searchResults.length > 0 && (
                <div className="space-y-2 border border-emerald-500/30 bg-emerald-950/10 rounded-xl p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                    {t('packages.lib_results_title', { count: searchResults.length })}
                  </div>
                  {searchResults.map((r) => (
                    <div key={r.name} className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-slate-800/60 last:border-0">
                      <div className="min-w-0">
                        <span className="font-semibold text-white">{r.name}</span>{' '}
                        <span className="text-slate-400 font-mono">v{r.latest_version}</span>
                        {r.sentence && <p className="text-slate-400 truncate">{r.sentence}</p>}
                      </div>
                      <button
                        disabled={pkgBusy}
                        onClick={() => onStartPkgOp(() => api.installLibrary(r.name))}
                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shrink-0 cursor-pointer"
                      >
                        {t('packages.install')}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {installedLibs.map((lib) => (
                  <div
                    key={`${lib.location}-${lib.name}`}
                    className="bg-slate-950/60 border border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-white text-sm">{lib.name}</span>
                        <span className="text-xs font-mono text-slate-400">v{lib.version}</span>
                        <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                          {lib.location}
                        </span>
                      </div>
                      {lib.description && <p className="text-xs text-slate-400 mt-0.5">{lib.description}</p>}
                    </div>
                    {lib.location === 'managed' && (
                      <button
                        disabled={pkgBusy}
                        onClick={() => onStartPkgOp(() => api.uninstallLibrary(lib.name))}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}

                {catalogLibs
                  .filter((c) => !installedLibs.some((i) => i.name.toLowerCase() === c.name.toLowerCase()))
                  .map((c) => (
                    <div
                      key={c.name}
                      className="bg-slate-950/30 border border-dashed border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div>
                        <span className="font-semibold text-slate-300 text-sm">{c.name}</span>{' '}
                        {c.version && <span className="text-xs font-mono text-slate-500">@{c.version}</span>}
                        <p className="text-xs text-slate-500">{lang === 'bg' ? c.description_bg : c.description_en}</p>
                      </div>
                      <button
                        disabled={pkgBusy}
                        onClick={() => onStartPkgOp(() => api.installLibrary(c.version ? `${c.name}@${c.version}` : c.name))}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        {t('packages.install')}
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {(pkgBusy || pkgLogs.length > 0) && (
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-400 flex items-center gap-2">
                  {pkgBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {pkgBusy ? t('step2.installing_core') : 'Log'}
                </span>
                {pkgBusy && (
                  <button
                    onClick={onCancelOp}
                    className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    {t('step2.cancel')}
                  </button>
                )}
              </div>
              {pkgBusy && (
                <div className="space-y-1">
                  <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, pkgPercent || 0))}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-emerald-300">
                    <span className="truncate">{pkgStatusLine}</span>
                    <span className="shrink-0">
                      {pkgPercent > 0 ? `${pkgPercent.toFixed(0)}%` : ''}
                      {pkgETA ? ` · ${pkgETA}` : ''}
                    </span>
                  </div>
                </div>
              )}
              <pre className="text-[11px] font-mono text-slate-300 max-h-40 overflow-y-auto whitespace-pre-wrap">
                {pkgLogs.slice(-80).join('\n')}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
