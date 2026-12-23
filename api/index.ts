// Farmo Auto Archive — 単一 Serverless エントリポイント（Vercel）
// 過去の Serverless Functions 数上限超過を繰り返さないため、API はこの 1 ファイルに集約し
// vercel.json の rewrite で /api/* をすべてここへルーティングする。
//
// v1.0.1: アプリ独自の管理者パスワード認証（/api/login・/api/logout・/api/me・セッション Cookie）を撤廃。
//   - 参照系 API（status / houses GET / settings GET / history / summary）はパスワードなしで利用できる
//   - 変更系 API（PUT houses / PUT settings / POST trigger / POST import）は「書き込み許可」がある場合のみ実行
//       1) Vercel Deployment Protection などの外部アクセス制御を有効にした運用で FARMO_WRITE_ACCESS=vercel-protection
//       2) 自動化向け: FARMO_ADMIN_TOKEN と一致する Authorization: Bearer / x-farmo-admin-token ヘッダー
//     どちらも無ければ読み取り専用（403）。既定は読み取り専用。
//
// エンドポイント:
//   GET  /api/status                 状態確認（環境変数の有無のみ。値は返さない）
//   GET/PUT /api/houses             ハウス管理（Box _config/houses.json）
//   GET/PUT /api/settings           定期実行・保存先などの設定（Box _config/settings.json）
//   GET  /api/history | /api/summary バックアップ履歴・ダッシュボード集計
//   POST /api/trigger               GitHub Actions への手動実行依頼（workflow_dispatch）
//   POST /api/import                手動 CSV 取り込み（Box Original CSV へ保存）
import crypto from "crypto";
import { getBox, boxRoot, boxEnvReady, BoxClient } from "./box";

// 管理画面からも編集できる初期ハウス登録候補（製品ID未確認の施設は空欄。推測して登録しない）
const DEFAULT_HOUSES = [
  { id: "suu8h", name: "木沢南棟", product_id: "suu8h", enabled: true },
  { id: "sn21f", name: "木沢北棟", product_id: "sn21f", enabled: true },
  { id: "", name: "鬼北ハウス3", product_id: "", enabled: false, note: "製品ID未確認（farmo画面で確認後に登録）" },
  { id: "syc96", name: "神山東棟南側", product_id: "syc96", enabled: true },
  { id: "s35x4", name: "神山東棟北側-育苗棚", product_id: "s35x4", enabled: true },
];

const DEFAULT_SETTINGS = {
  schedule_day_of_month: 1,
  schedule_jst_hour: 6,
  box_root_folder: "Farmo Auto Archive",
  overlap_days: 1,
  auto_fetch_enabled: false,
  auto_fetch_verified: false,
};

// ---- 書き込み（重要操作）の許可判定 ----
// アプリ独自のパスワードは使わない。重要操作は「外部のアクセス制御（Vercel Deployment Protection）で
// 守られた環境で、その設定をした運用者だけが有効化する」か「管理者トークンを提示する」場合のみ許可する。
const WRITE_ACCESS_ENV = "FARMO_WRITE_ACCESS";
const ADMIN_TOKEN_ENV = "FARMO_ADMIN_TOKEN";
const WRITE_ACCESS_PROTECTED = "vercel-protection";

export type WriteAccessMode = "read-only" | typeof WRITE_ACCESS_PROTECTED;

export function writeAccessMode(): WriteAccessMode {
  return String(process.env[WRITE_ACCESS_ENV] || "").trim().toLowerCase() === WRITE_ACCESS_PROTECTED
    ? WRITE_ACCESS_PROTECTED
    : "read-only";
}

function adminTokenConfigured(): boolean {
  return !!String(process.env[ADMIN_TOKEN_ENV] || "").trim();
}

