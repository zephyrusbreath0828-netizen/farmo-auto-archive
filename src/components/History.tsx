import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { HistoryRecord } from "../lib/types";

function badge(status: string) {
  if (status === "ok" || status === "imported") return <span className="badge ok">{status}</span>;
  if (status === "failed") return <span className="badge failed">failed</span>;
  if (status === "empty" || status === "skipped") return <span className="badge warn">{status}</span>;
  return <span className="badge muted">{status}</span>;
}

export default function History() {
  const [records, setRecords] = useState<HistoryRecord[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api.history().then((d) => setRecords(d.records)).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="card"><p className="error">{error}</p></div>;

  const months = Array.from(new Set(records.map((r) => r.ym))).sort().reverse();

  return (
    <div className="card">
      <h2>バックアップ履歴</h2>
      {months.length > 0 && (
        <p className="note">取得データの対象期間: {months[0]} 〜 {months[months.length - 1]}</p>
      )}
      {!records.length && <p className="note">履歴はまだありません（初回バックアップ実行後に表示されます）。</p>}
      {records.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>実行日時</th><th>対象ハウス</th><th>対象年月</th><th>CSV数</th>
              <th>レコード数</th><th>重複排除</th><th>状態</th><th>エラー内容</th>
            </tr>
          </thead>
          <tbody>
            {records.map((r, i) => (
              <tr key={i}>
                <td>{r.ts}</td>
                <td>{r.house}</td>
                <td>{r.ym}</td>
                <td>{r.csv_count ?? "—"}</td>
                <td>{r.record_count ?? "—"}</td>
                <td>{r.dropped_duplicates ?? "—"}</td>
                <td>{badge(r.status)}</td>
                <td style={{ maxWidth: 320, wordBreak: "break-all" }}>{r.error || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
