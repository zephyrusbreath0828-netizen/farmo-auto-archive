# GitHub セットアップ手順

## 1. リポジトリの作成とアップロード

1. GitHub で新しいリポジトリを作成（例: `farmo-auto-archive`）。Private 推奨（公開する場合も機密情報は含まれていないが、管理画面 URL を非公開にする意味でも Private を推奨）。
2. 以下のいずれかでアップロード:
   - **ブラウザーから**: `farmo-auto-archive.zip` を展開し、中身（`README.md`、`src/`、`api/` 等）をリポジトリの「uploading an existing file」からドラッグ＆ドロップ。`node_modules/`・`dist/`・`.env` は **絶対にアップロードしない**（`.gitignore` 参照、アップロード不要ファイル一覧は docs/file-list.md）。
   - **git コマンドから**:
     ```bash
     cd farmo-auto-archive
     git init && git add . && git commit -m "Farmo Auto Archive v1.0.0"
     git branch -M main
     git remote add origin https://github.com/<ユーザー名>/farmo-auto-archive.git
     git push -u origin main
     ```
3. push 後、GitHub Actions の `ci` ワークフローが自動で pytest とフロントエンドビルドを実行し、緑になれば OK。

## 2. GitHub Secrets の設定

リポジトリ → Settings → Secrets and variables → Actions → **New repository secret**

| Secret 名 | 値 | 必須 | 説明 |
|---|---|---|---|
| `BOX_CLIENT_ID` | Box アプリの Client ID | ✔ | docs/setup-box.md |
| `BOX_CLIENT_SECRET` | Box アプリの Client Secret | ✔ | 同上 |
| `BOX_ENTERPRISE_ID` | Box Enterprise ID | ✔ | 同上 |
| `BOX_PRIVATE_KEY` | Box 公開鍵ペアの秘密鍵（PEM 全文） | ✔ | 改行ごと貼り付け |
| `BOX_PRIVATE_KEY_PASSPHRASE` | 秘密鍵のパスフレーズ（未設定なら空欄） | — | |
| `BOX_ROOT_FOLDER_ID` | 保存先フォルダーの ID（通常 `0`） | ✔ | `0` は Box 全フォルダーのルート |
| `FARMO_EMAIL` | farmo ログインメールアドレス | Phase 3 のみ | |
| `FARMO_PASSWORD` | farmo ログインパスワード | Phase 3 のみ | |
| `FARMO_AUTO_FETCH_ENABLED` | `true`（許可確認後） | Phase 3 のみ | 未設定なら手動取り込み方式 |
| `FARMO_AUTO_FETCH_VERIFIED` | `true`（実画面検証後） | Phase 3 のみ | |
| `FARMO_SELECTORS_JSON` | 画面セレクタ上書き JSON | Phase 3 のみ | scripts/farmo_fetch.py 参照 |

注意: パスワードや鍵をソースコード・Issue・ログに貼らないこと。Actions のログには出力されない設計だが、再確認を推奨。

## 3. 定期実行（cron）の調整

- 既定: `0 15 1 * *`（UTC）＝ **日本時間 毎月2日 0:00** に実行し、日本時間基準で「前月」を対象に処理します（GitHub Actions の cron は UTC 表記のため）。
- 日本時間の「毎月1日 06:00」に実行したい場合: UTC では前日 21:00 になるため、`21:00` の cron は「前月末日」に当たる日を指定する必要があります。cron に「末日」表記がないため、本プロジェクトでは「1日 UTC 15:00（JST 2日 0:00）」を標準とし、日本時間の日付計算を Python 側（`scripts/common.py` の `prev_month_jst`）で行います。
- 実行時刻を変更する場合は `.github/workflows/monthly-backup.yml` の `cron:` 行を `日本時間 - 9時間` で更新してください（管理画面「設定」の希望時刻は目安として保存されます）。

## 4. 手動実行

- リポジトリ → Actions → `monthly-backup` → **Run workflow** → 年月・ハウス・モードを指定して実行。
- 管理画面（Vercel）の「バックアップ手動実行」からも、GitHub API（`workflow_dispatch`）経由で実行を依頼できます。この連携には Personal Access Token（`repo` スコープ、または Actions 書き込み権の fine-grained token）を Vercel 環境変数 `GITHUB_TRIGGER_TOKEN` に設定してください。

## 5. 無料枠の確認

- GitHub Actions: **公開リポジトリは無料**。Private リポジトリも無料枠 2,000 分/月 があり、月次バックアップ（1 回 5〜10 分程度）なら十分です。
- モード `process`（手動 CSV 運用）では Playwright ブラウザ導入をスキップするため、実行時間を最短にできます。
