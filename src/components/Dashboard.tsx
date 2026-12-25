import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Status, Summary } from "../lib/types";
import { APP_VERSION } from "../lib/version";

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
    <p className="note">Vercel の Functions ログで構造化ログ（api_path / error_class / stage）を確認してください。</p></div>;
  if (!summary || !status) return <div className="loading">読み込み中…</div>;

  const nextRun = summary.last_backup
    ? `毎月 ${summary.last_run?.ym ?? ""} 分の実績あり（定期実行: 毎月1日 日本時間）`
    : "未実行（毎月1日 日本時間に前月分を実行予定）";
  const boxBadge = summary.box_state === "接続済み" ? "ok" : summary.box_state === "接続失敗" ? "failed" : "warn";

  return (
    <>
      <p className="note">管理画面バージョン: v{APP_VERSION}</p>
      {summary.warning && <div className="card"><p className="error">{summary.warning}</p>
        {summary.box_state === "未設定" && summary.box_missing_env && summary.box_missing_env.length > 0 && (
          <p className="note">未設定の Box 環境変数: {summary.box_missing_env.join(" / ")}（値は表示されません。docs/setup-box.md を参照）</p>
        )}
      </div>}
      <div className="grid">
        <div className="stat"><div className="label">登録ハウス数</div>
          <div className="value">{summary.enabled_count} / {summary.house_count} 有効</div></div>
        <div className="stat"><div className="label">最終バックアップ</div>
          <div className="value" style={{ fontSize: 15 }}>{fmt(summary.last_backup)}</div></div>
        <div className="stat"><div className="label">成功 / 失敗（履歴累計）</div>
          <div className="value">{summary.success_count} <small>/ {summary.failed_count}</small></div></div>
        <div className={`stat ${summary.box_state === "接続済み" ? "ok" : ""}`}>
          <div className="label">Box 接続状態</div>
          <div className="value" style={{ fontSize: 16 }}>
            <span className={`badge ${boxBadge}`}>{summary.box_state || "未設定"}</span>
          </div></div>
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
              <td><span className={`badge ${status.box === "接続済み" ? "ok" : status.box === "接続失敗" ? "failed" : "warn"}`}>{status.box}</span>
                {status.box === "未設定" && status.missingEnv.length > 0 && (
                  <span className="note">（未設定: {status.missingEnv.join(" / ")}）</span>
                )}
                {status.box === "接続失敗" && status.boxError && (
                  <span className="note">（{status.boxError}）</span>
                )}
              </td></tr>
            <tr><th>GitHub Actions 手動実行</th>
              <td><span className={`badge ${status.githubTrigger ? "ok" : "failed"}`}>{status.githubTrigger ? "連携設定済み" : "未設定"}</span></td></tr>
            <tr><th>変更系操作の保護（実行依頼・設定変更・取り込み）</th>
              <td><span className={`badge ${status.mutationsEnabled ? "ok" : "warn"}`}>
                {status.mutationsEnabled
                  ? "有効（Vercel Deployment Protection 由来のアクセス制御が設定済み）"
                  : "無効化中（MANAGEMENT_PROTECTION 未設定のため重要操作を停止・参照のみ可能）"}</span></td></tr>
          </tbody>
        </table>
        <p className="note">
          取得データの対象期間は「バックアップ履歴」タブで確認できます。
          月次実行は GitHub Actions（cron、UTC 表記）で動作し、Vercel 上では実行されません。
        </p>
      </div>
    </>
  );
}
