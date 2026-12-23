import type { HousesDoc, HistoryRecord, Settings, Status, Summary } from "./types";

// API 呼び出しヘルパ。認証は HttpOnly クッキーに任せ、トークンを JS 側で保持しない。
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
  me: () => fetch("/api/me", { credentials: "same-origin" }),
  login: (password: string) => call<{ ok: boolean }>("login", { method: "POST", body: JSON.stringify({ password }) }),
  logout: () => call<{ ok: boolean }>("logout", { method: "POST" }),
  houses: () => call<HousesDoc>("houses"),
  saveHouses: (houses: House2[]) => call<HousesDoc>("houses", { method: "PUT", body: JSON.stringify({ houses }) }),
  settings: () => call<Settings>("settings"),
  saveSettings: (s: Partial<Settings>) => call<Settings>("settings", { method: "PUT", body: JSON.stringify(s) }),
  history: (limit = 200) => call<{ records: HistoryRecord[] }>(`history?limit=${limit}`),
  summary: () => call<Summary>("summary"),
  trigger: (p: { year?: string; month?: string; houses?: string; mode?: string }) =>
    call<{ ok: boolean; message: string }>("trigger", { method: "POST", body: JSON.stringify(p) }),
  importCsv: (p: { house: string; ym: string; filename: string; content_b64: string }) =>
    call<any>("import", { method: "POST", body: JSON.stringify(p) }),
};

type House2 = import("./types").House;
