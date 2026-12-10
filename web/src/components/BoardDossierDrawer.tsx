import React, { useEffect, useState } from 'react';
import {
  X,
  Cpu,
  HardDrive,
  Zap,
  Radio,
  CheckCircle2,
  AlertTriangle,
  Terminal,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { api } from '../services/api';
import { useI18n } from '../i18n';
import type { Board } from '../types';

interface Props {
  board: Board | null;
  onClose: () => void;
  onSelectForFlash: (boardId: string) => void;
}

function formatKB(kb: number): string {
  if (kb >= 1024) return `${(kb / 1024).toFixed(kb % 1024 === 0 ? 0 : 1)} MB`;
  return `${kb} KB`;
}

export const BoardDossierDrawer: React.FC<Props> = ({ board, onClose, onSelectForFlash }) => {
  const { lang, t } = useI18n();
  const [markdown, setMarkdown] = useState('');

  useEffect(() => {
    if (!board) return;
    api
      .getDossier(board.id, lang)
      .then((res) => setMarkdown(res.markdown || ''))
      .catch(() => setMarkdown(''));
  }, [board, lang]);

  if (!board) return null;

  const pinEntries = board.pin_counts ? Object.entries(board.pin_counts) : [];
  const groupedCmds = (board.commands || []).reduce<Record<string, typeof board.commands>>((acc, cmd) => {
    const cat = cmd.category || 'general';
    if (!acc[cat]) acc[cat] = [];
    acc[cat]!.push(cmd);
    return acc;
  }, {});

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-6">
      <div className="w-full max-w-5xl max-h-[90vh] bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4 bg-slate-950/60">
          <div className="flex items-center gap-3 flex-wrap min-w-0">
            <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              {board.family}
            </span>
            {board.profile && (
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                {t('catalog.profile')} {board.profile}
              </span>
            )}
            <h2 className="text-lg sm:text-xl font-bold text-white truncate">{board.name}</h2>
            <span className="text-xs text-slate-400 hidden sm:inline">· {board.chip}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                onSelectForFlash(board.id);
                onClose();
              }}
              className="py-2 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {t('catalog.flash_with_board')}
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body: 2-column responsive layout */}
        <div className="p-6 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT COLUMN (5 cols): Photo, Core Specs, Pin Counts, Electrical, FQBN */}
          <div className="lg:col-span-5 space-y-4">
            {board.photo_url && (
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 flex items-center justify-center">
                <img src={board.photo_url} alt={board.name} className="max-h-56 object-contain rounded-lg" />
              </div>
            )}

            <div className="grid grid-cols-3 gap-2.5">
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3">
                <div className="text-[11px] uppercase text-slate-400 flex items-center gap-1">
                  <HardDrive className="w-3.5 h-3.5 text-emerald-400" /> {t('catalog.flash')}
                </div>
                <div className="text-sm font-bold text-white mt-1">{formatKB(board.specs.flash_kb)}</div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3">
                <div className="text-[11px] uppercase text-slate-400 flex items-center gap-1">
                  <Cpu className="w-3.5 h-3.5 text-emerald-400" /> {t('catalog.ram')}
                </div>
                <div className="text-sm font-bold text-white mt-1">
                  {formatKB(board.specs.ram_kb)}
                  {board.specs.psram_kb > 0 ? ` + ${formatKB(board.specs.psram_kb)}` : ''}
                </div>
              </div>
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3">
                <div className="text-[11px] uppercase text-slate-400 flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-emerald-400" /> {t('catalog.clock')}
                </div>
                <div className="text-sm font-bold text-white mt-1">{board.specs.clock_mhz} MHz</div>
              </div>
            </div>

            {pinEntries.length > 0 && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-2.5">
                <div className="text-xs font-semibold uppercase text-slate-400 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5 text-emerald-400" /> {t('catalog.pin_counts')}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {pinEntries.map(([k, v]) => (
                    <div key={k} className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 flex items-center justify-between">
                      <span className="text-[11px] uppercase text-slate-400">{k}</span>
                      <span className="text-xs font-bold text-white font-mono">{v}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {board.electrical_specs && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-2 text-xs">
                <div className="font-semibold uppercase text-slate-400 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-emerald-400" /> {t('catalog.electrical')}
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-slate-300">
                  {board.electrical_specs.logic_voltage && (
                    <div><span className="text-slate-500">Logic:</span> {board.electrical_specs.logic_voltage}</div>
                  )}
                  {board.electrical_specs.max_current_per_pin && (
                    <div><span className="text-slate-500">Max/Pin:</span> {board.electrical_specs.max_current_per_pin}</div>
                  )}
                  {board.electrical_specs.analog_resolution && (
                    <div><span className="text-slate-500">ADC:</span> {board.electrical_specs.analog_resolution} ({board.electrical_specs.adc_range})</div>
                  )}
                  {board.electrical_specs.input_voltage && (
                    <div className="col-span-2"><span className="text-slate-500">Input:</span> {board.electrical_specs.input_voltage}</div>
                  )}
                </div>
              </div>
            )}

            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 text-xs space-y-1.5 font-mono text-slate-300">
              <div><span className="text-slate-500">{t('catalog.core_required')}:</span> {board.core}@{board.core_version}</div>
              <div className="break-all"><span className="text-slate-500">FQBN:</span> {board.fqbn}</div>
              {board.libraries.length > 0 && (
                <div><span className="text-slate-500">{t('catalog.libraries_required')}:</span> {board.libraries.join(', ')}</div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN (7 cols): Buses, Features, Commands, Warnings, Markdown Guide */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="text-xs font-semibold uppercase text-slate-400 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-emerald-400" /> {t('catalog.buses')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {board.specs.buses.map((bus) => (
                  <span key={bus} className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-800 text-slate-200 uppercase">
                    {bus}
                  </span>
                ))}
                {board.supports_ota && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    {t('catalog.ota_supported')}
                  </span>
                )}
              </div>

              {board.default_pins && (
                <div className="pt-2 border-t border-slate-800/80 flex flex-wrap gap-2 text-[11px] font-mono">
                  {typeof board.default_pins.i2c_sda === 'number' && typeof board.default_pins.i2c_scl === 'number' && (
                    <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-sky-300">
                      I2C: SDA GPIO {board.default_pins.i2c_sda} / SCL GPIO {board.default_pins.i2c_scl}
                    </span>
                  )}
                  {typeof board.default_pins.uart_rx === 'number' && typeof board.default_pins.uart_tx === 'number' && (
                    <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-amber-300">
                      {board.default_pins.uart_label || 'UART'}: RX GPIO {board.default_pins.uart_rx} / TX GPIO {board.default_pins.uart_tx}
                    </span>
                  )}
                </div>
              )}

              {board.features && board.features.length > 0 && (
                <div className="pt-2 border-t border-slate-800/80 space-y-2">
                  <div className="text-xs font-semibold uppercase text-slate-400 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400" /> {t('catalog.features')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {board.features.map((f) => (
                      <span key={f} className="px-2.5 py-0.5 rounded-full text-xs bg-sky-500/10 text-sky-300 border border-sky-500/25">
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {board.commands && board.commands.length > 0 && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="text-xs font-semibold uppercase text-slate-400 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-emerald-400" /> {t('catalog.commands')} ({board.commands.length})
                </div>
                <div className="space-y-2.5">
                  {Object.entries(groupedCmds).map(([cat, cmds]) => (
                    <div key={cat} className="space-y-1">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">{cat}</div>
                      <div className="flex flex-wrap gap-1.5">
                        {cmds!.map((c) => (
                          <span
                            key={c.id}
                            title={c.name}
                            className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] font-mono text-emerald-300"
                          >
                            {c.id}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {board.constraints && board.constraints.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-4 space-y-2">
                <div className="text-xs font-bold uppercase text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> {t('catalog.constraints')}
                </div>
                <ul className="list-disc pl-5 space-y-1 text-xs text-amber-100/90">
                  {board.constraints.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            )}

            {markdown && (
              <div className="bg-slate-950/40 border border-slate-800 rounded-xl p-4 text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
                {markdown}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
