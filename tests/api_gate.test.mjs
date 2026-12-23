// v1.0.1 — 「パスワード認証なしで参照でき、重要操作は無認証で実行できない」ことの自動テスト
// 実行: node --test tests/api_gate.test.mjs （esbuild で api/index.ts をバンドルし、Box / GitHub を fetch モック）
// 実 Box・実 Vercel には接続しない。秘密情報はすべてダミー。
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { createHash, generateKeyPairSync } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outfile = path.join(os.tmpdir(), `farmo-api-gate-${process.pid}.cjs`);
await build({
  entryPoints: [path.join(root, "api/index.ts")],
  bundle: true, platform: "node", format: "cjs", outfile, logLevel: "silent",
});
const require = createRequire(import.meta.url);
const loaded = require(outfile);
const handler = loaded.default || loaded;

// ---- ダミーの環境変数（実値ではない。応答に漏れないことの確認にも使う） ----
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const FAKE = {
  secret: "fake-box-client-secret-DO-NOT-LEAK",
  token: "fake-github-token-DO-NOT-LEAK",
  access: "mock-box-access-token-DO-NOT-LEAK",
  admin: "test-admin-token-0123456789",
};
process.env.BOX_CLIENT_ID = "fake-client-id";
process.env.BOX_CLIENT_SECRET = FAKE.secret;
process.env.BOX_ENTERPRISE_ID = "99999";
process.env.BOX_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
process.env.GITHUB_TRIGGER_TOKEN = FAKE.token;
process.env.GITHUB_REPO = "owner/farmo-auto-archive";

// ---- インメモリの Box / GitHub モック ----
const folders = new Map([["0", { id: "0", name: "root", parent: null }]]);
const files = new Map();
let seq = 1000;
let githubDispatches = 0;

function children(parentId) {
  return [
    ...Array.from(folders.values()).filter((f) => f.parent === parentId).map((f) => ({ id: f.id, name: f.name, type: "folder" })),
    ...Array.from(files.values()).filter((f) => f.parent === parentId)
      .map((f) => ({ id: f.id, name: f.name, type: "file", sha1: f.sha1, size: f.size })),
  ];
}
function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
}
function snapshotFileNames() {
  return Array.from(files.values()).map((f) => f.name).sort();
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url || String(input));
  const method = String(init.method || "GET").toUpperCase();
  const host = url.host;
  if (url.href === "https://api.box.com/oauth2/token" && method === "POST") {
    return jsonRes({ access_token: FAKE.access, expires_in: 3600 });
  }
  if (host === "api.box.com" && url.pathname === "/2.0/folders" && method === "POST") {
    const body = JSON.parse(String(init.body));
    const id = String(++seq);
    folders.set(id, { id, name: body.name, parent: body.parent.id });
    return jsonRes({ id, name: body.name, type: "folder" }, 201);
  }
  if (host === "api.box.com" && /^\/2\.0\/folders\/[^/]+\/items$/.test(url.pathname)) {
    const entries = children(url.pathname.split("/")[3]);
    return jsonRes({ entries, total_count: entries.length, limit: 200, offset: 0 });
  }
  if (host === "upload.box.com" && url.pathname === "/2.0/files/content" && method === "POST") {
    const form = init.body;
    const attrs = JSON.parse(form.get("attributes"));
    const buf = Buffer.from(await form.get("file").arrayBuffer());
    const id = String(++seq);
    files.set(id, {
      id, name: attrs.name, parent: attrs.parent.id, content: buf,
      sha1: createHash("sha1").update(buf).digest("hex"), size: buf.length,
    });
    return jsonRes({ entries: [{ id }] }, 201);
  }
  let m = url.pathname.match(/^\/2\.0\/files\/([^/]+)$/);
  if (host === "api.box.com" && m && method === "GET") {
    const f = files.get(m[1]);
    if (!f) return jsonRes({ message: "not found" }, 404);
    return jsonRes({ id: f.id, name: f.name, size: f.size, sha1: f.sha1 });
  }
  m = url.pathname.match(/^\/2\.0\/files\/([^/]+)\/content$/);
  if (host === "api.box.com" && m && method === "GET") {
    const f = files.get(m[1]);
    if (!f) return jsonRes({ message: "not found" }, 404);
    return new Response(f.content, { status: 200 });
  }
  if (host === "api.github.com" && url.pathname.endsWith("/actions/workflows/monthly-backup.yml/dispatches") && method === "POST") {
    githubDispatches += 1;
    return new Response(null, { status: 204 });
  }
  throw new Error(`unexpected fetch: ${method} ${url.href}`);
};

