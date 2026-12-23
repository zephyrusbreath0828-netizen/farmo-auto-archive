// Farmo Auto Archive — 認証ユーティリティ（Vercel Serverless 用）
// - 管理画面パスワードは環境変数 ADMIN_PASSWORD_HASH（SHA-256 hex）で与える
// - セッションは HttpOnly クッキー（HMAC 署名付きトークン）。localStorage に
//   パスワードやトークンを平文保存しない
import crypto from "crypto";

export const COOKIE_NAME = "faa_session";
const SESSION_HOURS = 12;

function secret(): string {
  // 未設定でも動作するが、運用では必ず設定すること（docs/setup-vercel.md）
  return process.env.AUTH_SECRET || "farmo-auto-archive-dev-secret";
}

export function checkPassword(password: string): boolean {
  const expected = (process.env.ADMIN_PASSWORD_HASH || "").trim().toLowerCase();
  if (!expected) return false; // パスワード未設定ならログイン不可
  const actual = crypto.createHash("sha256").update(password).digest("hex");
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function makeToken(): string {
  const payload = String(Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600);
  const sig = crypto.createHmac("sha256", secret()).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

export function checkToken(token?: string): boolean {
  if (!token || !token.includes(".")) return false;
  const payload = token.slice(0, token.lastIndexOf("."));
  const sig = token.slice(token.lastIndexOf(".") + 1);
  const expected = crypto.createHmac("sha256", secret()).update(payload).digest("hex");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return parseInt(payload, 10) > Math.floor(Date.now() / 1000);
}

export function sessionCookie(token: string): string {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}`;
}

export function clearCookie(): string {
  return `${COOKIE_NAME}=; HttpOnly; Secure; Path=/; Max-Age=0`;
}

export function getCookie(req: any, name: string): string | undefined {
  const header: string = req.headers?.cookie || "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}
