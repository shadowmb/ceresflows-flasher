import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Radar,
  Wifi,
  RefreshCw,
  Loader2,
  Send,
  Copy,
  Check,
  Trash2,
  Zap,
  BookOpen,
  Cpu,
  Activity,
  CheckCircle2,
  AlertCircle,
  Search,
  Terminal,
  Sliders,
  Plus,
} from 'lucide-react';
import { api } from '../services/api';
import { useI18n } from '../i18n';
import { InfoTip } from './InfoTip';
import type { Board, CommandPreset, DiscoveredController, NetworkInterface } from '../types';

interface Props {
  boards: Board[];
  onOpenDossier: (board: Board) => void;
  onFlashOTA: (target: { boardId?: string; ip: string; port: number }) => void;
}

interface ConsoleEntry {
  ts: string;
  dir: 'tx' | 'rx' | 'err';
  text: string;
  rttMs?: number;
}

interface StatusInfo {
  status?: string;
  up?: number;
  ttlCmds?: number;
  ttlKeys?: Record<string, unknown>;
}

function nowTS(): string {
  return new Date().toTimeString().slice(0, 8);
}

function formatUptime(ms?: number): string {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  const totalSec = Math.floor(ms / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

function matchBoard(model: string, boards: Board[]): Board | null {
  if (!model) return null;
  const norm = model.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const b of boards) {
    const bn = b.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const bi = b.id.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (bn === norm || bi === norm || bn.includes(norm) || norm.includes(bi)) {
      return b;
    }
    if (b.detect_patterns?.some((p) => model.toLowerCase().includes(p.toLowerCase()))) {
      return b;
    }
  }
  return null;
}

function extractPresetCmd(payload: string): string | null {
  const trimmed = payload.trim();
  if (trimmed === 'CLEAR_WIFI') return 'CLEAR_WIFI';
  if (!trimmed.startsWith('{')) return null;
  try {
    const obj = JSON.parse(trimmed) as { cmd?: string };
    return obj.cmd || null;
  } catch {
    return null;
  }
}

export const NetworkScannerView: React.FC<Props> = ({ boards, onOpenDossier, onFlashOTA }) => {
  const { lang, t } = useI18n();

  const [interfaces, setInterfaces] = useState<NetworkInterface[]>([]);
  const [broadcastAddr, setBroadcastAddr] = useState('255.255.255.255');
  const [startPort, setStartPort] = useState(8888);
  const [endPort, setEndPort] = useState(8890);
  const [directIP, setDirectIP] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [hasScanned, setHasScanned] = useState(false);

  const [devices, setDevices] = useState<DiscoveredController[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [presets, setPresets] = useState<CommandPreset[]>([]);

  // Inspector state for selected controller
  const [statusInfo, setStatusInfo] = useState<StatusInfo | null>(null);
  const [refreshingInfo, setRefreshingInfo] = useState(false);
  const [copiedSnapshot, setCopiedSnapshot] = useState(false);

  // Bus scanners
  const [i2cSda, setI2cSda] = useState('');
  const [i2cScl, setI2cScl] = useState('');
  const [i2cBusy, setI2cBusy] = useState(false);
  const [i2cFound, setI2cFound] = useState<number[] | null>(null);
  const [i2cError, setI2cError] = useState('');

  const [owPin, setOwPin] = useState('4');
  const [owBusy, setOwBusy] = useState(false);
  const [owFound, setOwFound] = useState<string[] | null>(null);
  const [owError, setOwError] = useState('');

  const [mbRx, setMbRx] = useState('16');
  const [mbTx, setMbTx] = useState('17');
  const [mbBaud, setMbBaud] = useState(9600);
  const [mbFrom, setMbFrom] = useState(1);
  const [mbTo, setMbTo] = useState(32);
  const [mbFC, setMbFC] = useState<1 | 3 | 4>(3);
  const [mbBusy, setMbBusy] = useState(false);
  const [mbFound, setMbFound] = useState<number[] | null>(null);
  const [mbError, setMbError] = useState('');

  // Quick Pin / Relay Tester
  const [pinNum, setPinNum] = useState('0');
  const [pinCmd, setPinCmd] = useState<'ANALOG' | 'DIGITAL_READ' | 'RELAY_SET' | 'DIGITAL_WRITE'>('ANALOG');
  const [pinState, setPinState] = useState<0 | 1>(1);
  const [pinTTL, setPinTTL] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinResult, setPinResult] = useState('');

  // UDP Console
  const [customInput, setCustomInput] = useState('');
  const [sendingCmd, setSendingCmd] = useState(false);
  const [consoleLog, setConsoleLog] = useState<ConsoleEntry[]>([]);
  const [copiedConsole, setCopiedConsole] = useState(false);
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.networkInterfaces().then((list) => setInterfaces(Array.isArray(list) ? list : [])).catch(() => {});
    api.getCommandPresets().then((list) => setPresets(Array.isArray(list) ? list : [])).catch(() => {});
  }, []);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [consoleLog.length]);

  const selected = useMemo(
    () => devices.find((d) => `${d.ip}:${d.port}` === selectedKey) || null,
    [devices, selectedKey]
  );

  const matchedBoard = useMemo(
    () => (selected ? matchBoard(selected.model, boards) : null),
    [selected, boards]
  );

  // Auto-fill default I2C and UART/Modbus pins from the matched board's template
  useEffect(() => {
    const dp = matchedBoard?.default_pins;
    if (!dp) return;
    setI2cSda(typeof dp.i2c_sda === 'number' ? String(dp.i2c_sda) : '');
    setI2cScl(typeof dp.i2c_scl === 'number' ? String(dp.i2c_scl) : '');
    if (typeof dp.uart_rx === 'number') setMbRx(String(dp.uart_rx));
    if (typeof dp.uart_tx === 'number') setMbTx(String(dp.uart_tx));
  }, [selectedKey, matchedBoard?.id]);

  const capSet = useMemo(() => {
    const s = new Set<string>();
    selected?.commands?.forEach((c) => s.add(c.toUpperCase()));
    return s;
  }, [selected]);

  const capabilityDiff = useMemo(() => {
    const compiled = selected?.commands || [];
    const expected = matchedBoard?.commands?.map((c) => c.id) || [];
    const missing = expected.filter((id) => !capSet.has(id.toUpperCase()));
    return { compiled, missing };
  }, [selected, matchedBoard, capSet]);

  const appendLog = (entry: ConsoleEntry) => {
    setConsoleLog((prev) => [...prev.slice(-250), entry]);
  };

  const runScan = async (overrideDirectIP?: string) => {
    setScanning(true);
    setScanError('');
    try {
      const list = await api.networkScan({
        start_port: startPort,
        end_port: overrideDirectIP ? startPort : endPort,
        broadcast_addr: broadcastAddr,
        direct_ip: overrideDirectIP || '',
        timeout_ms: 2500,
      });
      setHasScanned(true);
      const arr = Array.isArray(list) ? list : [];
      if (overrideDirectIP) {
        setDevices((prev) => {
          const map = new Map(prev.map((d) => [`${d.ip}:${d.port}`, d]));
          arr.forEach((d) => map.set(`${d.ip}:${d.port}`, d));
          return Array.from(map.values());
        });
        if (arr[0]) {
          const key = `${arr[0].ip}:${arr[0].port}`;
          setSelectedKey(key);
          void inspectController(arr[0]);
        }
      } else {
        setDevices(arr);
        if (arr.length > 0 && !arr.some((d) => `${d.ip}:${d.port}` === selectedKey)) {
          const key = `${arr[0].ip}:${arr[0].port}`;
          setSelectedKey(key);
          void inspectController(arr[0]);
        }
      }
    } catch (e: unknown) {
      setScanError(String(e instanceof Error ? e.message : e));
    } finally {
      setScanning(false);
    }
  };

  const inspectController = async (ctrl: DiscoveredController) => {
    setRefreshingInfo(true);
    setStatusInfo(null);
    setI2cFound(null);
    setI2cError('');
    setOwFound(null);
    setOwError('');
    setMbFound(null);
    setMbError('');
    setPinResult('');
    try {
      const infoRes = await api.networkCommand({
        ip: ctrl.ip,
        port: ctrl.port,
        payload: '{"id":2,"cmd":"INFO"}',
        timeout_ms: 2500,
      });
      if (infoRes.parsed) {
        const p = infoRes.parsed;
        const caps = Array.isArray(p.capabilities)
          ? p.capabilities.map(String)
          : Array.isArray(p.commands)
          ? p.commands.map(String)
          : ctrl.commands || [];
        const feats = Array.isArray(p.features) ? p.features.map(String) : ctrl.features || [];
        const updated: DiscoveredController = {
          ...ctrl,
          model: typeof p.model === 'string' && p.model ? p.model : ctrl.model,
          version:
            (typeof p.firmware === 'string' && p.firmware) ||
            (typeof p.ver === 'string' && p.ver) ||
            ctrl.version,
          mac: typeof p.mac === 'string' && p.mac ? p.mac : ctrl.mac,
          mode: typeof p.mode === 'string' ? p.mode : ctrl.mode,
          commands: caps,
          features: feats,
          supports_ota:
            feats.some((f) => f.toUpperCase() === 'OTA' || f.toUpperCase() === 'OTA_UPDATE') ||
            caps.some((c) => c.toUpperCase() === 'OTA' || c.toUpperCase() === 'OTA_UPDATE') ||
            ctrl.supports_ota,
          rtt_ms: infoRes.rtt_ms,
        };
        setDevices((prev) =>
          prev.map((d) => (d.ip === ctrl.ip && d.port === ctrl.port ? updated : d))
        );
      }
    } catch {
      // keep existing discovery metadata
    }
    try {
      const stRes = await api.networkCommand({
        ip: ctrl.ip,
        port: ctrl.port,
        payload: '{"id":3,"cmd":"STATUS"}',
        timeout_ms: 2500,
      });
      if (stRes.parsed) {
        setStatusInfo({
          status: typeof stRes.parsed.status === 'string' ? stRes.parsed.status : undefined,
          up: typeof stRes.parsed.up === 'number' ? stRes.parsed.up : undefined,
          ttlCmds: typeof stRes.parsed.ttlCmds === 'number' ? stRes.parsed.ttlCmds : undefined,
          ttlKeys:
            stRes.parsed.ttlKeys && typeof stRes.parsed.ttlKeys === 'object'
              ? (stRes.parsed.ttlKeys as Record<string, unknown>)
              : undefined,
        });
      }
    } catch {
      // STATUS optional
    } finally {
      setRefreshingInfo(false);
    }
  };

  const sendRawUDP = async (payload: string, timeoutMs?: number) => {
    if (!selected || !payload.trim()) return;
    const trimmed = payload.trim();
    setSendingCmd(true);
    appendLog({ ts: nowTS(), dir: 'tx', text: trimmed });
    try {
      const res = await api.networkCommand({
        ip: selected.ip,
        port: selected.port,
        payload: trimmed,
        timeout_ms: timeoutMs,
      });
      appendLog({ ts: nowTS(), dir: 'rx', text: res.reply, rttMs: res.rtt_ms });
      return res;
    } catch (e: unknown) {
      appendLog({ ts: nowTS(), dir: 'err', text: String(e instanceof Error ? e.message : e) });
      return null;
    } finally {
      setSendingCmd(false);
    }
  };

  const handleI2CScan = async () => {
    if (!selected) return;
    setI2cBusy(true);
    setI2cError('');
    setI2cFound(null);
    const body: Record<string, unknown> = { id: 20, cmd: 'I2C_SCAN' };
    if (i2cSda.trim() !== '') body.sda = Number(i2cSda);
    if (i2cScl.trim() !== '') body.scl = Number(i2cScl);
    const res = await sendRawUDP(JSON.stringify(body));
    setI2cBusy(false);
    if (!res?.parsed) {
      setI2cError(t('network.no_response'));
      return;
    }
    if (res.parsed.ok === 0) {
      setI2cError(String(res.parsed.error || 'I2C_SCAN failed'));
      return;
    }
    const found = Array.isArray(res.parsed.found) ? res.parsed.found.map(Number) : [];
    setI2cFound(found);
  };

  const handleOneWireScan = async () => {
    if (!selected || owPin.trim() === '') return;
    setOwBusy(true);
    setOwError('');
    setOwFound(null);
    const payload = JSON.stringify({ id: 21, cmd: 'ONEWIRE_SCAN', args: [Number(owPin)] });
    const res = await sendRawUDP(payload);
    setOwBusy(false);
    if (!res?.parsed) {
      setOwError(t('network.no_response'));
      return;
    }
    if (res.parsed.ok === 0) {
      setOwError(String(res.parsed.error || 'ERR_NO_DEVICES'));
      return;
    }
    const results = res.parsed.results as Record<string, string[]> | undefined;
    const roms: string[] = [];
    if (results && typeof results === 'object') {
      Object.values(results).forEach((arr) => {
        if (Array.isArray(arr)) arr.forEach((r) => roms.push(String(r)));
      });
    }
    setOwFound(roms);
  };

  const handleModbusScan = async () => {
    if (!selected || mbRx.trim() === '' || mbTx.trim() === '') return;
    setMbBusy(true);
    setMbError('');
    setMbFound(null);
    const count = Math.max(1, mbTo - mbFrom + 1);
    const estTimeoutMs = Math.max(12000, count * 350 + 3000);
    const payload = JSON.stringify({
      id: 22,
      cmd: 'MODBUS_SCAN',
      params: {
        rx: Number(mbRx),
        tx: Number(mbTx),
        baud: mbBaud,
        rangeFrom: mbFrom,
        rangeTo: mbTo,
        probeFC: mbFC,
      },
    });
    const res = await sendRawUDP(payload, estTimeoutMs);
    setMbBusy(false);
    if (!res?.parsed) {
      setMbError(t('network.no_response'));
      return;
    }
    if (res.parsed.ok === 0) {
      setMbError(String(res.parsed.error || 'MODBUS_SCAN failed'));
      return;
    }
    const found = Array.isArray(res.parsed.found) ? res.parsed.found.map(Number) : [];
    setMbFound(found);
  };

  const handleQuickPinTest = async () => {
    if (!selected || pinNum.trim() === '') return;
    setPinBusy(true);
    setPinResult('');
    const pin = Number(pinNum);
    let args: number[] = [pin];
    if (pinCmd === 'RELAY_SET' || pinCmd === 'DIGITAL_WRITE') {
      args = pinTTL.trim() !== '' && Number(pinTTL) > 0 ? [pin, pinState, Number(pinTTL)] : [pin, pinState];
    }
    const payload = JSON.stringify({ id: 30, cmd: pinCmd, args });
    const res = await sendRawUDP(payload);
    setPinBusy(false);
    if (!res?.parsed) {
      setPinResult(t('network.no_response'));
      return;
    }
    if (res.parsed.ok === 0) {
      setPinResult(`Error: ${String(res.parsed.error || 'Failed')}`);
      return;
    }
    if (typeof res.parsed.value !== 'undefined') {
      setPinResult(`Value = ${String(res.parsed.value)} (${res.rtt_ms} ms)`);
    } else {
      setPinResult(`OK (${res.rtt_ms} ms)`);
    }
  };

  const handleCopySnapshot = () => {
    if (!selected) return;
    const snapshot = {
      timestamp: new Date().toISOString(),
      controller: selected,
      matched_board_id: matchedBoard?.id || null,
      status: statusInfo,
      compiled_commands: capabilityDiff.compiled,
      missing_commands: capabilityDiff.missing,
      i2c_found: i2cFound?.map((a) => `0x${a.toString(16).toUpperCase().padStart(2, '0')} (${a})`) || null,
      onewire_found: owFound,
      modbus_found: mbFound,
    };
    navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
    setCopiedSnapshot(true);
    setTimeout(() => setCopiedSnapshot(false), 1800);
  };

  const handleCopyConsole = () => {
    const text = consoleLog.map((l) => `[${l.ts}] ${l.dir.toUpperCase()}: ${l.text}`).join('\n');
    navigator.clipboard.writeText(text);
    setCopiedConsole(true);
    setTimeout(() => setCopiedConsole(false), 1500);
  };

  const hasI2C = capSet.has('I2C_SCAN');
  const hasOneWire = capSet.has('ONEWIRE_SCAN');
  const hasModbus = capSet.has('MODBUS_SCAN');

  return (
    <div className="space-y-4">
      {/* Header & Scan Controls */}
      <section className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-white flex items-center gap-2">
              <Radar className="w-5 h-5 text-sky-400" />
              {t('network.title')}
              <InfoTip text={t('help.network_scanner')} />
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">{t('network.subtitle')}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
              {t('network.interface')}
            </label>
            <select
              value={broadcastAddr}
              onChange={(e) => setBroadcastAddr(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500"
            >
              <option value="255.255.255.255">{t('network.all_interfaces')} (255.255.255.255)</option>
              {interfaces.map((iface) => (
                <option key={`${iface.name}-${iface.address}`} value={iface.broadcast}>
                  {iface.address} ({iface.name}) → {iface.broadcast}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
                {t('network.port_from')}
              </label>
              <input
                type="number"
                value={startPort}
                onChange={(e) => setStartPort(Number(e.target.value) || 8888)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-sky-500"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold block">
                {t('network.port_to')}
              </label>
              <input
                type="number"
                value={endPort}
                onChange={(e) => setEndPort(Number(e.target.value) || 8890)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div className="md:col-span-2">
            <button
              onClick={() => runScan()}
              disabled={scanning}
              className="w-full px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Radar className="w-4 h-4" />}
              {scanning ? t('network.scanning') : t('network.scan_btn')}
            </button>
          </div>

          <div className="md:col-span-3 flex gap-1.5">
            <input
              type="text"
              value={directIP}
              onChange={(e) => setDirectIP(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && directIP.trim() && runScan(directIP.trim())}
              placeholder={t('network.direct_ip_placeholder')}
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-sky-500"
            />
            <button
              onClick={() => directIP.trim() && runScan(directIP.trim())}
              disabled={scanning || !directIP.trim()}
              title={t('network.probe_ip')}
              className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> IP
            </button>
          </div>
        </div>

        {scanError && (
          <div className="p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{scanError}</span>
          </div>
        )}
      </section>

      {/* Main 2-column Discovery List + Controller Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Discovered LAN Controllers */}
        <section className="lg:col-span-4 bg-slate-900/90 border border-slate-800 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Wifi className="w-3.5 h-3.5 text-sky-400" />
              {t('network.discovered')} ({devices.length})
            </h3>
          </div>

          {devices.length === 0 ? (
            <div className="p-6 text-center rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-2">
              <Radar className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-xs text-slate-400">
                {hasScanned ? t('network.none_found') : t('network.click_scan_hint')}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {devices.map((d) => {
                const key = `${d.ip}:${d.port}`;
                const isSel = key === selectedKey;
                return (
                  <button
                    key={key}
                    onClick={() => {
                      setSelectedKey(key);
                      setConsoleLog([]);
                      void inspectController(d);
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition cursor-pointer ${
                      isSel
                        ? 'bg-sky-500/15 border-sky-500/60'
                        : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white truncate">{d.model || 'CeresFlows Controller'}</span>
                      {d.supports_ota && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-semibold shrink-0">
                          OTA
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] font-mono text-slate-400">
                      <span>
                        {d.ip}:{d.port}
                      </span>
                      <span>{d.rtt_ms ? `${d.rtt_ms} ms` : ''}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                      <span className="font-mono">{d.mac || '—'}</span>
                      <span className="text-emerald-400 font-mono">{d.version ? `v${d.version}` : ''}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Controller Inspector */}
        <section className="lg:col-span-8 space-y-4">
          {!selected ? (
            <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-10 text-center space-y-2">
              <Cpu className="w-10 h-10 text-slate-600 mx-auto" />
              <p className="text-sm text-slate-400">{t('network.select_controller')}</p>
            </div>
          ) : (
            <>
              {/* Controller Summary & Actions */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg font-bold text-white">{selected.model || 'Unknown Controller'}</h3>
                      {selected.version && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-mono">
                          v{selected.version}
                        </span>
                      )}
                      {selected.supports_ota && (
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/40 text-sky-300 text-xs font-semibold">
                          WiFi OTA
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono text-slate-400 mt-1">
                      {selected.ip}:{selected.port} {selected.mac ? `• MAC ${selected.mac}` : ''}{' '}
                      {selected.rtt_ms ? `• ${selected.rtt_ms} ms` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => inspectController(selected)}
                      disabled={refreshingInfo}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingInfo ? 'animate-spin' : ''}`} />
                      {t('network.refresh')}
                    </button>
                    {selected.supports_ota && (
                      <button
                        onClick={() =>
                          onFlashOTA({
                            boardId: matchedBoard?.id,
                            ip: selected.ip,
                            port: selected.port,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <Zap className="w-3.5 h-3.5" /> {t('network.flash_ota')}
                      </button>
                    )}
                    {matchedBoard && (
                      <button
                        onClick={() => onOpenDossier(matchedBoard)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-emerald-400" /> {t('network.open_dossier')}
                      </button>
                    )}
                    <button
                      onClick={handleCopySnapshot}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedSnapshot ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedSnapshot ? t('network.copied') : t('network.copy_snapshot')}
                    </button>
                  </div>
                </div>

                {/* Live STATUS Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5">
                    <span className="text-[10px] uppercase text-slate-500 block">{t('network.uptime')}</span>
                    <span className="font-mono text-slate-200 font-semibold">{formatUptime(statusInfo?.up)}</span>
                  </div>
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5">
                    <span className="text-[10px] uppercase text-slate-500 block">{t('network.mode')}</span>
                    <span className="font-mono text-slate-200 font-semibold">{selected.mode || 'always_on'}</span>
                  </div>
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5">
                    <span className="text-[10px] uppercase text-slate-500 block">{t('network.features')}</span>
                    <span className="font-mono text-sky-300 font-semibold">
                      {selected.features?.length ? selected.features.join(', ') : '—'}
                    </span>
                  </div>
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5">
                    <span className="text-[10px] uppercase text-slate-500 block">{t('network.ttl_active')}</span>
                    <span className="font-mono text-slate-200 font-semibold">
                      {typeof statusInfo?.ttlCmds === 'number' ? statusInfo.ttlCmds : '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Capability Diff: Compiled vs Missing */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-emerald-400" />
                    {t('network.capabilities_title')}
                    <InfoTip text={t('help.capability_diff')} />
                  </h4>
                  <span className="text-[11px] text-slate-400">
                    {capabilityDiff.compiled.length} {t('network.compiled_count')}
                    {matchedBoard ? ` / ${capabilityDiff.missing.length} ${t('network.missing_count')}` : ''}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] text-emerald-400 font-semibold block mb-1.5">
                    {t('network.compiled_cmds')}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {capabilityDiff.compiled.length === 0 ? (
                      <span className="text-xs text-slate-500">—</span>
                    ) : (
                      capabilityDiff.compiled.map((cmd) => (
                        <span
                          key={cmd}
                          className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-[11px] flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3 h-3" /> {cmd}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                {matchedBoard && capabilityDiff.missing.length > 0 && (
                  <div className="pt-2 border-t border-slate-800">
                    <span className="text-[11px] text-amber-400 font-semibold block mb-1.5">
                      {t('network.missing_cmds')} ({matchedBoard.name})
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {capabilityDiff.missing.map((cmd) => (
                        <span
                          key={cmd}
                          className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300/90 font-mono text-[11px]"
                        >
                          {cmd}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Hardware Bus Scanners & Quick Pin/Relay Tester */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Sliders className="w-4 h-4 text-sky-400" />
                  {t('network.hw_tools_title')}
                  <InfoTip text={t('help.hw_bus_tools')} />
                </h4>

                {/* I2C & OneWire Row */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* I2C Scanner */}
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                        <Search className="w-3.5 h-3.5 text-sky-400" /> I2C_SCAN
                      </span>
                      {!hasI2C && <span className="text-[10px] text-amber-400">{t('network.not_compiled')}</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        value={i2cSda}
                        onChange={(e) => setI2cSda(e.target.value)}
                        placeholder="SDA (auto)"
                        className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                      />
                      <input
                        type="number"
                        value={i2cScl}
                        onChange={(e) => setI2cScl(e.target.value)}
                        placeholder="SCL (auto)"
                        className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                      />
                      <button
                        onClick={handleI2CScan}
                        disabled={i2cBusy || !hasI2C}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-sky-600/80 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        {i2cBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                        {t('network.scan_i2c')}
                      </button>
                    </div>
                    {i2cError && <p className="text-[11px] text-rose-400">{i2cError}</p>}
                    {i2cFound && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {i2cFound.length === 0 ? (
                          <span className="text-[11px] text-slate-500">{t('network.no_devices_bus')}</span>
                        ) : (
                          i2cFound.map((addr) => (
                            <span
                              key={addr}
                              className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-500/40 text-sky-200 font-mono text-[11px]"
                            >
                              0x{addr.toString(16).toUpperCase().padStart(2, '0')} ({addr})
                            </span>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  {/* OneWire Scanner */}
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                        <Search className="w-3.5 h-3.5 text-emerald-400" /> ONEWIRE_SCAN
                      </span>
                      {!hasOneWire && <span className="text-[10px] text-amber-400">{t('network.not_compiled')}</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        value={owPin}
                        onChange={(e) => setOwPin(e.target.value)}
                        placeholder="GPIO Pin"
                        className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                      />
                      <button
                        onClick={handleOneWireScan}
                        disabled={owBusy || !hasOneWire || !owPin.trim()}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        {owBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                        {t('network.scan_onewire')}
                      </button>
                    </div>
                    {owError && <p className="text-[11px] text-rose-400">{owError}</p>}
                    {owFound && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {owFound.length === 0 ? (
                          <span className="text-[11px] text-slate-500">{t('network.no_devices_bus')}</span>
                        ) : (
                          owFound.map((rom) => (
                            <span
                              key={rom}
                              className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 font-mono text-[11px]"
                            >
                              {rom}
                            </span>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Modbus RTU Scanner */}
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <Search className="w-3.5 h-3.5 text-amber-400" /> MODBUS_SCAN
                      {matchedBoard?.default_pins?.uart_label && (
                        <span className="text-[10px] font-normal text-sky-300 bg-sky-500/10 border border-sky-500/30 px-1.5 py-0.5 rounded">
                          {matchedBoard.default_pins.uart_label}
                        </span>
                      )}
                    </span>
                    {!hasModbus && <span className="text-[10px] text-amber-400">{t('network.not_compiled')}</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400 uppercase">RX</span>
                      <input
                        type="number"
                        value={mbRx}
                        onChange={(e) => setMbRx(e.target.value)}
                        className="w-16 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400 uppercase">TX</span>
                      <input
                        type="number"
                        value={mbTx}
                        onChange={(e) => setMbTx(e.target.value)}
                        className="w-16 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                      />
                    </div>
                    <select
                      value={mbBaud}
                      onChange={(e) => setMbBaud(Number(e.target.value))}
                      className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                    >
                      {[4800, 9600, 19200, 38400, 57600, 115200].map((b) => (
                        <option key={b} value={b}>
                          {b} baud
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-slate-400 uppercase">ID</span>
                      <input
                        type="number"
                        min={1}
                        max={247}
                        value={mbFrom}
                        onChange={(e) => setMbFrom(Math.max(1, Number(e.target.value) || 1))}
                        className="w-14 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                      />
                      <span className="text-slate-500 text-xs">–</span>
                      <input
                        type="number"
                        min={1}
                        max={247}
                        value={mbTo}
                        onChange={(e) => setMbTo(Math.min(247, Number(e.target.value) || 32))}
                        className="w-14 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                      />
                    </div>
                    <select
                      value={mbFC}
                      onChange={(e) => setMbFC(Number(e.target.value) as 1 | 3 | 4)}
                      className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-white"
                    >
                      <option value={3}>FC03 (Holding)</option>
                      <option value={4}>FC04 (Input)</option>
                      <option value={1}>FC01 (Coils / Relays)</option>
                    </select>
                    <button
                      onClick={handleModbusScan}
                      disabled={mbBusy || !hasModbus || !mbRx.trim() || !mbTx.trim()}
                      className="px-3 py-1.5 rounded-lg bg-amber-600/85 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {mbBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                      {mbBusy ? t('network.scanning') : t('network.scan_modbus')}
                    </button>
                  </div>
                  {mbError && <p className="text-[11px] text-rose-400">{mbError}</p>}
                  {mbFound && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {mbFound.length === 0 ? (
                        <span className="text-[11px] text-slate-500">{t('network.no_devices_bus')}</span>
                      ) : (
                        mbFound.map((id) => (
                          <span
                            key={id}
                            className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200 font-mono text-[11px]"
                          >
                            Slave ID: {id}
                          </span>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Quick Pin / Relay Tester */}
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                  <span className="text-xs font-bold text-slate-200 block">{t('network.pin_tester_title')}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={pinCmd}
                      onChange={(e) => setPinCmd(e.target.value as typeof pinCmd)}
                      className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    >
                      <option value="ANALOG">ANALOG</option>
                      <option value="DIGITAL_READ">DIGITAL_READ</option>
                      <option value="RELAY_SET">RELAY_SET</option>
                      <option value="DIGITAL_WRITE">DIGITAL_WRITE</option>
                    </select>
                    <input
                      type="number"
                      value={pinNum}
                      onChange={(e) => setPinNum(e.target.value)}
                      placeholder="Pin"
                      className="w-20 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                    {(pinCmd === 'RELAY_SET' || pinCmd === 'DIGITAL_WRITE') && (
                      <>
                        <select
                          value={pinState}
                          onChange={(e) => setPinState(Number(e.target.value) as 0 | 1)}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                        >
                          <option value={1}>HIGH (1)</option>
                          <option value={0}>LOW (0)</option>
                        </select>
                        <input
                          type="number"
                          value={pinTTL}
                          onChange={(e) => setPinTTL(e.target.value)}
                          placeholder="TTL ms (opt)"
                          className="w-28 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                        />
                      </>
                    )}
                    <button
                      onClick={handleQuickPinTest}
                      disabled={pinBusy || !pinNum.trim()}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {pinBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      {t('network.run_pin_cmd')}
                    </button>
                    {pinResult && (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-emerald-300">
                        {pinResult}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* UDP Command Console */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Terminal className="w-4 h-4 text-emerald-400" />
                    {t('network.console_title')}
                  </h4>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={handleCopyConsole}
                      disabled={consoleLog.length === 0}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer"
                    >
                      {copiedConsole ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      {copiedConsole ? t('network.copied') : t('network.copy_log')}
                    </button>
                    <button
                      onClick={() => setConsoleLog([])}
                      disabled={consoleLog.length === 0}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[11px] text-slate-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> {t('serial.clear')}
                    </button>
                  </div>
                </div>

                {/* Preset Buttons */}
                <div className="flex flex-wrap gap-1.5">
                  {presets.map((p) => {
                    const cmdName = extractPresetCmd(p.payload);
                    const supported = !cmdName || capSet.size === 0 || capSet.has(cmdName.toUpperCase());
                    return (
                      <button
                        key={p.id}
                        onClick={() => sendRawUDP(p.payload)}
                        disabled={sendingCmd || !supported}
                        title={`${lang === 'bg' ? p.description_bg || p.description_en : p.description_en || ''}\n${p.payload}`}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer disabled:opacity-35 ${
                          p.danger
                            ? 'bg-rose-500/10 border-rose-500/40 text-rose-300 hover:bg-rose-500/20'
                            : 'bg-slate-950 border-slate-700 text-slate-200 hover:border-sky-500/50 hover:text-sky-300'
                        }`}
                      >
                        {lang === 'bg' ? p.label_bg : p.label_en}
                      </button>
                    );
                  })}
                </div>

                {/* Live TX/RX Log */}
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 h-52 overflow-y-auto font-mono text-xs space-y-1.5">
                  {consoleLog.length === 0 ? (
                    <p className="text-slate-600 text-center py-12">{t('network.console_empty')}</p>
                  ) : (
                    consoleLog.map((entry, idx) => (
                      <div key={idx} className="leading-relaxed break-all">
                        <span className="text-slate-600 mr-2">[{entry.ts}]</span>
                        <span
                          className={
                            entry.dir === 'tx'
                              ? 'text-sky-400 font-semibold mr-1.5'
                              : entry.dir === 'err'
                              ? 'text-rose-400 font-semibold mr-1.5'
                              : 'text-emerald-400 font-semibold mr-1.5'
                          }
                        >
                          {entry.dir === 'tx' ? '→' : entry.dir === 'err' ? '!' : '←'}
                        </span>
                        <span className={entry.dir === 'err' ? 'text-rose-300' : 'text-slate-200'}>{entry.text}</span>
                        {entry.rttMs && <span className="ml-2 text-[10px] text-slate-500">({entry.rttMs} ms)</span>}
                      </div>
                    ))
                  )}
                  <div ref={logEndRef} />
                </div>

                {/* Custom JSON Input */}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && customInput.trim()) {
                        void sendRawUDP(customInput);
                        setCustomInput('');
                      }
                    }}
                    placeholder={t('serial.input_placeholder')}
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-sky-500"
                  />
                  <button
                    onClick={() => {
                      if (!customInput.trim()) return;
                      void sendRawUDP(customInput);
                      setCustomInput('');
                    }}
                    disabled={sendingCmd || !customInput.trim()}
                    className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" /> {t('serial.send')}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};
