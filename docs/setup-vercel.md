# Vercel デプロイ手順

## 1. インポート

1. Vercel にログインし、**Add New… → Project** から GitHub リポジトリ `farmo-auto-archive` をインポート。
2. Framework Preset は自動検出（Vite）。Build Command `npm run build`、Output Directory `dist` は `vercel.json` に明示済み。

## 2. 環境変数の設定

Project → Settings → Environment Variables（Production / Preview 両方に適用）

| 変数名 | 値 | 必須 | 説明 |
|---|---|---|---|
| `BOX_CLIENT_ID` / `BOX_CLIENT_SECRET` / `BOX_ENTERPRISE_ID` | Box アプリの認証情報 | ✔（Box 機能用） | docs/setup-box.md |
| `BOX_PRIVATE_KEY` | 秘密鍵（PEM 全文） | ✔（同上） | 改行をそのまま貼り付け可 |
| `BOX_PRIVATE_KEY_PASSPHRASE` | 秘密鍵パスフレーズ | — | |
| `BOX_ROOT_FOLDER_ID` | 保存先フォルダー ID（通常 `0`） | ✔（同上） | |
| `GITHUB_TRIGGER_TOKEN` | GitHub PAT（Actions 起動用） | 手動実行ボタンを使う場合 | |
| `GITHUB_REPO` | `owner/repo` 形式のリポジトリ名 | 同上 | |
| `GITHUB_BRANCH` | 起動先ブランチ（既定 `main`） | — | |
| `FARMO_WRITE_ACCESS` | `vercel-protection`（未設定なら読み取り専用） | 任意 | 「5. アクセス制御と書き込み許可」参照 |
| `FARMO_ADMIN_TOKEN` | ランダムな長い文字列（自動化から重要 API を呼ぶ場合） | 任意 | `Authorization: Bearer <値>` で提示。未設定ならトークン許可なし |

- farmo のパスワードは **Vercel に設定しない**（GitHub Secrets のみ。管理画面・ブラウザーに保存しない設計）。
- v1.0.0 で使っていた `ADMIN_PASSWORD_HASH` / `AUTH_SECRET` は **v1.0.1 では参照しない**。削除して構いません。

## 3. デプロイと確認

1. **Deploy** をクリック。ビルドが成功することを確認。
2. Serverless Functions が **1 個のみ** であることを確認:
   - Project → Settings → Functions、または Deployments のビルドログで `api/index` の 1 関数だけが表示されること。
   - これは `vercel.json` の rewrite（`/api/(.*)` → `/api/index`）により、将来 API を追加しても Functions 数を増やさない設計のため。**過去の Functions 上限超過を繰り返さないため、新しい API は `api/index.ts` にルート追加で実装すること**（`api/` に新しいファイルを増やさない）。
3. 管理画面 URL を開く。**ログイン画面は表示されず、そのままダッシュボードが表示される**（パスワード入力は不要。`/api/login`・`/api/me` は呼び出さない）。
4. ダッシュボードで「登録ハウス数」「Box 接続状態」「最終バックアップ」が表示されることを確認。Box 環境変数未設定の状態では「Box 未接続」と表示され、ハウス管理はエラーメッセージを表示します（劣化動作。設定後に復旧）。
5. 「設定変更・手動実行（書き込み）」の行が「読み取り専用（重要操作は無効）」になっていることを確認（この時点が既定の安全側の状態です）。

## 4. 無料枠の確認

- Vercel Hobby（無料）: Serverless Functions 実行時間 100 時間/日、Function 数の上限は従量課金プランで 12 個。本プロジェクトは **1 個**。
- 管理画面は静的配信 + 単一 Function のみなので、月次運用で制限に達することはない。
- 長時間のブラウザー操作（Playwright）は Vercel では実行しない（maxDuration 60 秒制限とブラウザ非対応のため。GitHub Actions 側で実行）。

## 5. アクセス制御と書き込み許可（v1.0.1）

