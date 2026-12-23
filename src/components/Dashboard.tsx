import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Status, Summary } from "../lib/types";

function fmt(s: string | null): string {
  if (!s) return "—";
  try { return new Date(s).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }); } catch { return s; }
}

export default function Dashboard() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([api.summary(), api.status()])
      .then(([s, st]) => { setSummary(s); setStatus(st); })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="card"><p className="error">{error}</p>
    <p className="note">Box / Vercel の環境変数設定を確認してください（docs/setup-vercel.md・docs/setup-box.md）。</p></div>;
  if (!summary || !status) return <div className="loading">読み込み中…</div>;

  const nextRun = summary.last_backup
    ? `毎月 ${summary.last_run?.ym ?? ""} 分の実績あり（定期実行: 毎月1日 日本時間）`
    : "未実行（毎月1日 日本時間に前月分を実行予定）";

  const write = status.writeAccess;
  const writeLabel = write?.enabled
    ? "有効（Deployment Protection で保護）"
    : write?.tokenConfigured
      ? "読み取り専用（トークン指定時のみ重要操作可）"
      : "読み取り専用（重要操作は無効）";

  return (
    <>
      <div className="grid">
        <div className="stat"><div className="label">登録ハウス数</div>
          <div className="value">{summary.enabled_count} / {summary.house_count} 有効</div></div>
        <div className="stat"><div className="label">最終バックアップ</div>
          <div className="value" style={{ fontSize: 15 }}>{fmt(summary.last_backup)}</div></div>
        <div className="stat"><div className="label">成功 / 失敗（履歴累計）</div>
          <div className="value">{summary.success_count} <small>/ {summary.failed_count}</small></div></div>
        <div className="stat ok"><div className="label">Box 接続状態</div>
          <div className="value">{summary.box_connected ? "接続済み" : "未接続"}</div></div>
        <div className="stat"><div className="label">farmo 自動取得</div>
          <div className="value" style={{ fontSize: 14 }}>{summary.auto_fetch}</div></div>
        <div className="stat"><div className="label">定期実行</div>
          <div className="value" style={{ fontSize: 14 }}>{nextRun}</div></div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>自動取得の利用可否（許可状況と技術的実現性の区別）</h2>
        <table>
          <tbody>
            <tr><th>farmo 自動操作（Playwright）</th>
              <td><span className={`badge ${status.farmoAutoFetch.startsWith("未設定") ? "muted" : "warn"}`}>{status.farmoAutoFetch}</span></td></tr>
            <tr><th>手動 CSV 取り込み方式</th><td><span className="badge ok">利用可能</span></td></tr>
            <tr><th>Box 連携（JWT）</th>
              <td><span className={`badge ${status.box ? "ok" : "failed"}`}>{status.box ? "環境変数設定済み" : "未設定"}</span></td></tr>
            <tr><th>GitHub Actions 手動実行</th>
              <td><span className={`badge ${status.githubTrigger ? "ok" : "failed"}`}>{status.githubTrigger ? "連携設定済み" : "未設定"}</span></td></tr>
            <tr><th>設定変更・手動実行（書き込み）</th>
              <td><span className={`badge ${write?.enabled ? "ok" : "warn"}`}>{writeLabel}</span></td></tr>
          </tbody>
        </table>
        <p className="note">
          パスワード入力なしで表示しています。重要操作（設定変更・手動実行・CSV 取り込み）を有効にする手順は
          docs/setup-vercel.md の「アクセス制御と書き込み許可」を参照してください。
          取得データの対象期間は「バックアップ履歴」タブで確認できます。
          月次実行は GitHub Actions（cron、UTC 表記）で動作し、Vercel 上では実行されません。
        </p>
      </div>
    </>
  );
}
