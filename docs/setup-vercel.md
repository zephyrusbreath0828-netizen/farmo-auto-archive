# Vercel デプロイ手順（v1.0.2）

v1.0.1 で管理者パスワード認証を廃止しました。管理画面はログイン不要でダッシュボードを直接表示します。

## 1. インポート

1. Vercel にログインし、**Add New… → Project** から GitHub リポジトリ `farmo-auto-archive` をインポート。
2. Framework Preset は自動検出（Vite）。Build Command `npm run build`、Output Directory `dist` は `vercel.json` に明示済み。

## 2. 環境変数の設定

Project → Settings → Environment Variables（Production / Preview 両方に適用）

| 変数名 | 値 | 必須 | 説明 |
|---|---|---|---|
| `MANAGEMENT_PROTECTION` | `vercel` | ✔ | 変更系 API（実行依頼・設定変更・CSV取り込み）を有効化するフラグ。**Vercel 側のアクセス制御を有効にした上で設定すること**（下記 §3）。未設定の場合、これらの操作は 403 で無効化され、画面に理由が表示されます（参照のみ可能） |
| `BOX_CLIENT_ID` / `BOX_CLIENT_SECRET` / `BOX_ENTERPRISE_ID` | Box アプリの認証情報 | ✔（Box 機能用） | docs/setup-box.md |
| `BOX_PRIVATE_KEY` | 秘密鍵（PEM 全文） | ✔（同上） | 改行をそのまま貼り付け可 |
| `BOX_PRIVATE_KEY_PASSPHRASE` | 秘密鍵パスフレーズ | — | |
| `BOX_ROOT_FOLDER_ID` | 保存先フォルダー ID（通常 `0`） | ✔（同上） | |
| `GITHUB_TRIGGER_TOKEN` | GitHub PAT（Actions 起動用） | 手動実行ボタンを使う場合 | |
| `GITHUB_REPO` | `owner/repo` 形式のリポジトリ名 | 同上 | |
| `GITHUB_BRANCH` | 起動先ブランチ（既定 `main`） | — | |

**廃止された変数**: `ADMIN_PASSWORD_HASH`・`AUTH_SECRET` は不要になりました（設定が残っていても使用されません。削除を推奨）。
farmo のパスワードは **Vercel に設定しない**（GitHub Secrets のみ。管理画面・ブラウザーに保存しない設計）。

## 3. 重要操作のアクセス制御（必須）

パスワード認証の代わりに、**プラットフォーム側のアクセス制御**で管理画面（特に変更系操作）を保護します。

1. Project → Settings → Deployment Protection を開く。
2. **Vercel Authentication** を「Standard Protection」で有効化（チーム メンバーのみアクセス可能になる）。外部の限定メンバーに見せる場合は Protection Bypass / Access チーム設定を利用。
3. 環境変数 `MANAGEMENT_PROTECTION=vercel` を設定して**再デプロイ**。
4. 未設定のまま運用した場合の挙動（安全側フォールバック）:
   - 参照系 API（ダッシュボード・ハウス一覧・履歴・設定の閲覧）は利用可能。
   - 変更系 API（`/api/trigger`・`/api/import`・`PUT /api/houses`・`PUT /api/settings`）は **403 で無効化**され、管理画面に「重要な操作は無効化されています…」と理由が表示されます。

## 4. デプロイと確認

1. **Deploy** をクリック。ビルドが成功することを確認。
2. Serverless Functions が **1 個のみ** であることを確認（`vercel.json` の rewrite で `/api/*` を単一エントリポイント `api/index` に集約。**将来 API を追加する場合も `api/index.ts` にルート追加で実装し、`api/` に新しいファイルを増やさないこと**）。
3. 管理画面を開き、**ログイン画面が表示されずダッシュボードが直接表示されること**を確認。
4. Box 環境変数未設定の状態では、ダッシュボードに「Box 未接続」と表示されます（劣化動作。設定後に復旧）。

## 5. 無料枠の確認

- Vercel Hobby（無料）: Serverless Functions 実行時間 100 時間/日、Function 数の上限は従量課金プランで 12 個。本プロジェクトは **1 個**。
- 管理画面は静的配信 + 単一 Function のみなので、月次運用で制限に達することはない。
- 長時間のブラウザー操作（Playwright）は Vercel では実行しない（maxDuration 60 秒制限とブラウザ非対応のため。GitHub Actions 側で実行）。
