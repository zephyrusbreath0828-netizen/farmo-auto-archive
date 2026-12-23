# テスト結果・未実装/未検証項目

Farmo Auto Archive v1.0.1 — 2026-12-23 時点

## 1. 実施済みの検証（ローカルサンドボックスで実行した結果）

### pytest: **32 件すべて合格**（`32 passed in 0.96s`）

v1.0.0 から変更なし（バックアップ機能・データ処理は触れていません）。

| テストファイル | 件数 | 検証内容 |
|---|---|---|
| `tests/test_split.py` | 8 | 14日以内への分割・2026年11月の分割例（11/1–14, 11/15–28, 11/29–30）・月末/年末/うるう年・重複1日オプション・欠落なし検証（`coverage_ok`） |
| `tests/test_merge.py` | 10 | 文字コード判定（UTF-8 / BOM / CP932）・日時正規化・重複排除・値競合の記録（推測しない）・欠測検出・UTF-8 BOM 付き月次CSV・単位違い列の非統合 |
| `tests/test_excel_book.py` | 5 | 新規生成・月シート追加時の既存シート保護・同月更新・更新前バックアップ生成 |
| `tests/test_box_client.py` | 6 | JWT 署名（実 RSA 鍵で検証）・認証失敗時のエラー（シークレット非漏洩を確認）・フォルダ自動作成・アップロード後の sha1/size 検証・同一内容スキップ・同名別名保存（削除しない） |

### API ゲートテスト（v1.0.1 で追加）: **9 件すべて合格**（`node --test tests/api_gate.test.mjs`）

`api/index.ts` を esbuild でバンドルし、Box API と GitHub API を fetch モックに差し替えて、実際のハンドラを呼び出しています（実 Box・実 Vercel には接続しません。秘密情報はすべてダミー）。

| # | 検証内容 | 結果 |
|---|---|---|
| 01 | `GET /api/status` がパスワードなしで 200。`adminPasswordSet` を返さず、ダミーの秘密情報（Box クライアントシークレット・GitHub トークン・アクセストークン・秘密鍵）を含まない。`Cache-Control: no-store` | 合格 |
| 02 | `POST /api/login`・`POST /api/logout`・`GET /api/me` は 404。`Set-Cookie` を発行しない | 合格 |
| 03 | `GET /api/houses` がパスワードなしで既定のハウス一覧 5 件を返す | 合格 |
| 04 | `GET /api/settings` がパスワードなしで既定設定を返す | 合格 |
| 05 | `GET /api/history`・`GET /api/summary`（house_count 5 / enabled_count 4）がパスワードなしで応答。秘密情報を含まない | 合格 |
| 06 | 既定（読み取り専用）: `PUT /api/houses`・`PUT /api/settings`・`POST /api/trigger`・`POST /api/import` がすべて 403（「読み取り専用」メッセージ）。Box にファイルが増えず、GitHub Actions も起動しない | 合格 |
| 07 | 旧セッション Cookie（`faa_session=…`）を付けても重要 API は 403 | 合格 |
| 08 | `FARMO_WRITE_ACCESS=vercel-protection`: 設定保存 200（Box へ保存→再読込で保持）・ハウス保存 200・手動実行 200（GitHub dispatch が 1 回）・CSV 取り込み 200（sha1/size 検証つき） | 合格 |
| 09 | `FARMO_ADMIN_TOKEN`: ヘッダー無し 403／不一致 403／`Authorization: Bearer` 一致 200／`x-farmo-admin-token` 一致 200。トークン値は応答に含まれない | 合格 |

### フロントエンドビルド: **成功**

`tsc && vite build` → `✓ 36 modules transformed`、`dist/index.html`・`dist/assets/index-*.js`・`dist/assets/index-*.css` 生成を確認（エラーなし）。
v1.0.0 は 37 modules（Login.tsx を削除したため 1 減）。

### ファイル数検証: **42 ファイル**（100 個以下 ✔ / 推奨 50 個以下 ✔）

`find` による実測（`node_modules`・`dist`・`__pycache__` を除く）。一覧は docs/file-list.md。

### コード確認（grep）

- `ADMIN_PASSWORD_HASH`・`AUTH_SECRET`・`/api/login`・`/api/logout`・`/api/me`・`faa_session` を参照する実装コードは残っていない（ドキュメントの「廃止」「削除して構いません」の説明のみ）
- 管理画面のコードに farmo の認証情報・Box のアクセストークンを表示する箇所はない

## 2. 未実装・未検証項目（外部サービス接続が必要なため「完成」と報告しない）

| 項目 | 状態 | 実施すべき検証 |
|---|---|---|
| Vercel 実環境での v1.0.1 動作（ログイン画面を経由せずダッシュボード表示・ `/api/login` 未呼び出し・`/api/me` エラーが表示を妨げない） | **未検証**（v1.0.0 のデプロイでログイン時 HTTP 500 の報告あり。v1.0.1 はローカルのビルドとモックテストのみ） | GitHub へアップロード → 自動再デプロイ → 管理画面 URL を開いて確認（docs/setup-vercel.md §3） |
| Vercel Deployment Protection の有効化と `FARMO_WRITE_ACCESS=vercel-protection` の実動作 | **未検証**（手順は docs/setup-vercel.md §5-1） | 設定後にダッシュボードの「書き込み」が「有効」になること、未設定時は読み取り専用になることを確認 |
| Vercel 実環境での Box 読み出し（ハウス一覧・履歴・Box 接続状態） | 未検証（トークン取得と Box API 呼び出しはモックで検証） | 環境変数設定後にダッシュボード・ハウス管理・バックアップ履歴を確認 |
| farmo 自動操作（Playwright ログイン・CSV ダウンロード） | **未検証**。画面仕様（URL・セレクタ）が未確認のため骨格のみ | docs/operation.md §2: 利用規約上の許可確認 → セレクタ確認 → 1ハウス×短期間で試験 → `FARMO_AUTO_FETCH_VERIFIED=true` |
| farmo の観測項目の自動認識 | 骨格のみ（チェックボックス全選択方式・未確認） | 実画面で取得可能項目がすべて選択されるか確認 |
| 鬼北ハウス3 の製品ID | **未登録**（推測登録は禁止のため空欄） | farmo 画面で確認後に管理画面から登録 |
| Box 実接続（JWT 認証・アップロード・検証） | コード完成・テストはモックのみ | docs/setup-box.md の設定後、管理画面で「Box 接続状態： 接続済み」を確認し手動CSV 1件を取り込み |
| Excel の Box からのダウンロード→更新→再アップロード一連 | ロジック実装済み・実 Box では未実施 | 初回バックアップ実行後に Box 上の Excel を Excel アプリで開いて確認 |
| GitHub Actions 月次実行（cron） | workflow 定義済み・未実行 | push 後 Actions の手動実行で 1 回試験（docs/setup-github.md §4） |
| 管理画面からの GitHub Actions 起動（手動実行ボタン） | 実装済み・PAT 未設定のため未検証（v1.0.1 では書き込み許可も必要） | `GITHUB_TRIGGER_TOKEN` / `GITHUB_REPO` と書き込み許可を設定後にボタン押下 |
| 実データでの取得件数・欠測レポート | テストデータのみで検証 | 実 farmo CSV 1 か月分で process モードを実行 |

**原則として、実際の farmo アカウント・Box・Vercel に接続して動作確認するまで、これらの項目を「動作済み」と報告することはありません。**

## 3. テストデータについて

テストに使用した CSV・鍵はすべて合成データであり、実データとは区別されています（リポジトリにはテストデータを含めず、テストコード内で生成）。
