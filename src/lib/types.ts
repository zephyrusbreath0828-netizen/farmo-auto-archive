export interface House {
  id: string;
  name: string;
  product_id: string;
  enabled: boolean;
  note?: string;
  items?: string[];
  last_fetch_at?: string | null;
  last_count?: number;
}

export interface HousesDoc {
  houses: House[];
}

export interface Settings {
  schedule_day_of_month: number;
  schedule_jst_hour: number;
  box_root_folder: string;
  overlap_days: number;
  auto_fetch_enabled: boolean;
  auto_fetch_verified: boolean;
}

export interface HistoryRecord {
  ts: string;
  house: string;
  ym: string;
  kind?: string;
  csv_count?: number;
  record_count?: number;
  dropped_duplicates?: number;
  saved_files?: string[];
  status: string;
  error?: string;
  columns?: string[];
  gaps?: { after: string; before: string; missing_minutes: number }[];
}

export interface Summary {
  house_count: number;
  enabled_count: number;
  last_backup: string | null;
  last_run: HistoryRecord | null;
  success_count: number;
  failed_count: number;
  box_connected: boolean;
  box_state?: string;
  box_missing_env?: string[];
  box_error?: string;
  warning?: string;
  auto_fetch: string;
}

export type BoxState = "未設定" | "接続失敗" | "接続済み";

export interface Status {
  box: BoxState;
  boxError: string;
  missingEnv: string[];
  githubTrigger: boolean;
  mutationsEnabled: boolean;
  farmoAutoFetch: string;
}