function call(method, urlPath, { body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? [] : [Buffer.from(typeof body === "string" ? body : JSON.stringify(body))];
    const req = Readable.from(payload);
    req.url = urlPath;
    req.method = method;
    req.headers = headers || {};
    const res = {
      statusCode: 200,
      headers: {},
      chunks: [],
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
      end(chunk) {
        if (chunk) this.chunks.push(Buffer.from(chunk));
        resolve({
          status: this.statusCode,
          headers: this.headers,
          text: Buffer.concat(this.chunks).toString("utf-8"),
        });
      },
    };
    handler(req, res).catch(reject);
  });
}
async function callJson(method, urlPath, opts) {
  const r = await call(method, urlPath, opts);
  return { ...r, body: r.text ? JSON.parse(r.text) : null };
}

beforeEach(() => {
  delete process.env.FARMO_WRITE_ACCESS;
  delete process.env.FARMO_ADMIN_TOKEN;
});
test.after(() => { globalThis.fetch = realFetch; });

// ---- 1. ログイン画面なしで参照できる ----
test("01 /api/status はパスワードなしで 200 を返し、認証項目・秘密情報を含まない", async () => {
  const r = await callJson("GET", "/api/status");
  assert.equal(r.status, 200);
  assert.equal(r.body.box, true);
  assert.equal(r.body.githubTrigger, true);
  assert.equal("adminPasswordSet" in r.body, false, "旧 adminPasswordSet は返さない");
  assert.equal(r.body.writeAccess.mode, "read-only");
  assert.equal(r.body.writeAccess.enabled, false);
  assert.equal(r.headers["cache-control"], "no-store");
  for (const secret of [FAKE.secret, FAKE.token, FAKE.access, FAKE.admin, "PRIVATE KEY"]) {
    assert.equal(r.text.includes(secret), false, `status に秘密情報が含まれない: ${secret.slice(0, 12)}`);
  }
});

test("02 旧 /api/login・/api/logout・/api/me は廃止（404・Cookie を発行しない）", async () => {
  const login = await call("POST", "/api/login", { body: { password: "anything" }, headers: { "content-type": "application/json" } });
  assert.equal(login.status, 404);
  assert.equal(login.headers["set-cookie"], undefined);
  const logout = await call("POST", "/api/logout");
  assert.equal(logout.status, 404);
  assert.equal(logout.headers["set-cookie"], undefined);
  const me = await call("GET", "/api/me");
  assert.equal(me.status, 404);
});

test("03 GET /api/houses はパスワードなしで既定のハウス一覧（5件）を返す", async () => {
  const r = await callJson("GET", "/api/houses");
  assert.equal(r.status, 200);
  assert.equal(r.body.houses.length, 5);
  assert.equal(r.body.houses[0].name, "木沢南棟");
});

test("04 GET /api/settings はパスワードなしで既定設定を返す", async () => {
  const r = await callJson("GET", "/api/settings");
  assert.equal(r.status, 200);
  assert.equal(r.body.schedule_day_of_month, 1);
  assert.equal(r.body.box_root_folder, "Farmo Auto Archive");
});

test("05 GET /api/history と /api/summary はパスワードなしで応答する", async () => {
  const h = await callJson("GET", "/api/history");
  assert.equal(h.status, 200);
  assert.ok(Array.isArray(h.body.records));
  const s = await callJson("GET", "/api/summary");
  assert.equal(s.status, 200);
  assert.equal(s.body.house_count, 5);
  assert.equal(s.body.enabled_count, 4);
  for (const secret of [FAKE.secret, FAKE.token, FAKE.access]) {
    assert.equal(s.text.includes(secret), false);
  }
});

