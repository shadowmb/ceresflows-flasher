import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Terminal,
  Plug,
  Unplug,
  RefreshCw,
  Send,
  Trash2,
  Copy,
  Check,
  AlertCircle,
  Zap,
  Cpu,
  Wifi,
} from 'lucide-react';
import { api } from '../services/api';
import { useI18n } from '../i18n';
import { InfoTip } from './InfoTip';
import type { CommandPreset, SerialMonitorStatus, SerialPort } from '../types';

export interface SerialLogEntry {
  ts: string;
  dir: 'rx' | 'tx' | 'sys';
  text: string;
}

interface Props {
  status: SerialMonitorStatus;
  lines: SerialLogEntry[];
  onClearLines: () => void;
  onStatusChange: (st: SerialMonitorStatus) => void;
}

const BAUD_RATES = [115200, 9600, 57600, 74880, 230400];

export const SerialMonitorView: React.FC<Props> = ({ status, lines, onClearLines, onStatusChange }) => {
  const { lang, t } = useI18n();
  const [ports, setPorts] = useState<SerialPort[]>([]);
  const [selectedPort, setSelectedPort] = useState(status.port || '');
  const [baud, setBaud] = useState(status.baud || 115200);
  const [dtr, setDtr] = useState(false);
  const [presets, setPresets] = useState<CommandPreset[]>([]);
  const [input, setInput] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [copied, setCopied] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  // Live parsed diagnostic snapshot from INFO / STATUS JSON responses
  const liveDiag = useMemo(() => {
    let model = '';
    let firmware = '';
    let ip = '';
    let mac = '';
    let mode = '';
    let uptimeSec: number | null = null;
    let capsCount = 0;
    let hasOTA = false;

    for (const l of lines) {
      if (l.dir !== 'rx' || !l.text.trim().startsWith('{')) continue;
      try {
        const obj = JSON.parse(l.text.trim());
        if (obj.model) model = String(obj.model);
        if (obj.firmware || obj.ver) firmware = String(obj.firmware || obj.ver);
        if (obj.ip) ip = String(obj.ip);
        if (obj.mac) mac = String(obj.mac);
        if (obj.mode) mode = String(obj.mode);
        if (typeof obj.up === 'number') uptimeSec = Math.floor(obj.up / 1000);
        if (Array.isArray(obj.capabilities)) capsCount = obj.capabilities.length;
        if (Array.isArray(obj.features) && obj.features.some((f: string) => String(f).toUpperCase() === 'OTA')) {
          hasOTA = true;
        }
      } catch {
        // ignore non-JSON serial lines
      }
    }
    if (!model && !ip && uptimeSec === null) return null;
    return { model, firmware, ip, mac, mode, uptimeSec, capsCount, hasOTA };
  }, [lines]);

  const loadPorts = async () => {
    try {
      const raw = await api.listPorts();
      const list = Array.isArray(raw) ? raw : [];
      setPorts(list);
      if (!selectedPort && list.length > 0) {
        setSelectedPort(list[0].address);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadPorts();
    api.getCommandPresets().then((p) => setPresets(Array.isArray(p) ? p : [])).catch(() => {});
    api.serialStatus().then(onStatusChange).catch(() => {});
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lines.length]);

  const handleConnect = async () => {
    if (!selectedPort) return;
    setErrMsg('');
    try {
      const st = await api.serialConnect(selectedPort, baud, dtr);
      onStatusChange(st);
    } catch (e: unknown) {
      setErrMsg(String(e));
    }
  };

  const handleDisconnect = async () => {
    setErrMsg('');
    try {
      const st = await api.serialDisconnect();
      onStatusChange(st);
    } catch (e: unknown) {
      setErrMsg(String(e));
    }
  };

  const handleSend = async (payload?: string) => {
    const line = (payload ?? input).trim();
    if (!line || !status.connected) return;
    setErrMsg('');
    try {
      await api.serialSend(line);
      if (payload === undefined) setInput('');
    } catch (e: unknown) {
      setErrMsg(String(e));
    }
  };

  const copyConsole = () => {
    const txt = lines.map((l) => `[${l.ts}] ${l.dir.toUpperCase()}: ${l.text}`).join('\n');
    navigator.clipboard.writeText(txt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Terminal className="w-5 h-5 text-emerald-400" /> {t('serial.title')}
        </h2>
        <p className="text-sm text-slate-400">{t('serial.subtitle')}</p>
      </div>

      {/* Connection Bar */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div className="min-w-[180px] flex-1">
          <label className="text-[11px] font-semibold uppercase text-slate-400 block mb-1">{t('serial.port')}</label>
          <div className="flex gap-1.5">
            <select
              disabled={status.connected}
              value={status.connected ? status.port || '' : selectedPort}
              onChange={(e) => setSelectedPort(e.target.value)}
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
            >
              {ports.length === 0 && <option value="">—</option>}
              {ports.map((p) => (
                <option key={p.address} value={p.address}>
                  {p.address} {p.vid_pid ? `(${p.vid_pid})` : ''} {p.product || ''}
                </option>
              ))}
            </select>
            <button
              disabled={status.connected}
              onClick={loadPorts}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="w-32">
          <label className="text-[11px] font-semibold uppercase text-slate-400 block mb-1">{t('serial.baud')}</label>
          <select
            disabled={status.connected}
            value={status.connected ? status.baud || baud : baud}
            onChange={(e) => setBaud(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white font-mono focus:outline-none focus:border-emerald-500 disabled:opacity-60"
          >
            {BAUD_RATES.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 pb-2">
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              disabled={status.connected}
              checked={dtr}
              onChange={(e) => setDtr(e.target.checked)}
              className="accent-emerald-500 w-4 h-4"
            />
            {t('serial.dtr')}
          </label>
          <InfoTip text={t('help.dtr_reset')} />
        </div>

        {status.connected ? (
          <button
            onClick={handleDisconnect}
            className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Unplug className="w-4 h-4" /> {t('serial.disconnect')}
          </button>
        ) : (
          <button
            disabled={!selectedPort}
            onClick={handleConnect}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plug className="w-4 h-4" /> {t('serial.connect')}
          </button>
        )}
      </div>

      {errMsg && (
        <div className="bg-rose-500/10 border border-rose-500/40 rounded-xl px-4 py-2.5 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errMsg}</span>
        </div>
      )}

      {/* Quick Test Commands */}
      {presets.length > 0 && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-2.5">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-emerald-400" /> {t('serial.quick_commands')}
            <InfoTip text={t('help.quick_commands')} />
          </div>
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => (
              <button
                key={p.id}
                disabled={!status.connected}
                title={lang === 'bg' ? p.description_bg : p.description_en}
                onClick={() => handleSend(p.payload)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  p.danger
                    ? 'bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/35 text-rose-300'
                    : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-emerald-300'
                }`}
              >
                {lang === 'bg' ? p.label_bg : p.label_en}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Live Controller Diagnostic Card (auto-parsed from INFO / STATUS) */}
      {liveDiag && (
        <div className="bg-emerald-500/10 border border-emerald-500/35 rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <span className="text-slate-400 block text-[10px] uppercase">Controller</span>
            <span className="font-bold text-white flex items-center gap-1.5 mt-0.5">
              <Cpu className="w-3.5 h-3.5 text-emerald-400" /> {liveDiag.model || '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px] uppercase">Firmware / Mode</span>
            <span className="font-mono text-emerald-300 mt-0.5 block">
              {liveDiag.firmware ? `v${liveDiag.firmware}` : '—'}
              {liveDiag.mode ? ` · ${liveDiag.mode}` : ''}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px] uppercase">WiFi IP / MAC</span>
            <span className="font-mono text-sky-300 flex items-center gap-1 mt-0.5">
              {liveDiag.ip && <Wifi className="w-3.5 h-3.5" />}
              {liveDiag.ip || 'Serial'} {liveDiag.mac ? `(${liveDiag.mac})` : ''}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px] uppercase">Uptime / Capabilities</span>
            <span className="font-mono text-slate-200 mt-0.5 block">
              {liveDiag.uptimeSec !== null ? `${liveDiag.uptimeSec}s` : '—'}
              {liveDiag.capsCount > 0 ? ` · ${liveDiag.capsCount} cmds` : ''}
              {liveDiag.hasOTA ? ' · OTA' : ''}
            </span>
          </div>
        </div>
      )}

      {/* Console Output */}
      <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden flex flex-col">
        <div className="px-4 py-2.5 bg-slate-900/80 border-b border-slate-800 flex items-center justify-between">
          <span className="text-xs font-mono flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${status.connected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`} />
            <span className={status.connected ? 'text-emerald-300' : 'text-slate-400'}>
              {status.connected ? `${t('serial.connected')} (${status.port} @ ${status.baud})` : t('serial.disconnected')}
            </span>
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={copyConsole}
              className="text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? t('step3.copied') : t('step3.copy_log')}
            </button>
            <button
              onClick={onClearLines}
              className="text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> {t('serial.clear')}
            </button>
          </div>
        </div>

        <div className="p-4 h-80 overflow-y-auto font-mono text-xs space-y-1">
          {lines.length === 0 ? (
            <div className="text-slate-500 h-full flex items-center justify-center text-center">
              {t('serial.empty_console')}
            </div>
          ) : (
            lines.map((l, idx) => (
              <div key={idx} className="flex gap-2 leading-relaxed">
                <span className="text-slate-600 shrink-0">{l.ts}</span>
                <span
                  className={
                    l.dir === 'tx'
                      ? 'text-emerald-400 font-semibold break-all'
                      : l.dir === 'sys'
                        ? 'text-amber-400 break-all'
                        : 'text-slate-200 break-all'
                  }
                >
                  {l.dir === 'tx' ? '→ ' : l.dir === 'rx' ? '← ' : '• '}
                  {l.text}
                </span>
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>

        <div className="p-3 border-t border-slate-800 bg-slate-900/50 flex gap-2">
          <input
            disabled={!status.connected}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSend()}
            placeholder={t('serial.input_placeholder')}
            className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 font-mono text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
          />
          <button
            disabled={!status.connected || !input.trim()}
            onClick={() => handleSend()}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" /> {t('serial.send')}
          </button>
        </div>
      </div>

      <p className="text-[11px] text-slate-500">{t('serial.auto_disconnect_note')}</p>
    </div>
  );
};
