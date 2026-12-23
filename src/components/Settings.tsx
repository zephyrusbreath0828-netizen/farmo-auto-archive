import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Settings, Status } from "../lib/types";

export default function Settings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  // 手動実行フォーム
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [houses, setHouses] = useState("");
  const [mode, setMode] = useState("process");

  // 手動 CSV 取り込みフォーム
  const [impHouse, setImpHouse] = useState("");
  const [impYm, setImpYm] = useState("");
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    Promise.all([api.settings(), api.status()])
      .then(([s, st]) => { setSettings(s); setStatus(st); })
      .catch((e) => setError(e.message));
  }, []);

  // 書き込み（設定変更・手動実行・取り込み）の許可。既定は false（安全側）。
  const canWrite = status?.writeAccess?.enabled === true;

  const save = async (patch: Partial<Settings>) => {
    setError(""); setMessage("");
    try {
      const s = await api.saveSettings(patch);
      setSettings(s);
      setMessage("保存しました");
    } catch (e: any) { setError(e.message); }
  };

  const trigger = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const r = await api.trigger({ year, month, houses, mode });
      setMessage(r.message);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  const doImport = async () => {
    if (!file) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const buf = await file.arrayBuffer();
      const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
      const r = await api.importCsv({ house: impHouse, ym: impYm, filename: file.name, content_b64: b64 });
      setMessage(r.skipped ? "同一内容のため保存をスキップしました（重複検出）" : `保存しました: ${r.name}`);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  if (!settings || !status) return <div className="loading">読み込み中…</div>;

  return (
    <>
      {message && <div className="card"><p className="success">{message}</p></div>}
      {error && <div className="card"><p className="error">{error}</p></div>}
      {!canWrite && (
        <div className="card">
          <p className="note">
            現在は<strong>読み取り専用</strong>です。設定の保存・バックアップ手動実行・CSV 取り込みのボタンは無効になっています。
            有効にするには、Vercel の Deployment Protection を設定したうえで環境変数 <code>FARMO_WRITE_ACCESS=vercel-protection</code> を追加してください
            （手順: docs/setup-vercel.md）。自動化から呼ぶ場合は <code>FARMO_ADMIN_TOKEN</code> の指定でも許可されます。
          </p>
        </div>
      )}

      <div className="card">
        <h2>farmo 接続設定</h2>
        <p className="note">
          farmo の認証情報（<code>FARMO_EMAIL</code> / <code>FARMO_PASSWORD</code>）は GitHub Secrets のみに保存され、
          管理画面（Vercel）・ブラウザー・localStorage には保存されません。
          自動操作は farmo の利用規約・画面仕様の確認後に有効化してください（Phase 3・未検証）。
        </p>
        <label className="field">
          <span>farmo 自動操作の意図設定（実行には別途 検証済みフラグが必要）</span>
          <select value={settings.auto_fetch_enabled ? "1" : "0"} disabled={!canWrite}
                  onChange={(e) => save({ auto_fetch_enabled: e.target.value === "1" })}>
            <option value="0">無効（手動 CSV 取り込み方式）</option>
            <option value="1">有効化を意図（要検証）</option>
          </select>
        </label>
        <p className="note">現在の状態: {status.farmoAutoFetch}</p>
      </div>

      <div className="card">
        <h2>Box 接続設定 / 保存先フォルダー</h2>
        <label className="field">
          <span>Box ルート直下に作成するフォルダー名</span>
          <input value={settings.box_root_folder} disabled={!canWrite}
                 onChange={(e) => setSettings({ ...settings, box_root_folder: e.target.value })} />
        </label>
        <p className="note">Box 接続状態: {status.box ? "環境変数設定済み" : "未設定（docs/setup-box.md を参照）"}</p>
        <button className="btn" disabled={!canWrite} onClick={() => save({ box_root_folder: settings.box_root_folder })}>保存</button>
        <p className="note">フォルダー構成は「{settings.box_root_folder}/&lt;ハウス名&gt;/Original CSV・Monthly CSV・Excel」で自動作成されます。</p>
      </div>

      <div className="card">
        <h2>定期実行設定</h2>
        <label className="field">
          <span>実行日（毎月）</span>
          <input type="number" min={1} max={28} value={settings.schedule_day_of_month} disabled={!canWrite}
                 onChange={(e) => setSettings({ ...settings, schedule_day_of_month: Number(e.target.value) })} />
        </label>
        <label className="field">
          <span>実行時刻（日本時間・時）</span>
          <input type="number" min={0} max={23} value={settings.schedule_jst_hour} disabled={!canWrite}
                 onChange={(e) => setSettings({ ...settings, schedule_jst_hour: Number(e.target.value) })} />
        </label>
        <button className="btn" disabled={!canWrite}
                onClick={() => save({ schedule_day_of_month: settings.schedule_day_of_month, schedule_jst_hour: settings.schedule_jst_hour })}>保存</button>
        <p className="note">
          実体は GitHub Actions の cron（UTC 表記）です。管理画面の希望時刻を反映するには
          docs/setup-github.md の手順で workflow の cron 行を更新してください（UTC = 日本時間 − 9時間）。
        </p>
      </div>

      <div className="card">
        <h2>バックアップ手動実行（GitHub Actions へ依頼）</h2>
        <div className="row">
          <label className="field"><span>対象年（空欄なら前月）</span>
            <input value={year} placeholder="2026" disabled={!canWrite} onChange={(e) => setYear(e.target.value)} /></label>
          <label className="field"><span>対象月（空欄なら前月）</span>
            <input value={month} placeholder="11" disabled={!canWrite} onChange={(e) => setMonth(e.target.value)} /></label>
          <label className="field"><span>対象ハウス（カンマ区切り・空欄なら全有効ハウス）</span>
            <input value={houses} placeholder="木沢南棟,木沢北棟" disabled={!canWrite} onChange={(e) => setHouses(e.target.value)} /></label>
          <label className="field"><span>モード</span>
            <select value={mode} disabled={!canWrite} onChange={(e) => setMode(e.target.value)}>
              <option value="process">process（Box の原本CSVを結合・Excel生成）</option>
              <option value="auto">auto（farmo 自動取得込み・Phase 3）</option>
              <option value="fetch-only">fetch-only（取得と原本保存のみ）</option>
            </select></label>
          <button className="btn" onClick={trigger} disabled={busy || !canWrite}>{busy ? "依頼中…" : "実行を依頼"}</button>
        </div>
        <p className="note">
          実行は GitHub Actions 上で行われます（Vercel ではブラウザー自動操作を実行しません）。
          失敗した処理は、同じ対象を指定して再実行すると未完了ハウスのみ処理されます（重複実行防止つき）。
          過去データの一括取得は、対象年月を過去に指定すると 14 日以下へ自動分割して取得します。
        </p>
      </div>

      <div className="card">
        <h2>手動 CSV 取り込み（farmo 画面からダウンロードした CSV）</h2>
        <div className="row">
          <label className="field"><span>ハウス名</span>
            <input value={impHouse} placeholder="木沢南棟" disabled={!canWrite} onChange={(e) => setImpHouse(e.target.value)} /></label>
          <label className="field"><span>対象年月（yyyymm）</span>
            <input value={impYm} placeholder="202611" disabled={!canWrite} onChange={(e) => setImpYm(e.target.value)} /></label>
          <label className="field"><span>CSV ファイル</span>
            <input type="file" accept=".csv,text/csv" disabled={!canWrite} onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
          <button className="btn" onClick={doImport} disabled={busy || !canWrite || !file || !impHouse || !/^\d{6}$/.test(impYm)}>取り込む</button>
        </div>
        <p className="note">
          取り込んだ原本 CSV は Box の Original CSV/&lt;対象年月&gt;/ へ保存されます（チェックサムで重複検出）。
          その後「process」モードの手動実行で月次 CSV・Excel が生成されます。1 ファイルあたり 8MB まで。
        </p>
      </div>
    </>
  );
}
