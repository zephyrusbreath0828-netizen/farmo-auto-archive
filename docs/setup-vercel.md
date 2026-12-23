# Vercel デプロイ手順

## 1. インポート

1. Vercel にログインし、**Add New… → Project** から GitHub リポジトリ `farmo-auto-archive` をインポート。
2. Framework Preset は自動検出（Vite）。Build Command `npm run build`、Output Directory `dist` は `vercel.json` に明示済み。

## 2. 環境変数の設定

Project → Settings → Environment Variables（Production / Preview 両方に適用）

| 変数名 | 値 | 必須 | 説明 |
|---|---|---|---|
| `ADMIN_PASSWORD_HASH` | 管理画面パスワードの SHA-256 hex（64文字） | ✔ | 未設定だとログイン不可。生成例: `echo -n '好きなパスワード' \| sha256sum` |
| `AUTH_SECRET` | ランダムな長い文字列 | 推奨 | セッション cookie の署名鍵 |
| `BOX_CLIENT_ID` / `BOX_CLIENT_SECRET` / `BOX_ENTERPRISE_ID` | Box アプリの認証情報 | ✔（Box 機能用） | docs/setup-box.md |
| `BOX_PRIVATE_KEY` | 秘密鍵（PEM 全文） | ✔（同上） | 改行をそのまま貼り付け可 |
| `BOX_PRIVATE_KEY_PASSPHRASE` | 秘密鍵パスフレーズ | — | |
| `BOX_ROOT_FOLDER_ID` | 保存先フォルダー ID（通常 `0`） | ✔（同上） | |
| `GITHUB_TRIGGER_TOKEN` | GitHub PAT（Actions 起動用） | 手動実行ボタンを使う場合 | |
| `GITHUB_REPO` | `owner/repo` 形式のリポジトリ名 | 同上 | |
| `GITHUB_BRANCH` | 起動先ブランチ（既定 `main`） | — | |

farmo のパスワードは **Vercel に設定しない**（GitHub Secrets のみ。管理画面・ブラウザーに保存しない設計）。

## 3. デプロイと確認

1. **Deploy** をクリック。ビルドが成功することを確認。
2. Serverless Functions が **1 個のみ** であることを確認:
   - Project → Settings → Functions、または Deployments のビルドログで `api/index` の 1 関数だけが表示されること。
   - これは `vercel.json` の rewrite（`/api/(.*)` → `/api/index`）により、将来 API を追加しても Functions 数を増やさない設計のため。**過去の Functions 上限超過を繰り返さないため、新しい API は `api/index.ts` にルート追加で実装すること**（`api/` に新しいファイルを増やさない）。
3. 管理画面を開き、`ADMIN_PASSWORD_HASH` を設定したパスワードでログインできること。
4. Box 環境変数未設定の状態では、ダッシュボードに「Box 未接続」と表示され、ハウス管理はエラーメッセージを表示します（劣化動作。設定後に復旧）。

## 4. 無料枠の確認

- Vercel Hobby（無料）: Serverless Functions 実行時間 100 時間/日、Function 数の上限は従量課金プランで 12 個。本プロジェクトは **1 個**。
- 管理画面は静的配信 + 単一 Function のみなので、月次運用で制限に達することはない。
- 長時間のブラウザー操作（Playwright）は Vercel では実行しない（maxDuration 60 秒制限とブラウザ非対応のため。GitHub Actions 側で実行）。
