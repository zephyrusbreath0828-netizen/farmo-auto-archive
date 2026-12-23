import { useState } from "react";
import { api } from "../lib/api";

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.login(password);
      onLogin();
    } catch (exc: any) {
      setError(exc.message || "ログインに失敗しました");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap" style={{ maxWidth: 380, margin: "80px auto" }}>
      <div className="card">
        <h2>管理画面ログイン</h2>
        <form onSubmit={submit}>
          <label className="field">
            <span>管理者パスワード</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn" type="submit" disabled={busy || !password}>
            {busy ? "確認中…" : "ログイン"}
          </button>
        </form>
        <p className="note">
          パスワードは Vercel 環境変数 <code>ADMIN_PASSWORD_HASH</code>（SHA-256）で管理され、
          ブラウザーには保存されません。
        </p>
      </div>
    </div>
  );
}
