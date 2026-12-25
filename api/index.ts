// Farmo Auto Archive — 単一 Serverless エントリポイント（Vercel）
// 過去の Serverless Functions 数上限超過を繰り返さないため、API はこの 1 ファイルに集約し
// vercel.json の rewrite（/api/(.*) → /api/index?__path=$1）で /api/* をすべてここへルーティングする。
//
// v1.0.2（モジュール読み込みエラー修正）:
// - Box クライアントを本ファイルへ統合（api/box.ts は廃止）。Vercel 実行環境で
//   ERR_MODULE_NOT_FOUND: Cannot find module '/var/task/api/box' が発生する問題を、
//   実行時の相対モジュール解決自体を不要にすることで恒久解消。
// v1.0.1（API安定化）:
// - 管理者パスワード認証（/api/login・/api/me 等）は廃止済み。本ファイルは auth.ts に依存しない。
// - 元リクエストパスは rewrite のクエリ __path で受け取り、req.url が書き換え後でも
//   正しいエンドポイントへ振り分ける。
// - Box 未接続は「正常な初期状態」: GET 系（status/summary/houses/history/settings）は
//   初期値を返して 200。Box 未設定・接続失敗を区別して画面へ通知する。
// - エラーは構造化ログ（APIパス・メソッド・分類・段階・時刻）で Vercel ログへ出力する。
//   秘密鍵・トークン・パスワード・Cookie は記録しない。
// - 重要操作（実行依頼・設定変更・CSV取り込み）は無認証では公開しない:
//   Vercel 側の Deployment Protection を確認できない場合は 403 で無効のままにする
//   （MANAGEMENT_PROTECTION=vercel は「保護を有効化した運用者が明示的に設定する」フラグ）。
// v1.0.2（モジュール読み込みエラー修正）:
// - Box クライアントを本ファイルへ統合（api/box.ts は廃止）。Vercel 実行環境で
//   ERR_MODULE_NOT_FOUND: Cannot find module '/var/task/api/box' が発生する問題を、
//   実行時の相対モジュール解決自体を不要にすることで恒久解消。
// v1.0.1（API安定化）:
// - 管理者パスワード認証（/api/login・/api/me 等）は廃止済み。
import crypto from "crypto";

// ---- Box REST クライアント（旧 api/box.ts の内容を統合・JWT Grant・SDK 不使用）----
const TOKEN_URL = "https://api.box.com/oauth2/token";
const API = "https://api.box.com/2.0";
const UPLOAD = "https://upload.box.com/2.0";

export function boxEnvReady(): boolean {
  return !!(process.env.BOX_CLIENT_ID && process.env.BOX_CLIENT_SECRET
    && process.env.BOX_ENTERPRISE_ID && process.env.BOX_PRIVATE_KEY);
}

export class BoxClient {
  private id: string;
  private secret: string;
  private ent: string;
  private key: string;
  private pass: string;
  private token?: string;
  private tokenExp = 0;

  constructor() {
    this.id = process.env.BOX_CLIENT_ID || "";
    this.secret = process.env.BOX_CLIENT_SECRET || "";
    this.ent = process.env.BOX_ENTERPRISE_ID || "";
    const raw = process.env.BOX_PRIVATE_KEY || "";
    this.key = raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;
    this.pass = process.env.BOX_PRIVATE_KEY_PASSPHRASE || "";
  }