// ---- 2. 重要 API は既定で拒否（読み取り専用） ----
test("06 既定の読み取り専用モード: 重要 API はすべて 403 で、Box にも GitHub にも書き込まない", async () => {
  const beforeFiles = snapshotFileNames();
  const beforeDispatches = githubDispatches;
  const cases = [
    ["PUT", "/api/houses", { houses: [{ name: "X", product_id: "", enabled: true }] }],
    ["PUT", "/api/settings", { schedule_jst_hour: 9 }],
    ["POST", "/api/trigger", { year: "2026", month: "11" }],
    ["POST", "/api/import", { house: "木沢南棟", ym: "202611", filename: "a.csv", content_b64: Buffer.from("a,b").toString("base64") }],
  ];
  for (const [method, url, body] of cases) {
    const r = await callJson(method, url, { body, headers: { "content-type": "application/json" } });
    assert.equal(r.status, 403, `${method} ${url} は 403`);
    assert.match(r.body.error, /読み取り専用/);
  }
  assert.deepEqual(snapshotFileNames(), beforeFiles, "Box にファイルが増えていない");
  assert.equal(githubDispatches, beforeDispatches, "GitHub Actions を起動していない");
});

test("07 旧セッション Cookie を付けても重要 API は許可されない", async () => {
  const cookie = "faa_session=9999999999.deadbeef";
  const r = await callJson("PUT", "/api/settings", {
    body: { schedule_jst_hour: 10 },
    headers: { "content-type": "application/json", cookie },
  });
  assert.equal(r.status, 403);
});

// ---- 3. 外部アクセス制御を前提にした許可 ----
test("08 FARMO_WRITE_ACCESS=vercel-protection では設定保存・ハウス保存・手動実行・取り込みが成功する", async () => {
  process.env.FARMO_WRITE_ACCESS = "vercel-protection";
  const st = await callJson("GET", "/api/status");
  assert.equal(st.body.writeAccess.mode, "vercel-protection");
  assert.equal(st.body.writeAccess.enabled, true);

  const put = await callJson("PUT", "/api/settings", {
    body: { schedule_jst_hour: 7 }, headers: { "content-type": "application/json" },
  });
  assert.equal(put.status, 200);
  assert.equal(put.body.schedule_jst_hour, 7);

  const got = await callJson("GET", "/api/settings");
  assert.equal(got.body.schedule_jst_hour, 7, "Box _config/settings.json から再読込しても保持");

  const houses = await callJson("PUT", "/api/houses", {
    body: { houses: [{ name: "木沢南棟", product_id: "suu8h", enabled: true }] },
    headers: { "content-type": "application/json" },
  });
  assert.equal(houses.status, 200);
  assert.equal(houses.body.houses.length, 1);

  const before = githubDispatches;
  const trig = await callJson("POST", "/api/trigger", {
    body: { year: "2026", month: "11" }, headers: { "content-type": "application/json" },
  });
  assert.equal(trig.status, 200);
  assert.equal(githubDispatches, before + 1);

  const imp = await callJson("POST", "/api/import", {
    body: { house: "木沢南棟", ym: "202611", filename: "test.csv", content_b64: Buffer.from("date,v\n1,2\n").toString("base64") },
    headers: { "content-type": "application/json" },
  });
  assert.equal(imp.status, 200);
  assert.equal(imp.body.verified, true);
  assert.ok(snapshotFileNames().includes("settings.json"));
});

// ---- 4. 管理者トークン（自動化向け） ----
test("09 FARMO_ADMIN_TOKEN: 正しい Authorization: Bearer / x-farmo-admin-token のときだけ許可", async () => {
  process.env.FARMO_ADMIN_TOKEN = FAKE.admin;
  const st = await callJson("GET", "/api/status");
  assert.equal(st.body.writeAccess.enabled, false);
  assert.equal(st.body.writeAccess.tokenConfigured, true);
  assert.equal(st.text.includes(FAKE.admin), false, "トークン値そのものは返さない");

  const none = await callJson("PUT", "/api/settings", { body: { box_root_folder: "x" }, headers: { "content-type": "application/json" } });
  assert.equal(none.status, 403);
  const wrong = await callJson("PUT", "/api/settings", {
    body: { box_root_folder: "x" },
    headers: { "content-type": "application/json", authorization: "Bearer wrong-token" },
  });
  assert.equal(wrong.status, 403);
  const bearer = await callJson("PUT", "/api/settings", {
    body: { box_root_folder: "休/止" }, headers: { "content-type": "application/json", authorization: `Bearer ${FAKE.admin}` },
  });
  assert.equal(bearer.status, 200);
  const header = await callJson("POST", "/api/trigger", {
    body: {}, headers: { "content-type": "application/json", "x-farmo-admin-token": FAKE.admin },
  });
  assert.equal(header.status, 200);
  // トークンを付けなければ参照は引き続き可能（読み取りは常に公開）
  const read = await callJson("GET", "/api/settings");
  assert.equal(read.status, 200);
});