function sameSecret(given: string, expected: string): boolean {
  // 長さの差で早期リターンしないよう、ハッシュ同士を定数時間比較する
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function writeAccess(req: any): { allowed: boolean; via: "token" | "vercel-protection" | "none"; mode: WriteAccessMode } {
  const mode = writeAccessMode();
  const expected = String(process.env[ADMIN_TOKEN_ENV] || "").trim();
  if (expected) {
    const h = req?.headers || {};
    const auth = String(h.authorization || h.Authorization || "");
    const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
    const given = bearer || String(h["x-farmo-admin-token"] || "");
    if (given && sameSecret(given, expected)) return { allowed: true, via: "token", mode };
  }
  if (mode === WRITE_ACCESS_PROTECTED) return { allowed: true, via: WRITE_ACCESS_PROTECTED, mode };
  return { allowed: false, via: "none", mode };
}

const WRITE_DENIED_MESSAGE =
  "この操作は現在無効です（読み取り専用モード）。Vercel Deployment Protection を有効にしたうえで環境変数 FARMO_WRITE_ACCESS=vercel-protection を設定するか、" +
  "管理者トークン（FARMO_ADMIN_TOKEN）を Authorization: Bearer で指定してください（手順: docs/setup-vercel.md）。";

function isWriteRequest(path: string, method: string): boolean {
  const m = method.toUpperCase();
  return (path === "houses" && m === "PUT") || (path === "settings" && m === "PUT") ||
    (path === "trigger" && m === "POST") || (path === "import" && m === "POST");
}

function json(res: any, code: number, body: any): void {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function fail(res: any, code: number, message: string): void {
  json(res, code, { error: message });
}

function readBody(req: any): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c: any) => {
      data += c;
      if (data.length > 8 * 1024 * 1024) { reject(new Error("payload too large (8MB)")); req.destroy(); }
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

async function readJson(req: any): Promise<any> {
  const raw = await readBody(req);
  return raw ? JSON.parse(raw) : {};
}

async function readJsonFile(box: BoxClient, folderId: string, name: string, fallback: any): Promise<any> {
  const f = await box.findFile(folderId, name);
  if (!f) return fallback;
  try {
    return JSON.parse((await box.downloadFile(f.id)).toString("utf-8"));
  } catch {
    return fallback;
  }
}

async function writeJsonFile(box: BoxClient, folderId: string, name: string, obj: any): Promise<void> {
  await box.uploadFile(folderId, name, Buffer.from(JSON.stringify(obj, null, 2), "utf-8"));
}

async function configFolder(box: BoxClient): Promise<string> {
  return box.ensureFolder(await boxRoot(box), ["_config"]);
}

async function historyFolder(box: BoxClient): Promise<string> {
  return box.ensureFolder(await boxRoot(box), ["_history"]);
}

export default async function handler(req: any, res: any): Promise<void> {
  const url = new URL(req.url || "/", "https://localhost");
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
  const method = String(req.method || "GET").toUpperCase();
  try {
    // 認証は行わない。v1.0.0 の /api/login・/api/logout・/api/me は廃止し、下の 404 に落ちる。
    if (path === "status" && method === "GET") {
      return json(res, 200, {
        box: boxEnvReady(),
        githubTrigger: !!(process.env.GITHUB_TRIGGER_TOKEN && process.env.GITHUB_REPO),
        // 値そのものは返さず、書き込み許可の状態だけを返す
        writeAccess: {
          mode: writeAccessMode(),
          enabled: writeAccessMode() === WRITE_ACCESS_PROTECTED,
          tokenConfigured: adminTokenConfigured(),
        },
        farmoAutoFetch: process.env.FARMO_AUTO_FETCH_ENABLED
          ? "設定あり（利用規約・実画面仕様の確認後に有効化。未検証）" : "未設定（手動CSV取り込み方式）",
      });
    }

    // ---- 重要操作（変更系 API）は書き込み許可がある場合のみ ----
    if (isWriteRequest(path, method) && !writeAccess(req).allowed) {
      return fail(res, 403, WRITE_DENIED_MESSAGE);
    }

    if (path === "houses") {
      const box = getBox();
      const cfg = await configFolder(box);
      if (method === "GET") {
        const saved = await readJsonFile(box, cfg, "houses.json", { houses: DEFAULT_HOUSES });
        return json(res, 200, saved);
      }
      if (method === "PUT") {
        const body = await readJson(req);
        const houses = Array.isArray(body.houses) ? body.houses : null;
        if (!houses) return fail(res, 400, "houses 配列が必要です");
        for (const h of houses) {
          if (typeof h.name !== "string" || !h.name.trim()) return fail(res, 400, "ハウス名は必須です");
          if (h.product_id && !/^[a-z0-9]+$/i.test(String(h.product_id))) {
            return fail(res, 400, "製品IDは farmo 画面で確認した英数字を入力してください（推測して登録しないでください）");
          }
        }
        await writeJsonFile(box, cfg, "houses.json", { houses });
        return json(res, 200, { houses });
      }
    }

    if (path === "settings") {
      const box = getBox();
      const cfg = await configFolder(box);
      if (method === "GET") {
        const saved = await readJsonFile(box, cfg, "settings.json", DEFAULT_SETTINGS);
        return json(res, 200, saved);
      }
      if (method === "PUT") {
        const body = await readJson(req);
        const merged = { ...DEFAULT_SETTINGS, ...(await readJsonFile(box, cfg, "settings.json", {})), ...body };
        await writeJsonFile(box, cfg, "settings.json", merged);
        return json(res, 200, merged);
      }
    }

    if (path === "history" && method === "GET") {
      const box = getBox();
      const log: any[] = await readJsonFile(box, await historyFolder(box), "log.json", []);
      const limit = parseInt(url.searchParams.get("limit") || "100", 10);
      return json(res, 200, { records: log.slice(-limit).reverse() });
    }

    if (path === "summary" && method === "GET") {
      const box = getBox();
      const cfg = await configFolder(box);
      const housesDoc = await readJsonFile(box, cfg, "houses.json", { houses: DEFAULT_HOUSES });
      const settings = await readJsonFile(box, cfg, "settings.json", DEFAULT_SETTINGS);
      const log: any[] = await readJsonFile(box, await historyFolder(box), "log.json", []);
      const okRuns = log.filter((r) => r.status === "ok");
      return json(res, 200, {
        house_count: housesDoc.houses.length,
        enabled_count: housesDoc.houses.filter((h: any) => h.enabled).length,
        last_backup: okRuns.length ? okRuns[okRuns.length - 1].ts : null,
        last_run: log.length ? log[log.length - 1] : null,
        success_count: okRuns.length,
        failed_count: log.filter((r) => r.status === "failed").length,
        box_connected: true,
        auto_fetch: settings.auto_fetch_verified ? "検証済み・有効" :
          settings.auto_fetch_enabled ? "設定済み・未検証" : "無効（手動CSV取り込み方式）",
      });
    }

    if (path === "trigger" && method === "POST") {
      const token = process.env.GITHUB_TRIGGER_TOKEN;
      const repo = process.env.GITHUB_REPO; // 例: owner/repo
      if (!token || !repo) return fail(res, 503, "GitHub 連携未設定（GITHUB_TRIGGER_TOKEN / GITHUB_REPO を Vercel 環境変数に設定してください）");
      const body = await readJson(req);
      const [owner, r] = repo.split("/");
      const gh = await fetch(`https://api.github.com/repos/${owner}/${r}/actions/workflows/monthly-backup.yml/dispatches`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
        body: JSON.stringify({
          ref: process.env.GITHUB_BRANCH || "main",
          inputs: {
            year: String(body.year || ""), month: String(body.month || ""),
            houses: String(body.houses || ""), mode: String(body.mode || "process"),
          },
        }),
      });
      if (!gh.ok && gh.status !== 204) {
        return fail(res, 502, `GitHub Actions の起動に失敗しました (HTTP ${gh.status})`);
      }
      return json(res, 200, { ok: true, message: "GitHub Actions へ実行を依頼しました（実行履歴は Actions およびバックアップ履歴画面で確認できます）" });
    }

    if (path === "import" && method === "POST") {
      const body = await readJson(req);
      const house = String(body.house || "").trim();
      const ym = String(body.ym || "").trim();
      const filename = String(body.filename || "").replace(/[\\/:*?"<>|]/g, "_");
      if (!house || !/^\d{6}$/.test(ym) || !filename.toLowerCase().endsWith(".csv")) {
        return fail(res, 400, "ハウス名・対象年月(yyyymm)・CSVファイル名が必要です");
      }
      const data = Buffer.from(String(body.content_b64 || ""), "base64");
      if (!data.length) return fail(res, 400, "CSV の内容が空です");
      const box = getBox();
      const folder = await box.ensureFolder(await boxRoot(box), [house, "Original CSV", ym]);
      const result = await box.uploadFile(folder, filename, data);
      const log: any[] = await readJsonFile(box, await historyFolder(box), "log.json", []);
      log.push({ ts: new Date().toISOString(), house, ym, kind: "manual-import",
                 csv_count: 1, record_count: 0, saved_files: [filename],
                 status: result.skipped ? "skipped" : "ok", error: "" });
      await writeJsonFile(box, await historyFolder(box), "log.json", log.slice(-1000));
      return json(res, 200, result);
    }

    return fail(res, 404, `未知のエンドポイント: /api/${path}`);
  } catch (exc: any) {
    // エラーメッセージに認証情報が載らないよう型名とメッセージのみ
    return fail(res, 500, `${exc?.name || "Error"}: ${exc?.message || "内部エラー"}`);
  }
}