v1.0.1 ではアプリ独自のパスワードを持たないため、**アプリを開いた人は誰でも参照系の画面（ハウス一覧・設定値・バックアップ履歴）を見られます**。変更系の操作（ハウス保存・設定保存・バックアップ手動実行・CSV 取り込み）は、次のどちらかを設定するまで **403（読み取り専用）** で止まります。

### 5-1. 推奨: Vercel Deployment Protection（Vercel Authentication）で全体を保護する

Vercel Authentication は **全プラン（Hobby を含む）で、本番デプロイも含めた全デプロイを追加費用なしで保護**できます（2026-09 の Vercel 変更）。パスワード保護（Password Protection）は Hobby では使えません。

1. Vercel ダッシュボード → プロジェクト `farmo-auto-archive` → **Settings** → **Deployment Protection**。
2. 保護方法で **Vercel Authentication** を選ぶ。
3. 保護スコープで **All Deployments** を選ぶ（本番 URL・プレビュー URL の両方が Vercel アカウントのログイン必須になる）。
4. Project → Settings → Environment Variables に **`FARMO_WRITE_ACCESS=vercel-protection`** を追加（Production）。
5. **Redeploy**（環境変数は再デプロイで反映）。
6. 確認:
   - アプリの URL を開くと、まず Vercel のサインインを求められる → サインイン後、**パスワード入力なしでダッシュボード**が表示される。
   - ダッシュボードの「設定変更・手動実行（書き込み）」が「有効（Deployment Protection で保護）」になる。設定保存・手動実行・CSV 取り込みが使える。
   - 別ブラウザーのシークレットウィンドウで開くと Vercel のサインイン画面になり、中身は表示されない。

> 仕組み: このモードでは「Vercel の認証を通った人だけがアプリに到達する」ことを前提に書き込みを許可します。そのため **Deployment Protection を外したまま `FARMO_WRITE_ACCESS=vercel-protection` だけを設定すると、誰でも書き込みできる状態になります**。必ず両方をセットで設定し、保護を外すときは環境変数も `vercel-protection` 以外に戻して Redeploy してください。

> Deployment Protection を有効にすると、ブラウザー以外（curl・外部サービス）からの到達は Vercel の認証で遮られます。GitHub Actions などの自動化から管理 API を呼ぶ必要がある場合は、Vercel の Protection Bypass for Automation を併用するか、§5-2 のトークン方式を使ってください。

### 5-2. 自動化・CLI 向け: 管理者トークン（`FARMO_ADMIN_TOKEN`）

1. ランダムな長い文字列を生成し、Vercel の環境変数 `FARMO_ADMIN_TOKEN` に設定して Redeploy。
2. 変更系 API を呼ぶときは `Authorization: Bearer <トークン>`（または `x-farmo-admin-token: <トークン>`）を付ける。

```bash
curl -sS -X POST "https://<あなたのアプリ>.vercel.app/api/trigger" \
  -H "Authorization: Bearer $FARMO_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"year":"2026","month":"11","mode":"process"}'
```

- トークンは **書き込みの許可にだけ** 使われます。参照系 API はトークンなしでも応答するため、公開範囲を絞るには §5-1 の Deployment Protection を併用してください。
- トークン未指定・不一致は 403 になります。トークンの値は応答にもログにも含めません。

### 5-3. 何も設定していない場合（既定）

- 画面: ダッシュボード・ハウス一覧・バックアップ履歴は閲覧できる。設定画面の保存ボタン、手動実行、CSV 取り込みは **無効表示**。
- API: `PUT /api/houses`・`PUT /api/settings`・`POST /api/trigger`・`POST /api/import` は 403 `この操作は現在無効です（読み取り専用モード）。…` を返し、Box への書き込みも GitHub Actions の起動も行いません。

### 5-4. 注意（Deprovision）

- このリリースで **旧セッション Cookie（`faa_session`）は無効** になりました。ブラウザーに残っていても使い道はありません（削除して構いません）。
- 参照系 API が返すのはハウス設定・保存先フォルダー名・履歴・集計だけで、farmo の認証情報や Box のアクセストークンは含みません（`/api/status` は環境変数の「有無」だけを返します）。
