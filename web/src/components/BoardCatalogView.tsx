import React, { useMemo, useState } from 'react';
import {
  Search,
  RefreshCw,
  BookOpen,
  CheckCircle2,
  Cpu,
  HardDrive,
  Wifi,
  LayoutGrid,
  Table2,
  ArrowUpDown,
  RotateCcw,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { Board } from '../types';

interface Props {
  boards: Board[];
  onRescan: () => void;
  onOpenDossier: (b: Board) => void;
  onSelectForFlash: (boardId: string) => void;
}

type SortKey = 'name' | 'flash' | 'ram' | 'clock' | 'commands';

function fmtMem(kb: number): string {
  return kb >= 1024 ? `${(kb / 1024).toFixed(kb % 1024 === 0 ? 0 : 1)} MB` : `${kb} KB`;
}

export const BoardCatalogView: React.FC<Props> = ({ boards, onRescan, onOpenDossier, onSelectForFlash }) => {
  const { lang, t } = useI18n();
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('ALL');
  const [voltage, setVoltage] = useState('ALL');
  const [busFilter, setBusFilter] = useState('ALL');
  const [minFlashKB, setMinFlashKB] = useState(0);
  const [sortBy, setSortBy] = useState<SortKey>('name');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(
    () => (localStorage.getItem('cf_flasher_catalog_view') as 'cards' | 'table') || 'cards',
  );
  const [rescanning, setRescanning] = useState(false);

  const changeView = (m: 'cards' | 'table') => {
    setViewMode(m);
    localStorage.setItem('cf_flasher_catalog_view', m);
  };

  const families = useMemo(() => {
    const s = new Set(boards.map((b) => b.family));
    return ['ALL', ...Array.from(s)];
  }, [boards]);

  const hasActiveFilters =
    query.trim() !== '' || family !== 'ALL' || voltage !== 'ALL' || busFilter !== 'ALL' || minFlashKB > 0;

  const resetFilters = () => {
    setQuery('');
    setFamily('ALL');
    setVoltage('ALL');
    setBusFilter('ALL');
    setMinFlashKB(0);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = boards.filter((b) => {
      if (family !== 'ALL' && b.family !== family) return false;
      if (voltage !== 'ALL' && b.specs.logic_voltage.toUpperCase() !== voltage) return false;
      if (busFilter !== 'ALL') {
        if (busFilter === 'ota') {
          if (!b.supports_ota) return false;
        } else if (!b.specs.buses.includes(busFilter)) {
          return false;
        }
      }
      if (minFlashKB > 0 && b.specs.flash_kb < minFlashKB) return false;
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

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'flash':
          return b.specs.flash_kb - a.specs.flash_kb;
        case 'ram':
          return b.specs.ram_kb + b.specs.psram_kb - (a.specs.ram_kb + a.specs.psram_kb);
        case 'clock':
          return b.specs.clock_mhz - a.specs.clock_mhz;
        case 'commands':
          return (b.commands?.length || 0) - (a.commands?.length || 0);
        default:
          return a.name.localeCompare(b.name);
      }
    });
  }, [boards, query, family, voltage, busFilter, minFlashKB, sortBy]);

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await onRescan();
    } finally {
      setRescanning(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">{t('catalog.title')}</h2>
          <p className="text-sm text-slate-400">{t('catalog.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2 self-start">
          <div className="flex bg-slate-900 border border-slate-800 rounded-lg p-0.5">
            <button
              onClick={() => changeView('cards')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'cards' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> {t('catalog.view_cards')}
            </button>
            <button
              onClick={() => changeView('table')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'table' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" /> {t('catalog.view_table')}
            </button>
          </div>

          <button
            onClick={handleRescan}
            disabled={rescanning}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${rescanning ? 'animate-spin' : ''}`} />
            {t('catalog.rescan')}
          </button>
        </div>
      </div>

      {/* Search + Family Pills */}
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

      {/* Multi-Criteria Filters & Sort Bar */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3 flex flex-wrap items-center gap-3 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-slate-400">{t('catalog.filter_voltage')}:</span>
          <select
            value={voltage}
            onChange={(e) => setVoltage(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
          >
            <option value="ALL">{t('catalog.all_families')}</option>
            <option value="3.3V">3.3V</option>
            <option value="5V">5V</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-slate-400">{t('catalog.filter_bus')}:</span>
          <select
            value={busFilter}
            onChange={(e) => setBusFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
          >
            <option value="ALL">{t('catalog.all_families')}</option>
            <option value="wifi">WiFi</option>
            <option value="ota">OTA</option>
            <option value="modbus">Modbus / RS485</option>
            <option value="i2c">I2C</option>
            <option value="spi">SPI</option>
            <option value="uart">UART</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-slate-400">{t('catalog.filter_flash')}:</span>
          <select
            value={minFlashKB}
            onChange={(e) => setMinFlashKB(Number(e.target.value))}
            className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
          >
            <option value={0}>{t('catalog.all_families')}</option>
            <option value={256}>≥ 256 KB</option>
            <option value={4096}>≥ 4 MB</option>
            <option value={16384}>16 MB</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 ml-auto">
          <ArrowUpDown className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-slate-400">{t('catalog.sort_by')}:</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
          >
            <option value="name">{t('catalog.sort_name')}</option>
            <option value="flash">{t('catalog.sort_flash')}</option>
            <option value="ram">{t('catalog.sort_ram')}</option>
            <option value="clock">{t('catalog.sort_clock')}</option>
            <option value="commands">{t('catalog.sort_commands')}</option>
          </select>
        </div>

        {hasActiveFilters && (
          <button
            onClick={resetFilters}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" /> {t('catalog.reset_filters')}
          </button>
        )}
      </div>

      {/* Results: Cards OR Table */}
      {filtered.length === 0 ? (
        <div className="text-center py-12 text-slate-400 bg-slate-900/50 border border-slate-800 rounded-2xl">
          {t('catalog.no_results')}
        </div>
      ) : viewMode === 'table' ? (
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/60 text-slate-400 uppercase text-[11px]">
                <th className="py-3 px-4">{t('step2.board_label')}</th>
                <th className="py-3 px-3">{t('catalog.flash')}</th>
                <th className="py-3 px-3">{t('catalog.ram')}</th>
                <th className="py-3 px-3">{t('catalog.clock')}</th>
                <th className="py-3 px-3">{t('catalog.voltage')}</th>
                <th className="py-3 px-3">{t('catalog.buses')}</th>
                <th className="py-3 px-4 text-right">{t('catalog.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.map((b) => (
                <tr key={b.id} className="hover:bg-slate-800/40 transition">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0 p-1">
                        {b.photo_url ? (
                          <img src={b.photo_url} alt={b.name} className="w-full h-full object-contain" />
                        ) : (
                          <Cpu className="w-5 h-5 text-slate-600" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-white flex items-center gap-1.5">
                          <span>{b.name}</span>
                          {b.profile && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-sky-500/15 text-sky-300 font-semibold">
                              P{b.profile}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">{b.chip}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-200 whitespace-nowrap">{fmtMem(b.specs.flash_kb)}</td>
                  <td className="py-3 px-3 font-mono text-slate-200 whitespace-nowrap">
                    {fmtMem(b.specs.ram_kb)}
                    {b.specs.psram_kb > 0 ? ` +${fmtMem(b.specs.psram_kb)}` : ''}
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-300 whitespace-nowrap">{b.specs.clock_mhz} MHz</td>
                  <td className="py-3 px-3 font-mono text-slate-200 whitespace-nowrap">{b.specs.logic_voltage}</td>
                  <td className="py-3 px-3">
                    <div className="flex flex-wrap gap-1 max-w-[200px]">
                      {b.specs.buses.map((bus) => (
                        <span key={bus} className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 uppercase text-[10px]">
                          {bus}
                        </span>
                      ))}
                      {b.supports_ota && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 uppercase text-[10px]">
                          OTA
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex gap-1.5">
                      <button
                        onClick={() => onOpenDossier(b)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5" /> {t('step2.open_dossier')}
                      </button>
                      <button
                        onClick={() => onSelectForFlash(b.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> {t('catalog.flash_with_board')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
