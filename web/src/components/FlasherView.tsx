import React, { useEffect, useRef, useState } from 'react';
import {
  UploadCloud,
  ClipboardPaste,
  FileCode2,
  Trash2,
  AlertTriangle,
  Cpu,
  BookOpen,
  Download,
  RefreshCw,
  Usb,
  Zap,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Loader2,
  Wrench,
  Wifi,
  Radar,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../services/api';
import { useI18n } from '../i18n';
import { InfoTip } from './InfoTip';
import type { Board, CoreStatus, DiscoveredController, FlashEvent, PackagesPayload, SerialPort, SketchAnalysis } from '../types';

interface Props {
  boards: Board[];
  selectedBoardId: string;
  onSelectBoard: (id: string) => void;
  packages: PackagesPayload | null;
  onOpenDossier: (b: Board) => void;
  onOpenDrivers: () => void;
  pkgBusy: boolean;
  pkgPercent: number;
  pkgETA: string;
  pkgStatusLine: string;
  onStartPkgOp: (fn: () => Promise<unknown>) => void;
  onCancelOp: () => void;
  flashBusy: boolean;
  flashStage: string;
  flashLogs: string[];
  flashResult: FlashEvent | null;
  onStartFlash: (payload: {
    code: string;
    filename: string;
    board_id: string;
    port: string;
    port_vid_pid: string;
    erase_flash: boolean;
    verify_boot: boolean;
  }) => void;
  onStartOTA: (payload: {
    code: string;
    filename: string;
    board_id: string;
    target_ip: string;
    udp_port: number;
  }) => void;
  onStartExport: (payload: {
    code: string;
    filename: string;
    board_id: string;
    port_vid_pid?: string;
  }) => void;
  otaPrefill?: { ip: string; port: number; seq: number } | null;
}

const STAGES = ['prepare', 'compile', 'upload', 'verify'] as const;

export const FlasherView: React.FC<Props> = ({
  boards,
  selectedBoardId,
  onSelectBoard,
  packages,
  onOpenDossier,
  onOpenDrivers,
  pkgBusy,
  pkgPercent,
  pkgETA,
  pkgStatusLine,
  onStartPkgOp,
  onCancelOp,
  flashBusy,
  flashStage,
  flashLogs,
  flashResult,
  onStartFlash,
  onStartOTA,
  onStartExport,
  otaPrefill,
}) => {
  const { lang, t } = useI18n();
  const [code, setCode] = useState('');
  const [filename, setFilename] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteDraft, setPasteDraft] = useState('');
  const [pasteNotice, setPasteNotice] = useState('');
  const [analysis, setAnalysis] = useState<SketchAnalysis | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [ports, setPorts] = useState<SerialPort[]>([]);
  const [selectedPort, setSelectedPort] = useState('');
  const [newPortAddr, setNewPortAddr] = useState('');
  const prevPortsRef = useRef<Set<string>>(new Set());
  const firstPollRef = useRef(true);

  const [eraseFlash, setEraseFlash] = useState(false);
  const [verifyBoot, setVerifyBoot] = useState(true);
  const [uploadMode, setUploadMode] = useState<'usb' | 'ota'>('usb');
  const [otaIP, setOtaIP] = useState('');
  const [otaPort, setOtaPort] = useState(8888);
  const [lanDevices, setLanDevices] = useState<DiscoveredController[]>([]);
  const [scanningLan, setScanningLan] = useState(false);
  const [fwAllowed, setFwAllowed] = useState(false);
  const [fwBusy, setFwBusy] = useState(false);
  const [fwMsg, setFwMsg] = useState('');
  const [showLog, setShowLog] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedBoard = boards.find((b) => b.id === selectedBoardId) || null;
  const coreStatus: CoreStatus | undefined = packages?.cores.find((c) => c.id === selectedBoard?.core);
  const selectedPortObj = ports.find((p) => p.address === selectedPort);

  useEffect(() => {
    if (otaPrefill && otaPrefill.ip) {
      setUploadMode('ota');
      setOtaIP(otaPrefill.ip);
      setOtaPort(otaPrefill.port || 8888);
    }
  }, [otaPrefill?.seq]);

  useEffect(() => {
    if (selectedBoard && !selectedBoard.supports_ota && uploadMode === 'ota') {
      setUploadMode('usb');
    }
  }, [selectedBoard?.id]);

  useEffect(() => {
    if (uploadMode === 'ota') {
      api.otaFirewallStatus().then((s) => setFwAllowed(Boolean(s.allowed))).catch(() => {});
    }
  }, [uploadMode]);

  const handleAllowFirewall = async () => {
    setFwBusy(true);
    setFwMsg('');
    try {
      await api.otaAllowFirewall();
      setFwAllowed(true);
      setFwMsg(t('ota.firewall_ok'));
    } catch (e: unknown) {
      setFwMsg(String(e));
    } finally {
      setFwBusy(false);
    }
  };

  const handleScanLan = async () => {
    setScanningLan(true);
    try {
      const list = await api.otaDiscover();
      const arr = Array.isArray(list) ? list : [];
      setLanDevices(arr);
      const firstOTA = arr.find((d) => d.supports_ota);
      if (firstOTA) {
        setOtaIP(firstOTA.ip);
        if (firstOTA.port) setOtaPort(firstOTA.port);
      }
    } finally {
      setScanningLan(false);
    }
  };

  // Auto-poll USB serial ports every 1.8s (paused while flashing so port isn't probed mid-upload)
  const pollPorts = async () => {
    try {
      const raw = await api.listPorts();
      const list = Array.isArray(raw) ? raw : [];
      setPorts(list);
      const curr = new Set(list.map((p) => p.address));
      if (!firstPollRef.current) {
        for (const p of list) {
          if (!prevPortsRef.current.has(p.address)) {
            setSelectedPort(p.address);
            setNewPortAddr(p.address);
            break;
          }
        }
      } else {
        firstPollRef.current = false;
        if (list.length === 1) {
          setSelectedPort(list[0].address);
        }
      }
      prevPortsRef.current = curr;
      if (selectedPort && !curr.has(selectedPort)) {
        setSelectedPort(list[0]?.address || '');
      }
    } catch {
      // ignore transient poll errors
    }
  };

  useEffect(() => {
    pollPorts();
    if (flashBusy) return;
    const id = window.setInterval(pollPorts, 1800);
    return () => window.clearInterval(id);
  }, [flashBusy]);

  const loadSketch = async (text: string, name: string) => {
    setCode(text);
    setFilename(name);
    setShowPasteBox(false);
    setPasteNotice('');
    try {
      const res = await api.analyzeSketch(text);
      setAnalysis(res);
      if (res.detected_board_id) {
        onSelectBoard(res.detected_board_id);
      }
    } catch {
      setAnalysis({ lines: text.split('\n').length });
    }
  };

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        loadSketch(reader.result, file.name);
      }
    };
    reader.readAsText(file);
  };

  const handlePasteClipboard = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (txt.trim()) {
        await loadSketch(txt, 'pasted_sketch.ino');
        return;
      }
    } catch {
      // fallback to manual paste box
    }
    setPasteNotice(t('step1.clipboard_empty'));
    setShowPasteBox(true);
  };

  const canExport =
    Boolean(code.trim()) && Boolean(selectedBoard) && Boolean(coreStatus?.installed) && !flashBusy && !pkgBusy;

  const canFlash =
    canExport &&
    (uploadMode === 'usb' ? Boolean(selectedPort) : Boolean(otaIP.trim()) && Boolean(selectedBoard?.supports_ota));

  const currentStageIdx = STAGES.indexOf(flashStage as (typeof STAGES)[number]);

  const copyLog = () => {
    navigator.clipboard.writeText(flashLogs.join('\n'));
    setCopiedLog(true);
    setTimeout(() => setCopiedLog(false), 1800);
  };

  const mismatch =
    analysis?.detected_board_id && selectedBoard && analysis.detected_board_id !== selectedBoard.id;

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      {/* STEP 1: LOAD .INO */}
      <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <FileCode2 className="w-5 h-5 text-emerald-400" /> {t('step1.title')}
          </h2>
          {code && (
            <button
              onClick={() => {
                setCode('');
                setFilename('');
                setAnalysis(null);
              }}
              className="text-xs text-slate-400 hover:text-rose-400 flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> {t('step1.clear')}
            </button>
          )}
        </div>

        {!code ? (
          <div className="space-y-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleFile(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-7 text-center cursor-pointer transition ${
                dragOver
                  ? 'border-emerald-400 bg-emerald-500/10'
                  : 'border-slate-700 hover:border-slate-500 bg-slate-950/50'
              }`}
            >
              <UploadCloud className="w-9 h-9 text-emerald-400 mx-auto mb-2" />
              <p className="text-sm text-slate-200 font-medium">{t('step1.drop_hint')}</p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ino,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <FileCode2 className="w-4 h-4 text-emerald-400" /> {t('step1.browse')}
              </button>
              <button
                onClick={handlePasteClipboard}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4 text-emerald-400" /> {t('step1.paste')}
              </button>
            </div>

            {showPasteBox && (
              <div className="space-y-2 pt-2">
                {pasteNotice && <p className="text-xs text-amber-400">{pasteNotice}</p>}
                <textarea
                  value={pasteDraft}
                  onChange={(e) => setPasteDraft(e.target.value)}
                  rows={6}
                  placeholder={t('step1.paste_placeholder')}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 p-3 font-mono text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                />
                <button
                  disabled={!pasteDraft.trim()}
                  onClick={() => loadSketch(pasteDraft, 'pasted_sketch.ino')}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {t('step1.paste_apply')}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span className="font-mono text-sm font-semibold text-white">{filename}</span>
                <span className="text-xs text-slate-400">({t('step1.lines', { count: analysis?.lines || 0 })})</span>
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {analysis?.detected_board_name && (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    {t('step1.detected_board')}: {analysis.detected_board_name}
                  </span>
                )}
                {analysis?.transport && (
                  <span className="px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                    {t('step1.detected_transport')}: {analysis.transport}
                  </span>
                )}
                {analysis?.baud_rate ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                    {analysis.baud_rate} baud
                  </span>
                ) : null}
              </div>
            </div>

            {mismatch && (
              <div className="bg-amber-500/10 border border-amber-500/40 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    {t('step1.mismatch_warning', {
                      detected: analysis.detected_board_name || analysis.detected_board_id || '',
                      selected: selectedBoard.name,
                    })}
                  </span>
                </div>
                <button
                  onClick={() => onSelectBoard(analysis.detected_board_id!)}
                  className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-semibold cursor-pointer"
                >
                  {t('step1.use_detected', { detected: analysis.detected_board_name || '' })}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* STEP 2: BOARD & PORT */}
      <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-5">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Cpu className="w-5 h-5 text-emerald-400" /> {t('step2.title')}
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Board Selector */}
          <div className="space-y-3 min-w-0">
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 block">
              {t('step2.board_label')}
            </label>
            <div className="flex gap-2 min-w-0">
              <select
                value={selectedBoard?.id || ''}
                onChange={(e) => onSelectBoard(e.target.value)}
                className="flex-1 min-w-0 w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500 truncate"
              >
                <option value="">{t('step2.select_board_placeholder')}</option>
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.family})
                  </option>
                ))}
              </select>
              {selectedBoard && (
                <button
                  onClick={() => onOpenDossier(selectedBoard)}
                  title={t('step2.open_dossier')}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <BookOpen className="w-4 h-4 text-emerald-400" />
                </button>
              )}
            </div>

            {selectedBoard && (
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 flex items-center gap-3">
                {selectedBoard.photo_url && (
                  <img
                    src={selectedBoard.photo_url}
                    alt={selectedBoard.name}
                    className="w-16 h-16 object-contain rounded-lg bg-slate-900 p-1 shrink-0"
                  />
                )}
                <div className="text-xs space-y-1 min-w-0">
                  <div className="text-slate-300">{lang === 'bg' ? selectedBoard.notes_bg : selectedBoard.notes_en}</div>
                  {coreStatus?.installed ? (
                    <div className="text-emerald-400 font-medium flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {t('step2.core_ready', { core: coreStatus.id, version: coreStatus.installed_version || coreStatus.version })}
                    </div>
                  ) : null}
                </div>
              </div>
            )}

            {selectedBoard && coreStatus && !coreStatus.installed && (
              <div className="bg-amber-500/10 border border-amber-500/35 rounded-xl p-3.5 space-y-2.5">
                <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                  <span>{t('step2.core_missing_title')}</span>
                  <InfoTip text={t('help.board_package')} />
                </div>
                <p className="text-xs text-amber-100/80">
                  {t('step2.core_missing_desc', {
                    core: coreStatus.name,
                    version: coreStatus.version,
                    mb: coreStatus.approx_download_mb,
                  })}
                </p>
                <div className="flex gap-2">
                  <button
                    disabled={pkgBusy || flashBusy}
                    onClick={() => onStartPkgOp(() => api.installCore(coreStatus.id, coreStatus.version))}
                    className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {pkgBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    {pkgBusy ? t('step2.installing_core') : t('step2.install_core')}
                  </button>
                  {pkgBusy && (
                    <button
                      onClick={onCancelOp}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      {t('step2.cancel')}
                    </button>
                  )}
                </div>
                {pkgBusy && (
                  <div className="space-y-1.5 pt-1">
                    <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden border border-amber-500/30">
                      <div
                        className="h-full bg-amber-400 transition-all duration-300"
                        style={{ width: `${Math.max(4, Math.min(100, pkgPercent || 0))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-amber-200/90">
                      <span className="truncate">{pkgStatusLine || t('step2.installing_core')}</span>
                      <span className="shrink-0">
                        {pkgPercent > 0 ? `${pkgPercent.toFixed(0)}%` : ''}
                        {pkgETA ? ` · ${pkgETA}` : ''}
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-200/60">{t('catalog.bg_download_note')}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* USB Port / WiFi OTA Selector */}
          <div className="space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              {selectedBoard?.supports_ota ? (
                <div className="flex items-center gap-1.5">
                  <div className="flex bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-xs">
                    <button
                      onClick={() => setUploadMode('usb')}
                      className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1 cursor-pointer ${
                        uploadMode === 'usb' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Usb className="w-3.5 h-3.5" /> {t('ota.mode_usb')}
                    </button>
                    <button
                      onClick={() => setUploadMode('ota')}
                      className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1 cursor-pointer ${
                        uploadMode === 'ota' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Wifi className="w-3.5 h-3.5" /> {t('ota.mode_ota')}
                    </button>
                  </div>
                  <InfoTip text={t('help.upload_mode')} />
                </div>
              ) : (
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {t('step2.port_label')}
                </label>
              )}
              {uploadMode === 'usb' ? (
                <button
                  onClick={pollPorts}
                  className="text-xs text-slate-400 hover:text-emerald-400 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> {t('step2.refresh_ports')}
                </button>
              ) : (
                <button
                  disabled={scanningLan}
                  onClick={handleScanLan}
                  className="text-xs text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer"
                >
                  <Radar className={`w-3.5 h-3.5 ${scanningLan ? 'animate-spin' : ''}`} />
                  {scanningLan ? t('ota.scanning') : t('ota.scan_lan')}
                </button>
              )}
            </div>

            {uploadMode === 'ota' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="text-[11px] text-slate-400 block mb-1">{t('ota.target_ip')}</label>
                    <input
                      value={otaIP}
                      onChange={(e) => setOtaIP(e.target.value)}
                      placeholder="10.1.10.65"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 font-mono text-xs text-white focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">{t('ota.udp_port')}</label>
                    <input
                      type="number"
                      value={otaPort}
                      onChange={(e) => setOtaPort(Number(e.target.value) || 8888)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 font-mono text-xs text-white focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>

                {lanDevices.length === 0 ? (
                  <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 text-xs text-slate-400 space-y-1.5">
                    <p>{t('ota.no_devices')}</p>
                    <p className="text-[11px] text-slate-500">{t('ota.hint')}</p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {lanDevices.map((d) => (
                      <button
                        key={d.ip}
                        disabled={!d.supports_ota}
                        onClick={() => {
                          setOtaIP(d.ip);
                          if (d.port) setOtaPort(d.port);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl border text-xs transition flex items-center justify-between gap-2 ${
                          !d.supports_ota
                            ? 'bg-slate-950/30 border-slate-800/60 text-slate-500 opacity-60 cursor-not-allowed'
                            : otaIP === d.ip
                              ? 'bg-sky-500/15 border-sky-500 text-white cursor-pointer'
                              : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700 cursor-pointer'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate flex items-center gap-2">
                            <span>{d.model || 'CeresFlows Controller'}</span>
                            {!d.supports_ota && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                                {t('ota.no_ota_badge')}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {d.ip}:{d.port} {d.version ? `· v${d.version}` : ''}
                          </div>
                        </div>
                        <Wifi className={`w-4 h-4 shrink-0 ${d.supports_ota ? 'text-sky-400' : 'text-slate-600'}`} />
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5">
                    {fwAllowed ? (
                      <span className="text-xs text-emerald-400 font-medium flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4" /> {t('ota.firewall_ok')}
                      </span>
                    ) : (
                      <button
                        disabled={fwBusy}
                        onClick={handleAllowFirewall}
                        className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" /> {t('ota.allow_firewall')}
                      </button>
                    )}
                    <InfoTip text={t('help.ota_firewall')} />
                  </div>
                  {!fwAllowed && fwMsg && <span className="text-[11px] text-rose-300">{fwMsg}</span>}
                </div>
              </div>
            ) : ports.length === 0 ? (
              <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4 space-y-2 text-xs text-slate-400">
                <div className="flex items-center gap-2 text-slate-200 font-medium">
                  <Usb className="w-4 h-4 text-slate-500" /> {t('step2.no_ports')}
                </div>
                <p>{t('step2.port_help_cable')}</p>
                <button
                  onClick={onOpenDrivers}
                  className="text-emerald-400 hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5" /> {t('step2.open_drivers')}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {ports.map((p) => {
                  const active = selectedPort === p.address;
                  const isNew = newPortAddr === p.address;
                  return (
                    <button
                      key={p.address}
                      onClick={() => setSelectedPort(p.address)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition flex items-center justify-between gap-2 cursor-pointer ${
                        active
                          ? 'bg-emerald-500/15 border-emerald-500 text-white'
                          : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Usb className={`w-4 h-4 ${active ? 'text-emerald-400' : 'text-slate-500'}`} />
                          <span className="font-mono font-bold text-sm">{p.address}</span>
                          {p.vid_pid && <span className="text-[11px] font-mono text-slate-400">{p.vid_pid}</span>}
                          {isNew && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500 text-slate-950 font-bold">
                              {t('step2.new_port_badge')}
                            </span>
                          )}
                        </div>
                        {(p.product || p.manufacturer) && (
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {[p.manufacturer, p.product].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
                <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1">
                  <span>{t('step2.port_help_drivers')}</span>
                  <button onClick={onOpenDrivers} className="text-emerald-400 hover:underline cursor-pointer">
                    {t('step2.open_drivers')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* STEP 3: COMPILE, FLASH & VERIFY */}
      <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Zap className="w-5 h-5 text-emerald-400" /> {t('step3.title')}
        </h2>

        {uploadMode === 'usb' && (
          <div className="space-y-2 text-xs text-slate-300">
            {selectedBoard?.erase_flash_opt && (
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={eraseFlash}
                    onChange={(e) => setEraseFlash(e.target.checked)}
                    className="accent-emerald-500 w-4 h-4 rounded"
                  />
                  <span>{t('step3.erase_flash')}</span>
                </label>
                <InfoTip text={t('help.erase_flash')} />
              </div>
            )}
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={verifyBoot}
                  onChange={(e) => setVerifyBoot(e.target.checked)}
                  className="accent-emerald-500 w-4 h-4 rounded"
                />
                <span>{t('step3.verify_boot')}</span>
              </label>
              <InfoTip text={t('help.verify_boot')} />
            </div>
          </div>
        )}

        <div className="flex gap-3">
          <button
            disabled={!canFlash}
            onClick={() => {
              if (!selectedBoard) return;
              if (uploadMode === 'ota') {
                onStartOTA({
                  code,
                  filename: filename || `${selectedBoard.id}.ino`,
                  board_id: selectedBoard.id,
                  target_ip: otaIP.trim(),
                  udp_port: otaPort,
                });
              } else {
                onStartFlash({
                  code,
                  filename: filename || `${selectedBoard.id}.ino`,
                  board_id: selectedBoard.id,
                  port: selectedPort,
                  port_vid_pid: selectedPortObj?.vid_pid || '',
                  erase_flash: eraseFlash,
                  verify_boot: verifyBoot,
                });
              }
            }}
            className={`flex-1 py-3.5 px-6 rounded-xl disabled:bg-slate-800 disabled:text-slate-500 text-white font-bold text-sm flex items-center justify-center gap-2 transition shadow-lg cursor-pointer disabled:cursor-not-allowed ${
              uploadMode === 'ota'
                ? 'bg-sky-600 hover:bg-sky-500 shadow-sky-950/50'
                : 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-950/50'
            }`}
          >
            {flashBusy ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : uploadMode === 'ota' ? (
              <Wifi className="w-5 h-5" />
            ) : (
              <Zap className="w-5 h-5" />
            )}
            {flashBusy ? t('step3.flashing_btn') : uploadMode === 'ota' ? t('ota.flash_ota_btn') : t('step3.flash_btn')}
          </button>
          {!flashBusy && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                disabled={!canExport}
                onClick={() =>
                  selectedBoard &&
                  onStartExport({
                    code,
                    filename: filename || `${selectedBoard.id}.ino`,
                    board_id: selectedBoard.id,
                    port_vid_pid: selectedPortObj?.vid_pid || '',
                  })
                }
                className="px-4 py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                <Download className="w-4 h-4 text-emerald-400" /> {t('step3.export_bin_btn')}
              </button>
              <InfoTip text={t('help.export_bin')} align="right" />
            </div>
          )}
          {flashBusy && (
            <button
              onClick={onCancelOp}
              className="px-4 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer"
            >
              {t('step2.cancel')}
            </button>
          )}
        </div>

        {/* 4-Stage Progress Bar */}
        {(flashBusy || flashResult) && (
          <div className="grid grid-cols-4 gap-2 pt-1">
            {STAGES.map((st, idx) => {
              const isDone = flashResult?.type === 'done' || (currentStageIdx > idx && flashBusy);
              const isActive = flashBusy && flashStage === st;
              const isFailed = flashResult?.type === 'error' && flashResult.stage === st;
              return (
                <div
                  key={st}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold text-center border transition ${
                    isFailed
                      ? 'bg-rose-500/15 border-rose-500/50 text-rose-300'
                      : isDone
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : isActive
                          ? 'bg-sky-500/15 border-sky-400 text-sky-200 animate-pulse'
                          : 'bg-slate-950/50 border-slate-800 text-slate-500'
                  }`}
                >
                  [{idx + 1}/4] {t(`step3.stage_${st}`)}
                </div>
              );
            })}
          </div>
        )}

        {/* Success Card */}
        {flashResult?.type === 'done' && (
          <div className="bg-emerald-500/10 border border-emerald-500/40 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="font-bold text-emerald-300 flex items-center gap-2 text-sm">
                <CheckCircle2 className="w-5 h-5" /> {t('step3.success_title')}
              </div>
              {flashResult.duration_sec ? (
                <span className="text-xs font-mono text-emerald-300/80">{flashResult.duration_sec}s</span>
              ) : null}
            </div>
            {(flashResult.flash_usage || flashResult.ram_usage) && (
              <div className="text-xs text-slate-300 font-mono space-y-0.5">
                {flashResult.flash_usage && <div>{flashResult.flash_usage}</div>}
                {flashResult.ram_usage && <div>{flashResult.ram_usage}</div>}
              </div>
            )}
            {flashResult.download_url && flashResult.export_file && (
              <a
                href={flashResult.download_url}
                download={flashResult.export_file}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                <Download className="w-4 h-4" /> {t('step3.download_bin_btn', { file: flashResult.export_file })}
              </a>
            )}
            {flashResult.boot?.verified && (
              <div className="bg-slate-950/70 border border-emerald-500/25 rounded-lg p-3 text-xs space-y-1">
                <div className="font-semibold text-emerald-400">{t('step3.boot_verified')}</div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-200 font-mono">
                  {flashResult.boot.model && <span>{t('step3.boot_model')}: {flashResult.boot.model}</span>}
                  {flashResult.boot.version && <span>{t('step3.boot_version')}: {flashResult.boot.version}</span>}
                  {flashResult.boot.wifi_ip && <span>{t('step3.boot_ip')}: {flashResult.boot.wifi_ip}</span>}
                  {flashResult.boot.udp_port && <span>{t('step3.boot_udp')}: {flashResult.boot.udp_port}</span>}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Error Card + Missing Library 1-Click Fix */}
        {flashResult?.type === 'error' && (
          <div className="bg-rose-500/10 border border-rose-500/40 rounded-xl p-4 space-y-3">
            <div className="font-bold text-rose-300 flex items-center gap-2 text-sm">
              <XCircle className="w-5 h-5" /> {t('step3.error_title')}
            </div>
            <p className="text-xs text-rose-100">
              {flashResult.mapped_error
                ? lang === 'bg'
                  ? flashResult.mapped_error.message_bg
                  : flashResult.mapped_error.message_en
                : flashResult.message}
            </p>
            {flashResult.mapped_error?.code === 'OTA_FIREWALL_TIMEOUT' && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  disabled={fwBusy}
                  onClick={handleAllowFirewall}
                  className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" /> {t('ota.allow_firewall')}
                </button>
                {fwMsg && <span className="text-xs text-emerald-300">{fwMsg}</span>}
              </div>
            )}
            {flashResult.suggested_libs && flashResult.suggested_libs.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {flashResult.suggested_libs.slice(0, 4).map((lib) => (
                  <button
                    key={lib.name}
                    disabled={pkgBusy}
                    onClick={() => onStartPkgOp(() => api.installLibrary(lib.name))}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> {t('step3.install_lib_btn', { lib: lib.name })}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Technical Log */}
        {flashLogs.length > 0 && (
          <div className="border-t border-slate-800 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <button
                onClick={() => setShowLog((v) => !v)}
                className="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                {showLog ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                {showLog ? t('step3.hide_log') : t('step3.show_log')} ({flashLogs.length})
              </button>
              <button
                onClick={copyLog}
                className="text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                {copiedLog ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLog ? t('step3.copied') : t('step3.copy_log')}
              </button>
            </div>
            {showLog && (
              <pre className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-[11px] font-mono text-slate-300 max-h-64 overflow-y-auto whitespace-pre-wrap">
                {flashLogs.join('\n')}
              </pre>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
