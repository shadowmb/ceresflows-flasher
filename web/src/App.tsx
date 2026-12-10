import React, { useEffect, useState } from 'react';
import { Cpu, Zap, Package, Wrench, Power, Globe, AlertTriangle, Terminal, X, History, Radar } from 'lucide-react';
import { api, connectWS } from './services/api';
import { I18nProvider, useI18n } from './i18n';
import { FlasherView } from './components/FlasherView';
import { BoardCatalogView } from './components/BoardCatalogView';
import { BoardDossierDrawer } from './components/BoardDossierDrawer';
import { PackageManagerModal } from './components/PackageManagerModal';
import { DriversModal } from './components/DriversModal';
import { SerialMonitorView, type SerialLogEntry } from './components/SerialMonitorView';
import { NetworkScannerView } from './components/NetworkScannerView';
import type { Board, BootstrapInfo, FlashEvent, PackagesPayload, SerialMonitorStatus } from './types';

function nowTS(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

const Shell: React.FC<{ bootstrap: BootstrapInfo | null }> = ({ bootstrap }) => {
  const { lang, locales, setLang, t } = useI18n();
  const [view, setView] = useState<'flasher' | 'network' | 'serial' | 'catalog'>('flasher');
  const [boards, setBoards] = useState<Board[]>([]);
  const [selectedBoardId, setSelectedBoardId] = useState('');
  const [otaPrefill, setOtaPrefill] = useState<{ ip: string; port: number; seq: number } | null>(null);
  const [dossierBoard, setDossierBoard] = useState<Board | null>(null);
  const [packages, setPackages] = useState<PackagesPayload | null>(null);
  const [showPackages, setShowPackages] = useState(false);
  const [showDrivers, setShowDrivers] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  const [changelogMd, setChangelogMd] = useState('');
  const [updateInfo, setUpdateInfo] = useState<{ latest: string; release_url?: string } | null>(null);
  const [stopped, setStopped] = useState(false);

  const [flashBusy, setFlashBusy] = useState(false);
  const [flashStage, setFlashStage] = useState('');
  const [flashLogs, setFlashLogs] = useState<string[]>([]);
  const [flashResult, setFlashResult] = useState<FlashEvent | null>(null);

  const [pkgBusy, setPkgBusy] = useState(false);
  const [pkgLogs, setPkgLogs] = useState<string[]>([]);
  const [pkgPercent, setPkgPercent] = useState(0);
  const [pkgETA, setPkgETA] = useState('');
  const [pkgStatusLine, setPkgStatusLine] = useState('');

  const [serialStatus, setSerialStatus] = useState<SerialMonitorStatus>({ connected: false });
  const [serialLines, setSerialLines] = useState<SerialLogEntry[]>([]);

  const loadBoards = async () => {
    const list = await api.listBoards();
    setBoards(Array.isArray(list) ? list : []);
  };

  const refreshPackages = () => {
    api.getPackages().then(setPackages).catch(() => {});
  };

  useEffect(() => {
    loadBoards().catch(() => {});
    refreshPackages();
    api
      .updateCheck()
      .then((u) => {
        if (u.has_update && u.latest) setUpdateInfo({ latest: u.latest, release_url: u.release_url });
      })
      .catch(() => {});
    // Restore live background operation state if user refreshed or reopened the tab
    api
      .getStatus()
      .then((st) => {
        if (!st?.active) return;
        if (st.kind === 'pkg') {
          setPkgBusy(true);
          setPkgPercent(st.percent || 0);
          setPkgETA(st.eta || '');
          setPkgStatusLine(st.status_line || '');
          if (st.logs?.length) setPkgLogs(st.logs);
        } else if (st.kind === 'flash') {
          setFlashBusy(true);
          setFlashStage(st.stage || 'compile');
          if (st.logs?.length) setFlashLogs(st.logs);
        }
      })
      .catch(() => {});

    return connectWS((ev) => {
      if (ev.type === 'stage') {
        setFlashStage(ev.stage || '');
        if (ev.message) setFlashLogs((l) => [...l, `>>> ${ev.message}`]);
      } else if (ev.type === 'log') {
        if (ev.message) setFlashLogs((l) => [...l, ev.message!]);
      } else if (ev.type === 'done' || ev.type === 'error') {
        setFlashBusy(false);
        setFlashResult(ev);
      } else if (ev.type === 'pkg_progress') {
        if (typeof ev.percent === 'number') setPkgPercent(ev.percent);
        setPkgETA(ev.eta || '');
        if (ev.status_line) setPkgStatusLine(ev.status_line);
      } else if (ev.type === 'pkg_log') {
        if (ev.status_line) setPkgStatusLine(ev.status_line);
        if (ev.message) setPkgLogs((l) => [...l, ev.message!]);
      } else if (ev.type === 'pkg_done' || ev.type === 'pkg_error') {
        setPkgBusy(false);
        setPkgPercent(ev.type === 'pkg_done' ? 100 : 0);
        setPkgETA('');
        if (ev.message) setPkgLogs((l) => [...l, `>>> ${ev.message}`]);
        refreshPackages();
      } else if (ev.type === 'serial_rx') {
        if (ev.message) setSerialLines((l) => [...l.slice(-400), { ts: nowTS(), dir: 'rx', text: ev.message! }]);
      } else if (ev.type === 'serial_tx') {
        if (ev.message) setSerialLines((l) => [...l.slice(-400), { ts: nowTS(), dir: 'tx', text: ev.message! }]);
      } else if (ev.type === 'serial_status') {
        setSerialStatus({ connected: Boolean(ev.connected), port: ev.port, baud: ev.baud });
        if (ev.message) setSerialLines((l) => [...l.slice(-400), { ts: nowTS(), dir: 'sys', text: ev.message! }]);
      }
    });
  }, []);

  const handleStartPkgOp = async (fn: () => Promise<unknown>) => {
    setPkgLogs([]);
    setPkgPercent(0);
    setPkgETA('');
    setPkgStatusLine('');
    setPkgBusy(true);
    try {
      await fn();
    } catch (e: unknown) {
      setPkgBusy(false);
      setPkgLogs((l) => [...l, String(e)]);
    }
  };

  const handleStartFlash = async (payload: {
    code: string;
    filename: string;
    board_id: string;
    port: string;
    port_vid_pid: string;
    erase_flash: boolean;
    verify_boot: boolean;
  }) => {
    setFlashLogs([]);
    setFlashResult(null);
    setFlashStage('prepare');
    setFlashBusy(true);
    try {
      await api.startFlash(payload);
    } catch (e: unknown) {
      setFlashBusy(false);
      setFlashResult({ type: 'error', message: String(e) });
    }
  };

  const handleStartOTA = async (payload: {
    code: string;
    filename: string;
    board_id: string;
    target_ip: string;
    udp_port: number;
  }) => {
    setFlashLogs([]);
    setFlashResult(null);
    setFlashStage('prepare');
    setFlashBusy(true);
    try {
      await api.startOTAFlash(payload);
    } catch (e: unknown) {
      setFlashBusy(false);
      setFlashResult({ type: 'error', message: String(e) });
    }
  };

  const handleStartExport = async (payload: {
    code: string;
    filename: string;
    board_id: string;
    port_vid_pid?: string;
  }) => {
    setFlashLogs([]);
    setFlashResult(null);
    setFlashStage('prepare');
    setFlashBusy(true);
    try {
      await api.startCompileExport(payload);
    } catch (e: unknown) {
      setFlashBusy(false);
      setFlashResult({ type: 'error', message: String(e) });
    }
  };

  const handleExit = async () => {
    try {
      await api.shutdown();
    } catch {
      // server closed immediately
    }
    setStopped(true);
  };

  if (stopped) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-center">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 max-w-md space-y-3">
          <Power className="w-10 h-10 text-emerald-400 mx-auto" />
          <p className="text-slate-200 font-medium">{t('nav.server_stopped')}</p>
        </div>
      </div>
    );
  }

  const installedCount = packages?.cores.filter((c) => c.installed).length || 0;
  const appName = bootstrap?.branding.app_name || 'CeresFlows Firmware Flasher';
  const subtitle = lang === 'bg' ? bootstrap?.branding.subtitle_bg : bootstrap?.branding.subtitle_en;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 bg-slate-950/90 backdrop-blur border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-bold text-white text-sm leading-tight whitespace-nowrap">{appName}</h1>
                {bootstrap?.branding.version && (
                  <button
                    onClick={() => {
                      setShowChangelog(true);
                      api.getChangelog().then((c) => setChangelogMd(c.markdown || '')).catch(() => {});
                    }}
                    title="Changelog"
                    className="px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-mono text-emerald-400 cursor-pointer shrink-0"
                  >
                    v{bootstrap.branding.version}
                  </button>
                )}
                {updateInfo && (
                  <a
                    href={updateInfo.release_url || bootstrap?.branding.repo_url}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/30 shrink-0"
                  >
                    ↑ v{updateInfo.latest}
                  </a>
                )}
              </div>
              {subtitle && <p className="text-[11px] text-slate-400 hidden xl:block truncate">{subtitle}</p>}
            </div>
          </div>

          <nav className="flex items-center gap-1 flex-wrap justify-end">
            <button
              onClick={() => setView('flasher')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                view === 'flasher' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Zap className="w-3.5 h-3.5" /> {t('nav.flasher')}
            </button>
            <button
              onClick={() => setView('network')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                view === 'network' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Radar className="w-3.5 h-3.5" /> {t('nav.network')}
            </button>
            <button
              onClick={() => setView('serial')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                view === 'serial' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" /> {t('nav.serial')}
              {serialStatus.connected && <span className="w-2 h-2 rounded-full bg-emerald-300 animate-pulse" />}
            </button>
            <button
              onClick={() => setView('catalog')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                view === 'catalog' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" /> {t('nav.catalog')} ({boards.length})
            </button>
            <button
              onClick={() => setShowPackages(true)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Package className="w-3.5 h-3.5 text-emerald-400" /> {t('nav.packages')}
              <span className="px-1.5 py-0.2 rounded-full bg-slate-800 text-[10px] text-emerald-300">{installedCount}</span>
            </button>
            <button
              onClick={() => setShowDrivers(true)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" /> {t('nav.drivers')}
            </button>

            <div className="flex items-center gap-1 ml-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 shrink-0">
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={lang}
                onChange={(e) => setLang(e.target.value)}
                className="bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer"
              >
                {locales.map((l) => (
                  <option key={l.code} value={l.code} className="bg-slate-900">
                    {l.native_name}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={handleExit}
              title={t('nav.exit')}
              className="p-2 rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 shrink-0 cursor-pointer"
            >
              <Power className="w-4 h-4" />
            </button>
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6 space-y-4">
        {bootstrap && !bootstrap.cli_available && (
          <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-3.5 text-xs text-amber-200 flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{t('packages.cli_missing')}</span>
          </div>
        )}

        {view === 'flasher' ? (
          <FlasherView
            boards={boards}
            selectedBoardId={selectedBoardId}
            onSelectBoard={setSelectedBoardId}
            packages={packages}
            onOpenDossier={setDossierBoard}
            onOpenDrivers={() => setShowDrivers(true)}
            pkgBusy={pkgBusy}
            pkgPercent={pkgPercent}
            pkgETA={pkgETA}
            pkgStatusLine={pkgStatusLine}
            onStartPkgOp={handleStartPkgOp}
            onCancelOp={() => api.cancelOperation()}
            flashBusy={flashBusy}
            flashStage={flashStage}
            flashLogs={flashLogs}
            flashResult={flashResult}
            onStartFlash={handleStartFlash}
            onStartOTA={handleStartOTA}
            onStartExport={handleStartExport}
            otaPrefill={otaPrefill}
          />
        ) : view === 'network' ? (
          <NetworkScannerView
            boards={boards}
            onOpenDossier={setDossierBoard}
            onFlashOTA={({ boardId, ip, port }) => {
              if (boardId) setSelectedBoardId(boardId);
              setOtaPrefill({ ip, port, seq: Date.now() });
              setView('flasher');
            }}
          />
        ) : view === 'serial' ? (
          <SerialMonitorView
            status={serialStatus}
            lines={serialLines}
            onClearLines={() => setSerialLines([])}
            onStatusChange={setSerialStatus}
          />
        ) : (
          <BoardCatalogView
            boards={boards}
            onRescan={async () => {
              const list = await api.rescanBoards();
              setBoards(list);
            }}
            onOpenDossier={setDossierBoard}
            onSelectForFlash={(id) => {
              setSelectedBoardId(id);
              setView('flasher');
            }}
          />
        )}
      </main>

      <BoardDossierDrawer
        board={dossierBoard}
        onClose={() => setDossierBoard(null)}
        onSelectForFlash={(id) => {
          setSelectedBoardId(id);
          setView('flasher');
        }}
      />

      <PackageManagerModal
        open={showPackages}
        onClose={() => setShowPackages(false)}
        packages={packages}
        onRefreshPackages={refreshPackages}
        pkgBusy={pkgBusy}
        pkgPercent={pkgPercent}
        pkgETA={pkgETA}
        pkgStatusLine={pkgStatusLine}
        pkgLogs={pkgLogs}
        onCancelOp={() => api.cancelOperation()}
        onStartPkgOp={handleStartPkgOp}
      />

      <DriversModal open={showDrivers} onClose={() => setShowDrivers(false)} />

      {showChangelog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl max-h-[82vh] bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <History className="w-4 h-4 text-emerald-400" /> Changelog (v{bootstrap?.branding.version})
              </h2>
              <button
                onClick={() => setShowChangelog(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <pre className="p-5 overflow-y-auto text-xs font-mono text-slate-300 whitespace-pre-wrap leading-relaxed">
              {changelogMd || 'CHANGELOG.md'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};

export const App: React.FC = () => {
  const [bootstrap, setBootstrap] = useState<BootstrapInfo | null>(null);

  useEffect(() => {
    api.bootstrap().then(setBootstrap).catch(() => {});
  }, []);

  return (
    <I18nProvider defaultLang={bootstrap?.branding.default_locale || 'en'}>
      <Shell bootstrap={bootstrap} />
    </I18nProvider>
  );
};
