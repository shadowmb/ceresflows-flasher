import React, { useEffect, useState } from 'react';
import { X, Download, Play, FolderOpen, Terminal, Copy, Check, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { useI18n } from '../i18n';
import type { DriversPayload } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
}

export const DriversModal: React.FC<Props> = ({ open, onClose }) => {
  const { lang, t } = useI18n();
  const [data, setData] = useState<DriversPayload | null>(null);
  const [copied, setCopied] = useState(false);
  const [downloadingId, setDownloadingId] = useState('');
  const [dlError, setDlError] = useState('');

  const reload = () => api.getDrivers().then(setData).catch(() => {});

  useEffect(() => {
    if (!open) return;
    reload();
  }, [open]);

  if (!open) return null;

  const handleLaunch = async (id: string) => {
    setDlError('');
    try {
      await api.launchDriver(id);
    } catch (e: unknown) {
      setDlError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleMirrorDownload = async (id: string) => {
    setDownloadingId(id);
    setDlError('');
    try {
      await api.downloadDriver(id);
      reload();
    } catch (e: unknown) {
      setDlError(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloadingId('');
    }
  };

  const copyLinux = () => {
    if (!data?.linux_help?.command) return;
    navigator.clipboard.writeText(data.linux_help.command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl max-h-[85vh] overflow-y-auto p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">{t('drivers.title')}</h2>
          <button onClick={onClose} className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-emerald-400 uppercase tracking-wider">{t('drivers.windows_section')}</h3>
            <button
              onClick={() => api.openDriversFolder()}
              className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" /> {t('drivers.open_folder')}
            </button>
          </div>

          {data?.drivers.map((drv) => (
            <div key={drv.id} className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="font-semibold text-white text-sm">{drv.name}</div>
                <div className="text-xs text-slate-400">{lang === 'bg' ? drv.notes_bg : drv.notes_en}</div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {drv.chips.map((c) => (
                    <span key={c} className="px-2 py-0.5 text-[11px] rounded bg-slate-800 text-slate-300 font-mono">{c}</span>
                  ))}
                  <span className={`px-2 py-0.5 text-[11px] rounded ${drv.local_available ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
                    {drv.local_available ? t('drivers.local_ready') : t('drivers.online_only')}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {drv.local_available ? (
                  <button
                    onClick={() => handleLaunch(drv.id)}
                    className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" /> {t('drivers.install_local')}
                  </button>
                ) : (
                  <>
                    {drv.mirror_url && (
                      <button
                        disabled={downloadingId === drv.id}
                        onClick={() => handleMirrorDownload(drv.id)}
                        className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        {downloadingId === drv.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        {t('drivers.download_mirror')}
                      </button>
                    )}
                    <a
                      href={drv.download_url}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> {t('drivers.download_official')}
                    </a>
                  </>
                )}
              </div>
            </div>
          ))}
          {dlError && <p className="text-xs text-rose-400">{dlError}</p>}
        </div>

        {data?.linux_help && (
          <div className="space-y-2 pt-2 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
              <Terminal className="w-4 h-4" /> {t('drivers.linux_section')}
            </h3>
            <p className="text-xs text-slate-400">{lang === 'bg' ? data.linux_help.notes_bg : data.linux_help.notes_en}</p>
            <div className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 font-mono text-xs text-emerald-300">
              <span>{data.linux_help.command}</span>
              <button onClick={copyLinux} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer">
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? t('step3.copied') : t('drivers.copy_cmd')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
