export interface Branding {
  app_name: string;
  short_name: string;
  subtitle_en: string;
  subtitle_bg: string;
  version: string;
  repo_url?: string;
  default_locale?: string;
}

export interface BootstrapInfo {
  branding: Branding;
  os: string;
  arch: string;
  cli_available: boolean;
  cli_path: string;
}

export interface LocaleMeta {
  code: string;
  name: string;
  native_name: string;
}

export interface BoardSpecs {
  flash_kb: number;
  ram_kb: number;
  psram_kb: number;
  clock_mhz: number;
  logic_voltage: string;
  adc_bits: number;
  buses: string[];
}

export interface ElectricalSpecs {
  logic_voltage?: string;
  input_voltage?: string;
  max_current_per_pin?: string;
  analog_resolution?: string;
  adc_max?: number;
  adc_range?: string;
}

export interface BoardCommand {
  id: string;
  name: string;
  category?: string;
}

export interface DefaultPins {
  i2c_sda?: number;
  i2c_scl?: number;
  uart_rx?: number;
  uart_tx?: number;
  uart_label?: string;
}

export interface Board {
  id: string;
  name: string;
  family: string;
  profile?: string;
  chip: string;
  architecture: string;
  core: string;
  core_version: string;
  fqbn: string;
  fallback_fqbns: string[];
  usb_cdc_vid_pids: string[];
  erase_flash_opt: string;
  build_properties: string[];
  libraries: string[];
  default_baud: number;
  supports_ota: boolean;
  vid_pids: string[];
  detect_patterns: string[];
  specs: BoardSpecs;
  default_pins?: DefaultPins;
  pin_counts?: Record<string, number>;
  electrical_specs?: ElectricalSpecs;
  constraints?: string[];
  commands?: BoardCommand[];
  features?: string[];
  tags: string[];
  notes_en: string;
  notes_bg: string;
  photo_url?: string;
  pinout_url?: string;
}

export interface SketchAnalysis {
  detected_board_id?: string;
  detected_board_name?: string;
  transport?: string;
  baud_rate?: number;
  lines: number;
}

export interface SerialPort {
  address: string;
  label: string;
  protocol: string;
  vid?: string;
  pid?: string;
  vid_pid?: string;
  manufacturer?: string;
  product?: string;
  matching_boards?: string[];
}

export interface CoreStatus {
  id: string;
  version: string;
  name: string;
  index_url: string;
  approx_download_mb: number;
  approx_disk_mb: number;
  description_en: string;
  description_bg: string;
  installed: boolean;
  installed_version?: string;
  disk_mb: number;
}

export interface PackagesPayload {
  cores: CoreStatus[];
  total_mb: number;
  cache_mb: number;
}

export interface InstalledLibrary {
  name: string;
  version: string;
  location: 'managed' | 'local';
  description?: string;
}

export interface CatalogLibrary {
  name: string;
  version: string;
  auto_install: boolean;
  description_en: string;
  description_bg: string;
}

export interface SearchLibraryResult {
  name: string;
  latest_version: string;
  author?: string;
  sentence?: string;
}

export interface DriverInfo {
  id: string;
  name: string;
  chips: string[];
  vid_pids: string[];
  os: string;
  local_installer: string;
  mirror_url?: string;
  sha256?: string;
  download_url: string;
  notes_en: string;
  notes_bg: string;
  local_available: boolean;
}

export interface DriversPayload {
  os: string;
  drivers: DriverInfo[];
  linux_help?: {
    command: string;
    notes_en: string;
    notes_bg: string;
  };
}

export interface MappedError {
  code: string;
  message_en: string;
  message_bg: string;
  missing_header?: string;
}

export interface BootResult {
  verified: boolean;
  ready: boolean;
  model?: string;
  version?: string;
  wifi_ip?: string;
  udp_port?: string;
  lines?: string[];
  error?: string;
}

export interface OperationStatus {
  active: boolean;
  kind?: 'pkg' | 'flash';
  stage?: string;
  percent?: number;
  eta?: string;
  status_line?: string;
  logs: string[];
}

export interface CommandPreset {
  id: string;
  label_en: string;
  label_bg: string;
  description_en?: string;
  description_bg?: string;
  payload: string;
  category?: string;
  danger?: boolean;
}

export interface SerialMonitorStatus {
  connected: boolean;
  port?: string;
  baud?: number;
}

export interface NetworkInterface {
  name: string;
  address: string;
  broadcast: string;
}

export interface DiscoveredController {
  ip: string;
  port: number;
  model: string;
  version: string;
  mac?: string;
  mode?: string;
  supports_ota: boolean;
  commands?: string[];
  features?: string[];
  rtt_ms?: number;
}

export interface UDPCommandResult {
  reply: string;
  rtt_ms: number;
  parsed?: Record<string, unknown>;
}

export interface FlashEvent {
  type:
    | 'stage'
    | 'log'
    | 'done'
    | 'error'
    | 'pkg_log'
    | 'pkg_progress'
    | 'pkg_done'
    | 'pkg_error'
    | 'serial_rx'
    | 'serial_tx'
    | 'serial_status';
  stage?: string;
  message?: string;
  percent?: number;
  eta?: string;
  status_line?: string;
  connected?: boolean;
  port?: string;
  baud?: number;
  flash_usage?: string;
  ram_usage?: string;
  fqbn?: string;
  export_file?: string;
  download_url?: string;
  used_fallback?: boolean;
  boot?: BootResult;
  mapped_error?: MappedError;
  suggested_libs?: SearchLibraryResult[];
  duration_sec?: number;
}
