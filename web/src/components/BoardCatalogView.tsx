import React, { useMemo, useState } from 'react';
import { Search, RefreshCw, BookOpen, CheckCircle2, Cpu, HardDrive, Wifi } from 'lucide-react';
import { useI18n } from '../i18n';
import type { Board } from '../types';

interface Props {
  boards: Board[];
  onRescan: () => void;
  onOpenDossier: (b: Board) => void;
  onSelectForFlash: (boardId: string) => void;
}

function fmtMem(kb: number): string {
  return kb >= 1024 ? `${(kb / 1024).toFixed(kb % 1024 === 0 ? 0 : 1)} MB` : `${kb} KB`;
}

export const BoardCatalogView: React.FC<Props> = ({ boards, onRescan, onOpenDossier, onSelectForFlash }) => {
  const { lang, t } = useI18n();
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('ALL');
  const [rescanning, setRescanning] = useState(false);

  const families = useMemo(() => {
    const s = new Set(boards.map((b) => b.family));
    return ['ALL', ...Array.from(s)];
  }, [boards]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return boards.filter((b) => {
      if (family !== 'ALL' && b.family !== family) return false;
      if (!q) return true;
      const hay = [
        b.name,
        b.id,
        b.chip,
        b.family,
        b.architecture,
        b.core,
        b.specs.logic_voltage,
        fmtMem(b.specs.flash_kb),
        fmtMem(b.specs.ram_kb),
        ...b.specs.buses,
        ...b.tags,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [boards, query, family]);

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await onRescan();
    } finally {
      setRescanning(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">{t('catalog.title')}</h2>
          <p className="text-sm text-slate-400">{t('catalog.subtitle')}</p>
        </div>
        <button
          onClick={handleRescan}
          disabled={rescanning}
          className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-2 self-start cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${rescanning ? 'animate-spin' : ''}`} />
          {t('catalog.rescan')}
        </button>
      </div>

      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('catalog.search_placeholder')}
            className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 items-center">
          {families.map((fam) => (
            <button
              key={fam}
              onClick={() => setFamily(fam)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                family === fam
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {fam === 'ALL' ? t('catalog.all_families') : fam}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-12 text-slate-400 bg-slate-900/50 border border-slate-800 rounded-2xl">
          {t('catalog.no_results')}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((b) => (
            <div
              key={b.id}
              className="bg-slate-900/80 border border-slate-800 hover:border-slate-700 rounded-2xl p-4 flex flex-col gap-3 transition"
            >
              <div className="flex items-start gap-3">
                <div className="w-20 h-20 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0 p-1.5 overflow-hidden">
                  {b.photo_url ? (
                    <img src={b.photo_url} alt={b.name} className="w-full h-full object-contain" />
                  ) : (
                    <Cpu className="w-8 h-8 text-slate-600" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-slate-800 text-emerald-400">
                      {b.family}
                    </span>
                    {b.specs.buses.includes('wifi') && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 flex items-center gap-0.5">
                        <Wifi className="w-2.5 h-2.5" /> WiFi
                      </span>
                    )}
                  </div>
                  <h3 className="font-bold text-white text-sm mt-1 truncate">{b.name}</h3>
                  <p className="text-xs text-slate-400 truncate">{b.chip}</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-[11px] bg-slate-950/60 border border-slate-800/80 rounded-lg p-2">
                <div>
                  <span className="text-slate-500 block">{t('catalog.flash')}</span>
                  <span className="text-slate-200 font-semibold flex items-center gap-1">
                    <HardDrive className="w-3 h-3 text-emerald-500" /> {fmtMem(b.specs.flash_kb)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">{t('catalog.ram')}</span>
                  <span className="text-slate-200 font-semibold">{fmtMem(b.specs.ram_kb)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">{t('catalog.voltage')}</span>
                  <span className="text-slate-200 font-semibold">{b.specs.logic_voltage}</span>
                </div>
              </div>

              <p className="text-xs text-slate-400 line-clamp-2 flex-1">{lang === 'bg' ? b.notes_bg : b.notes_en}</p>

              <div className="flex gap-2 pt-2 border-t border-slate-800/80">
                <button
                  onClick={() => onOpenDossier(b)}
                  className="flex-1 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" /> {t('step2.open_dossier')}
                </button>
                <button
                  onClick={() => onSelectForFlash(b.id)}
                  className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> {t('catalog.flash_with_board')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
