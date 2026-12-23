import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { House } from "../lib/types";

export default function Houses() {
  const [houses, setHouses] = useState<House[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<House[]>([]);
  // 書き込み（保存）が許可されているか。既定は false（安全側）。
  const [canWrite, setCanWrite] = useState(false);

  const load = async () => {
    try {
      const doc = await api.houses();
      setHouses(doc.houses);
      setDraft(doc.houses.map((h) => ({ ...h })));
    } catch (e: any) {
      setError(e.message);
    }
  };
  useEffect(() => {
    load();
    api.status().then((s) => setCanWrite(s.writeAccess?.enabled === true)).catch(() => setCanWrite(false));
  }, []);

  const update = (i: number, patch: Partial<House>) => {
    setDraft((prev) => prev.map((h, idx) => (idx === i ? { ...h, ...patch } : h)));
  };

  const addRow = () => setDraft((prev) => [...prev, { id: "", name: "", product_id: "", enabled: false }]);

  const save = async () => {
    setError(""); setMessage("");
    try {
      const doc = await api.saveHouses(draft);
      setHouses(doc.houses);
      setDraft(doc.houses.map((h) => ({ ...h })));
      setMessage("保存しました");
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (error && !houses.length) return <div className="card"><p className="error">{error}</p></div>;

  return (
    <div className="card">
      <h2>ハウス管理</h2>
      {!canWrite && (
        <p className="note">
          現在は読み取り専用（保存は無効）です。保存を有効にするには docs/setup-vercel.md の「アクセス制御と書き込み許可」を参照してください。
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>ハウス名</th><th>製品ID</th><th>有効</th><th>備考</th>
          </tr>
        </thead>
        <tbody>
          {draft.map((h, i) => (
            <tr key={i}>
              <td><input value={h.name} onChange={(e) => update(i, { name: e.target.value })} /></td>
              <td><input value={h.product_id} placeholder="未確認なら空欄" onChange={(e) => update(i, { product_id: e.target.value })} /></td>
              <td>
                <select value={h.enabled ? "1" : "0"} onChange={(e) => update(i, { enabled: e.target.value === "1" })}>
                  <option value="1">有効</option>
                  <option value="0">無効</option>
                </select>
              </td>
              <td><span className="note">{h.note || ""}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn ghost" onClick={addRow} disabled={!canWrite}>+ 行追加</button>
        <button className="btn" onClick={save} disabled={!canWrite}>保存</button>
      </div>
      {message && <p className="success">{message}</p>}
      {error && <p className="error">{error}</p>}
      <p className="note">
        製品ID は farmo クラウドのログイン後画面で確認できた値のみ登録してください（推測して登録しない）。
        取得可能な観測項目は、初回 CSV 取得時に自動認識され、バックアップ履歴の <code>columns</code> に記録されます。
      </p>
    </div>
  );
}
