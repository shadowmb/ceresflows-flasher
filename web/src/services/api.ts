import type {
  Board,
  BootstrapInfo,
  CatalogLibrary,
  CommandPreset,
  DiscoveredController,
  DriversPayload,
  FlashEvent,
  InstalledLibrary,
  LocaleMeta,
  NetworkInterface,
  OperationStatus,
  PackagesPayload,
  SearchLibraryResult,
  SerialMonitorStatus,
  SerialPort,
  SketchAnalysis,
  UDPCommandResult,
} from '../types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return json.data as T;
}

export const api = {
  bootstrap: () => request<BootstrapInfo>('/api/bootstrap'),
  getChangelog: () => request<{ markdown: string; version: string }>('/api/changelog'),
  updateCheck: () =>
    request<{ current: string; latest: string; has_update: boolean; release_url?: string }>('/api/update-check'),
  getStatus: () => request<OperationStatus>('/api/status'),
  listLocales: () => request<LocaleMeta[]>('/api/locales'),
  getLocale: async (code: string): Promise<Record<string, unknown>> => {
    const res = await fetch(`/api/locales/${encodeURIComponent(code)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Locale ${code} not found`);
    return res.json();
  },
  listBoards: () => request<Board[]>('/api/boards'),
  rescanBoards: () => request<Board[]>('/api/boards/rescan', { method: 'POST' }),
  getDossier: (id: string, lang: string) =>
    request<{ markdown: string }>(`/api/boards/${encodeURIComponent(id)}/dossier?lang=${encodeURIComponent(lang)}`),
  analyzeSketch: (code: string) =>
    request<SketchAnalysis>('/api/sketch/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    }),
  listPorts: () => request<SerialPort[]>('/api/ports'),
  startFlash: (payload: {
    code: string;
    filename: string;
    board_id: string;
    port: string;
    port_vid_pid: string;
    erase_flash: boolean;
    verify_boot: boolean;
  }) =>
    request<{ started: boolean }>('/api/flash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  startCompileExport: (payload: { code: string; filename: string; board_id: string; port_vid_pid?: string }) =>
    request<{ started: boolean }>('/api/compile-export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  cancelOperation: () => request<{ cancelled: boolean }>('/api/flash/cancel', { method: 'POST' }),
  getPackages: () => request<PackagesPayload>('/api/packages'),
  installCore: (id: string, version: string) =>
    request<{ started: boolean }>('/api/packages/core/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, version }),
    }),
  uninstallCore: (id: string) =>
    request<{ started: boolean }>('/api/packages/core/uninstall', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }),
  clearCache: () => request<{ cleared: boolean }>('/api/packages/cache/clear', { method: 'POST' }),
  getLibraries: () =>
    request<{ installed: InstalledLibrary[]; catalog: CatalogLibrary[] }>('/api/libraries'),
  searchLibraries: (q: string) =>
    request<SearchLibraryResult[]>(`/api/libraries/search?q=${encodeURIComponent(q)}`),
  installLibrary: (spec: string) =>
    request<{ started: boolean }>('/api/libraries/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spec }),
    }),
  uninstallLibrary: (name: string) =>
    request<{ started: boolean }>('/api/libraries/uninstall', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  importZipLibrary: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ started: boolean }>('/api/libraries/import-zip', {
      method: 'POST',
      body: fd,
    });
  },
  getDrivers: () => request<DriversPayload>('/api/drivers'),
  launchDriver: (filename: string) =>
    request<{ launched: boolean }>('/api/drivers/launch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename }),
    }),
  downloadDriver: (mirror_url: string, filename: string, sha256: string, launch: boolean) =>
    request<{ downloaded: boolean; filename: string }>('/api/drivers/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mirror_url, filename, sha256, launch }),
    }),
  openDriversFolder: () => request<{ opened: boolean }>('/api/drivers/open-folder', { method: 'POST' }),
  getCommandPresets: () => request<CommandPreset[]>('/api/presets/commands'),
  serialStatus: () => request<SerialMonitorStatus>('/api/serial/status'),
  serialConnect: (port: string, baud: number, dtr: boolean) =>
    request<SerialMonitorStatus>('/api/serial/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port, baud, dtr }),
    }),
  serialDisconnect: () => request<SerialMonitorStatus>('/api/serial/disconnect', { method: 'POST' }),
  serialSend: (line: string) =>
    request<{ sent: boolean }>('/api/serial/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ line }),
    }),
  otaDiscover: () => request<DiscoveredController[]>('/api/ota/discover'),
  networkInterfaces: () => request<NetworkInterface[]>('/api/network/interfaces'),
  networkScan: (payload: {
    start_port: number;
    end_port: number;
    broadcast_addr?: string;
    direct_ip?: string;
    timeout_ms?: number;
  }) =>
    request<DiscoveredController[]>('/api/network/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  networkCommand: (payload: { ip: string; port: number; payload: string; timeout_ms?: number }) =>
    request<UDPCommandResult>('/api/network/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  otaFirewallStatus: () => request<{ allowed: boolean; os: string }>('/api/ota/firewall-status'),
  otaAllowFirewall: () => request<{ ok: boolean; program?: string }>('/api/ota/allow-firewall', { method: 'POST' }),
  startOTAFlash: (payload: {
    code: string;
    filename: string;
    board_id: string;
    target_ip: string;
    udp_port: number;
  }) =>
    request<{ started: boolean }>('/api/ota/flash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  shutdown: () => request<{ stopping: boolean }>('/api/shutdown', { method: 'POST' }),
};

export function connectWS(onEvent: (ev: FlashEvent) => void): () => void {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws: WebSocket | null = null;
  let closed = false;
  let timer: number | undefined;

  const open = () => {
    if (closed) return;
    ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    ws.onmessage = (msg) => {
      try {
        onEvent(JSON.parse(msg.data) as FlashEvent);
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      if (!closed) {
        timer = window.setTimeout(open, 1500);
      }
    };
  };
  open();

  return () => {
    closed = true;
    if (timer) window.clearTimeout(timer);
    ws?.close();
  };
}
