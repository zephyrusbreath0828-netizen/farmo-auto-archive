// Farmo Auto Archive — Box REST クライアント（Vercel Serverless 用・SDK 不使用）
// Box OAuth 2.0 JWT Grant（Service Account）。認証情報をログに出力しない。
// アップロード成功判定は GET files/{id} による sha1/size 突合で確認する。
import crypto from "crypto";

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
