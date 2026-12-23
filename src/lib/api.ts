import type { HousesDoc, HistoryRecord, Settings, Status, Summary } from "./types";
import type { House } from "./types";

// API 呼び出しヘルパ。v1.0.1: ログイン・ログアウト・認証確認の呼び出しは廃止。
// 参照系は誰でも閲覧可能。変更系（保存・実行依頼・取り込み）は Vercel 側の
// アクセス制御（Deployment Protection + MANAGEMENT_PROTECTION 設定）で保護する。
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as any);
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  status: () => call<Status>("status"),
  houses: () => call<HousesDoc>("houses"),
  saveHouses: (houses: House[]) => call<HousesDoc>("houses", { method: "PUT", body: JSON.stringify({ houses }) }),
  settings: () => call<Settings>("settings"),
  saveSettings: (s: Partial<Settings>) => call<Settings>("settings", { method: "PUT", body: JSON.stringify(s) }),
  history: (limit = 200) => call<{ records: HistoryRecord[] }>(`history?limit=${limit}`),
  summary: () => call<Summary>("summary"),
  trigger: (p: { year?: string; month?: string; houses?: string; mode?: string }) =>
    call<{ ok: boolean; message: string }>("trigger", { method: "POST", body: JSON.stringify(p) }),
  importCsv: (p: { house: string; ym: string; filename: string; content_b64: string }) =>
    call<any>("import", { method: "POST", body: JSON.stringify(p) }),
};
