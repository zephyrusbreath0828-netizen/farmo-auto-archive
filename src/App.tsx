import { useState } from "react";
import Dashboard from "./components/Dashboard";
import Houses from "./components/Houses";
import History from "./components/History";
import Settings from "./components/Settings";

// 画面に表示するアプリのバージョン（package.json の version と合わせる）
const APP_VERSION = "v1.0.1";

const TABS = [
  { key: "dashboard", label: "ダッシュボード" },
  { key: "houses", label: "ハウス管理" },
  { key: "history", label: "バックアップ履歴" },
  { key: "settings", label: "設定" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

export default function App() {
  const [tab, setTab] = useState<TabKey>("dashboard");

  // v1.0.1: アプリ独自のパスワード認証は撤廃。ログイン画面を経由せず直接ダッシュボードを表示する。
  // （旧 /api/login・/api/me は呼び出さない）
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">🌱</span>
          <div>
            <h1>
              Farmo Auto Archive <span className="badge muted">{APP_VERSION}</span>
            </h1>
            <p className="sub">farmo 観測データ 自動バックアップ管理画面</p>
          </div>
        </div>
      </header>
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? "active" : ""} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </nav>
      <main>
        {tab === "dashboard" && <Dashboard />}
        {tab === "houses" && <Houses />}
        {tab === "history" && <History />}
        {tab === "settings" && <Settings />}
      </main>
      <footer>Farmo Auto Archive {APP_VERSION} — GitHub Actions（定期実行）× Vercel（管理画面）× Box（保存）</footer>
    </div>
  );
}