  async getToken(): Promise<string> {
    if (this.token && Date.now() < this.tokenExp - 60_000) return this.token;
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o: any) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
      iss: this.id, sub: this.ent, aud: "https://api.box.com/oauth2/token",
      box_sub_type: "enterprise", jti: crypto.randomUUID(), exp: now + 45, iat: now,
    })}`;
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(unsigned);
    const sig = signer.sign({ key: this.key, passphrase: this.pass || undefined }, "base64url");
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${unsigned}.${sig}`,
        client_id: this.id,
        client_secret: this.secret,
      }),
    });
    if (!res.ok) throw new Error(`Box トークン取得に失敗しました (HTTP ${res.status})`);
    const body: any = await res.json();
    this.token = body.access_token;
    this.tokenExp = Date.now() + (body.expires_in ?? 3600) * 1000;
    return this.token!;
  }

  private async req(url: string, init: RequestInit = {}, retried = 0): Promise<Response> {
    const headers = { ...(init.headers || {}), Authorization: `Bearer ${await this.getToken()}` };
    const res = await fetch(url, { ...init, headers });
    if ([429, 500, 502, 503, 504].includes(res.status) && retried < 2) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** retried));
      return this.req(url, init, retried + 1);
    }
    return res;
  }

  async listItems(folderId: string): Promise<any[]> {
    const items: any[] = [];
    let offset = 0;
    for (;;) {
      const res = await this.req(`${API}/folders/${folderId}/items?fields=name,size,sha1,type,id&limit=200&offset=${offset}`);
      if (!res.ok) throw new Error(`Box フォルダ一覧取得に失敗 (HTTP ${res.status})`);
      const body: any = await res.json();
      const entries: any[] = body.entries || [];
      items.push(...entries);
      offset += entries.length;
      if (!entries.length || offset >= (body.total_count ?? items.length)) break;
    }
    return items;
  }

  async ensureFolder(rootId: string, parts: string[]): Promise<string> {
    let current = rootId;
    for (const part of parts) {
      const found = (await this.listItems(current)).find((i) => i.type === "folder" && i.name === part);
      if (found) { current = found.id; continue; }
      const res = await this.req(`${API}/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: part, parent: { id: current } }),
      });
      if (!res.ok && res.status !== 409) throw new Error(`Box フォルダ作成に失敗 (${part}, HTTP ${res.status})`);
      current = res.ok ? (await res.json()).id : (await this.listItems(current)).find((i) => i.name === part)!.id;
    }
    return current;
  }

  async findFile(folderId: string, name: string): Promise<any | undefined> {
    return (await this.listItems(folderId)).find((i) => i.type === "file" && i.name === name);
  }

  async uploadFile(folderId: string, name: string, data: Buffer): Promise<any> {
    const sha1 = crypto.createHash("sha1").update(data).digest("hex");
    const existing = await this.findFile(folderId, name);
    if (existing?.sha1 === sha1) {
      return { skipped: true, reason: "identical-file-exists", file_id: existing.id, name };
    }
    let targetName = name;
    let n = 1;
    while (await this.findFile(folderId, targetName)) {
      const dot = name.lastIndexOf(".");
      targetName = dot > 0 ? `${name.slice(0, dot)}(${n})${name.slice(dot)}` : `${name}(${n})`;
      n += 1;
    }
    const form = new FormData();
    form.append("attributes", JSON.stringify({ name: targetName, parent: { id: folderId } }));
    form.append("file", new Blob([new Uint8Array(data)]), targetName);
    const res = await this.req(`${UPLOAD}/files/content`, { method: "POST", body: form });
    if (!res.ok) throw new Error(`Box アップロードに失敗 (${targetName}, HTTP ${res.status})`);
    const fileId = (await res.json()).entries[0].id;
    const info = await this.req(`${API}/files/${fileId}?fields=name,size,sha1`);
    if (!info.ok) throw new Error(`Box アップロード後の検証に失敗 (${targetName})`);
    const meta: any = await info.json();
    if (meta.sha1 !== sha1 || Number(meta.size) !== data.length) {
      throw new Error(`Box アップロード検証不一致 (${targetName}): sha1/size が一致しません`);
    }
    return { skipped: false, file_id: fileId, name: targetName, sha1, size: data.length, verified: true };
  }

  async downloadFile(fileId: string): Promise<Buffer> {
    const res = await this.req(`${API}/files/${fileId}/content`);
    if (!res.ok) throw new Error(`Box ダウンロードに失敗 (file=${fileId}, HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async verifyConnection(): Promise<void> {
    // 軽量な接続検証（自分自身のユーザー情報を取得・内容は使わない）
    const res = await this.req(`${API}/users/me`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }
}

export function getBox(): BoxClient {
  if (!boxEnvReady()) throw new Error("Box 未接続（Vercel 環境変数 BOX_CLIENT_ID / BOX_ENTERPRISE_ID / BOX_PRIVATE_KEY を設定してください）");
  return new BoxClient();
}

export async function boxRoot(box: BoxClient): Promise<string> {
  const rootId = process.env.BOX_ROOT_FOLDER_ID || "0";
  return box.ensureFolder(rootId, ["Farmo Auto Archive"]);
}

const APP_VERSION = "1.0.2"; // package.json の version と一致させる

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

const PROTECTION_MESSAGE =
  "重要な操作は無効化されています。Vercel の Deployment Protection（アクセス制御）を有効にした運用者のみ、" +
  "環境変数 MANAGEMENT_PROTECTION=vercel を設定して再デプロイしてください（docs/setup-vercel.md）。";

// ------------------------------------------------------------------
// ログ（秘密情報を記録しない構造化ログ）
// ------------------------------------------------------------------
function logApi(level: "error" | "info", apiPath: string, method: string,
                classification: string, stage: string, detail: string): void {
  const rec = {
    ts: new Date().toISOString(),
    level,
    api_path: apiPath,
    http_method: method,
    error_class: classification,
    stage,
    detail,
  };
  if (level === "error") console.error(JSON.stringify(rec));
  else console.log(JSON.stringify(rec));
}

// ------------------------------------------------------------------
// HTTP ヘルパ
// ------------------------------------------------------------------
function json(res: any, code: number, body: any): void {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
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

// ------------------------------------------------------------------
// パス解決（rewrite 後の req.url と __path クエリの両方に対応）
// ------------------------------------------------------------------
function resolveApiPath(req: any, url: URL): string {
  const qp = url.searchParams.get("__path") || "";
  // url は req.url（フル URL でもパス形式でも）から生成済みのため pathname で判定できる
  const m = url.pathname.match(/^\/api\/(.+)$/);
  let path = m ? m[1] : "";
  // 書き換え後の URL（/api/index）や解決不能な場合は __path を優先
  if (!path || path === "index") path = qp;
  return path.replace(/\/+$/, "");
}

// ------------------------------------------------------------------
// Box 状態（未設定 / 接続失敗 / 接続済み を区別）
// ------------------------------------------------------------------
function missingBoxEnv(): string[] {
  // BOX_PRIVATE_KEY_PASSPHRASE は鍵により必須のため推奨リストに含める。
  // BOX_ROOT_FOLDER_ID は既定 "0"（ルート）で動作するため必須扱いにしない。
  const required: [string, string | undefined][] = [
    ["BOX_CLIENT_ID", process.env.BOX_CLIENT_ID],
    ["BOX_CLIENT_SECRET", process.env.BOX_CLIENT_SECRET],
    ["BOX_ENTERPRISE_ID", process.env.BOX_ENTERPRISE_ID],
    ["BOX_PRIVATE_KEY", process.env.BOX_PRIVATE_KEY],
    ["BOX_PRIVATE_KEY_PASSPHRASE", process.env.BOX_PRIVATE_KEY_PASSPHRASE],
  ];
  return required.filter(([, v]) => !v).map(([k]) => k);
}

type BoxState = "未設定" | "接続失敗" | "接続済み";

async function boxState(): Promise<{ state: BoxState; missing: string[]; error: string }> {
  const missing = missingBoxEnv();
  if (missing.length) return { state: "未設定", missing, error: "" };
  try {
    await getBox().verifyConnection();
    return { state: "接続済み", missing, error: "" };
  } catch (exc: any) {
    const msg = `${exc?.name || "Error"}: ${exc?.message || "unknown"}`;
    logApi("error", "/api/status", "GET", "box_auth_failed", "verifyConnection", msg);
    return { state: "接続失敗", missing, error: msg };
  }
}

// Box に触る読み取り処理を安全に実行する（未設定・失敗時はフォールバックと状態を返す）
async function readWithBox<T>(stage: string, fn: (box: BoxClient) => Promise<T>,
                              fallback: T): Promise<{ data: T; boxState: BoxState; warning: string }> {
  if (missingBoxEnv().length) {
    return { data: fallback, boxState: "未設定", warning: "" };
  }
  try {
    const data = await fn(getBox());
    return { data, boxState: "接続済み", warning: "" };
  } catch (exc: any) {
    const msg = `${exc?.name || "Error"}: ${exc?.message || "unknown"}`;
    logApi("error", "(read)", "GET", "box_read_failed", stage, msg);
    return { data: fallback, boxState: "接続失敗", warning: `Box の読み取りに失敗しました（${stage}）。初期値を表示しています。` };
  }
}

function mutationsAllowed(): boolean {
  // Vercel Deployment Protection（Vercel Authentication）を有効化した運用者だけが
  // このフラグを設定する運用。API 側からプラットフォーム設定を検証できないため、
  // フラグが無い場合は常に無効（403）とする。
  return process.env.MANAGEMENT_PROTECTION === "vercel";
}

// ------------------------------------------------------------------
// Box 上の設定・履歴ファイル
// ------------------------------------------------------------------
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

export default async function handler(req: any, res: any): Promise<void> {
  let url: URL;
  try {
    url = new URL(req.url || "/", "https://localhost");
  } catch {
    return fail(res, 400, "不正なリクエスト URL です");
  }
  const path = resolveApiPath(req, url);
  const method = (req.method || "GET").toUpperCase();
  try {
    // ---- 参照系（GET）は公開。変更系（POST/PUT）は保護設定がない場合は無効化 ----
    if ((method === "POST" || method === "PUT") && !mutationsAllowed()) {
      return fail(res, 403, PROTECTION_MESSAGE);
    }

    if (path === "status" && method === "GET") {
      const bs = await boxState();
      return json(res, 200, {
        version: APP_VERSION,             // 例: "1.0.2"
        box: bs.state,                    // "未設定" | "接続失敗" | "接続済み"
        boxError: bs.error,
        missingEnv: bs.missing,
        githubTrigger: !!(process.env.GITHUB_TRIGGER_TOKEN && process.env.GITHUB_REPO),
        mutationsEnabled: mutationsAllowed(),
        farmoAutoFetch: process.env.FARMO_AUTO_FETCH_ENABLED
          ? "設定あり（利用規約・実画面仕様の確認後に有効化。未検証）" : "未設定（手動CSV取り込み方式）",
      });
    }

    if (path === "houses") {
      if (method === "GET") {
        const r = await readWithBox("houses", async (box) => {
          const cfg = await box.ensureFolder(await boxRoot(box), ["_config"]);
          return await readJsonFile(box, cfg, "houses.json", { houses: DEFAULT_HOUSES });
        }, { houses: DEFAULT_HOUSES });
        return json(res, 200, { houses: r.data.houses ?? DEFAULT_HOUSES, box_state: r.boxState, warning: r.warning });
      }
      if (method === "PUT") {
        if (missingBoxEnv().length) return fail(res, 503, "Box 未接続のため保存できません（docs/setup-box.md を参照して接続してください）");
        const body = await readJson(req);
        const houses = Array.isArray(body.houses) ? body.houses : null;
        if (!houses) return fail(res, 400, "houses 配列が必要です");
        for (const h of houses) {
          if (typeof h.name !== "string" || !h.name.trim()) return fail(res, 400, "ハウス名は必須です");
          if (h.product_id && !/^[a-z0-9]+$/i.test(String(h.product_id))) {
            return fail(res, 400, "製品IDは farmo 画面で確認した英数字を入力してください（推測して登録しないでください）");
          }
        }
        const box = getBox();
        const cfg = await box.ensureFolder(await boxRoot(box), ["_config"]);
        await writeJsonFile(box, cfg, "houses.json", { houses });
        return json(res, 200, { houses });
      }
    }

    if (path === "settings") {
      if (method === "GET") {
        const r = await readWithBox("settings", async (box) => {
          const cfg = await box.ensureFolder(await boxRoot(box), ["_config"]);
          return await readJsonFile(box, cfg, "settings.json", DEFAULT_SETTINGS);
        }, DEFAULT_SETTINGS);
        return json(res, 200, { ...DEFAULT_SETTINGS, ...r.data, box_state: r.boxState, warning: r.warning });
      }
      if (method === "PUT") {
        if (missingBoxEnv().length) return fail(res, 503, "Box 未接続のため保存できません（docs/setup-box.md を参照して接続してください）");
        const body = await readJson(req);
        const box = getBox();
        const cfg = await box.ensureFolder(await boxRoot(box), ["_config"]);
        const merged = { ...DEFAULT_SETTINGS, ...(await readJsonFile(box, cfg, "settings.json", {})), ...body };
        await writeJsonFile(box, cfg, "settings.json", merged);
        return json(res, 200, merged);
      }
    }

    if (path === "history" && method === "GET") {
      const r = await readWithBox("history", async (box) => {
        const hf = await box.ensureFolder(await boxRoot(box), ["_history"]);
        return await readJsonFile(box, hf, "log.json", []);
      }, []);
      const limit = parseInt(url.searchParams.get("limit") || "100", 10);
      return json(res, 200, { records: (r.data as any[]).slice(-limit).reverse(), box_state: r.boxState, warning: r.warning });
    }

    if (path === "summary" && method === "GET") {
      const bs = await boxState();
      if (bs.state !== "接続済み") {
        // Box 未設定・接続失敗でもダッシュボードが表示されるよう初期値を返す（200）
        return json(res, 200, {
          house_count: DEFAULT_HOUSES.length,
          enabled_count: DEFAULT_HOUSES.filter((h) => h.enabled).length,
          last_backup: null,
          last_run: null,
          success_count: 0,
          failed_count: 0,
          box_connected: false,
          box_state: bs.state,
          box_missing_env: bs.missing,
          box_error: bs.error,
          auto_fetch: "無効（手動CSV取り込み方式）",
          warning: bs.state === "未設定"
            ? "Box が未接続のため、保存済みデータの表示はできません（docs/setup-box.md を参照）"
            : "Box への接続に失敗したため、保存済みデータの表示はできません",
        });
      }
      const r = await readWithBox("summary", async (box) => {
        const root = await boxRoot(box);
        const cfg = await box.ensureFolder(root, ["_config"]);
        const hf = await box.ensureFolder(root, ["_history"]);
        const housesDoc = await readJsonFile(box, cfg, "houses.json", { houses: DEFAULT_HOUSES });
        const settings = await readJsonFile(box, cfg, "settings.json", DEFAULT_SETTINGS);
        const log: any[] = await readJsonFile(box, hf, "log.json", []);
        return { housesDoc, settings, log };
      }, { housesDoc: { houses: DEFAULT_HOUSES }, settings: DEFAULT_SETTINGS, log: [] as any[] });
      const okRuns = r.data.log.filter((rec) => rec.status === "ok");
      return json(res, 200, {
        house_count: r.data.housesDoc.houses.length,
        enabled_count: r.data.housesDoc.houses.filter((h: any) => h.enabled).length,
        last_backup: okRuns.length ? okRuns[okRuns.length - 1].ts : null,
        last_run: r.data.log.length ? r.data.log[r.data.log.length - 1] : null,
        success_count: okRuns.length,
        failed_count: r.data.log.filter((rec) => rec.status === "failed").length,
        box_connected: r.boxState === "接続済み",
        box_state: r.boxState,
        auto_fetch: r.data.settings.auto_fetch_verified ? "検証済み・有効" :
          r.data.settings.auto_fetch_enabled ? "設定済み・未検証" : "無効（手動CSV取り込み方式）",
        warning: r.warning,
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
      if (missingBoxEnv().length) return fail(res, 503, "Box 未接続のため取り込めません（docs/setup-box.md を参照して接続してください）");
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
      const hf = await box.ensureFolder(await boxRoot(box), ["_history"]);
      const log: any[] = await readJsonFile(box, hf, "log.json", []);
      log.push({ ts: new Date().toISOString(), house, ym, kind: "manual-import",
                 csv_count: 1, record_count: 0, saved_files: [filename],
                 status: result.skipped ? "skipped" : "ok", error: "" });
      await writeJsonFile(box, hf, "log.json", log.slice(-1000));
      return json(res, 200, result);
    }

    return fail(res, 404, `未知のエンドポイント: /api/${path}`);
  } catch (exc: any) {
    // 構造化エラーログ（APIパス・メソッド・分類・段階・時刻。秘密情報は記録しない）
    logApi("error", `/api/${path}`, method, `${exc?.name || "Error"}_unhandled`, "handler",
           exc?.message || "内部エラー");
    return fail(res, 500, `${exc?.name || "Error"}: ${exc?.message || "内部エラー"}`);
  }
}
