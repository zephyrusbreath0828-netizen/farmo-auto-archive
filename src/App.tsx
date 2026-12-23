import { useEffect, useState } from "react";
import Login from "./components/Login";
import Dashboard from "./components/Dashboard";
import Houses from "./components/Houses";
import History from "./components/History";
import Settings from "./components/Settings";

const TABS = [
  { key: "dashboard", label: "ダッシュボード" },
  { key: "houses", label: "ハウス管理" },
  { key: "history", label: "バックアップ履歴" },
  { key: "settings", label: "設定" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [tab, setTab] = useState<TabKey>("dashboard");

  useEffect(() => {
    fetch("/api/me", { credentials: "same-origin" })
      .then((r) => setAuthed(r.ok))
      .catch(() => setAuthed(false));
  }, []);

  if (authed === null) return <div className="loading">読み込み中…</div>;
  if (!authed) return <Login onLogin={() => setAuthed(true)} />;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">🌱</span>
          <div>
            <h1>Farmo Auto Archive</h1>
            <p className="sub">farmo 観測データ 自動バックアップ管理画面</p>
          </div>
        </div>
        <button className="btn ghost" onClick={async () => { await fetch("/api/logout", { method: "POST", credentials: "same-origin" }); setAuthed(false); }}>
          ログアウト
        </button>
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
      <footer>Farmo Auto Archive v1.0.0 — GitHub Actions（定期実行）× Vercel（管理画面）× Box（保存）</footer>
    </div>
  );
}
