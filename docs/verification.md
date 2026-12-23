# テスト結果・未実装/未検証項目

Farmo Auto Archive — v1.0.1（API安定化: HTTP 500 解消・Box 未接続時の正常動作）— 2026-12-23 時点

## API 通信エラー（HTTP 500）の原因と対策

- **原因（最有力）**: GitHub 上の `api/index.ts` が旧版のまま（削除済み `api/auth.ts` を import する版）でデプロイされた結果、Function のモジュール読み込み時に例外が発生し、`/api/*` がすべて 500 になっていた。
- **対策**: `api/index.ts` を全面改修（auth.ts への依存は存在しない）。加えて:
  - `vercel.json` の rewrite を `/api/(.*) → /api/index?__path=$1` に変更し、元パスを確実に取得（req.url が書き換えられても `__path` で解決）。
  - Box 未接続を**正常な初期状態**として扱う: GET 系 5 エンドポイント（status / summary / houses / history / settings）は Box 未設定でも 200 + 初期値を返す。
  - Box 状態を「未設定 / 接続失敗 / 接続済み」で区別して表示（未設定の環境変数名を値なしで通知）。
  - 構造化エラーログ（api_path / http_method / error_class / stage / ts）を Vercel ログへ出力（秘密情報は記録しない）。
- **運用上の注意**: GitHub で `api/index.ts`・`vercel.json` の両方を確実に差し替えること（ブラウザーアップロードの場合は上書き + 削除対象ファイルの削除が必要）。

## v1.0.1 削除対象ファイル（前版から変わらず）

| ファイル | 理由 |
|---|---|
| `src/components/Login.tsx` | 管理者ログイン画面（廃止） |
| `api/auth.ts` | ADMIN_PASSWORD_HASH 認証（廃止） |

## 0.1 pytest: **32 件すべて合格**

| テストファイル | 件数 | 検証内容 |
|---|---|---|
| `tests/test_split.py` | 8 | 14日以内への分割・月末/年末/うるう年・重複オプション・欠落なし検証 |
| `tests/test_merge.py` | 10 | 文字コード判定・日時正規化・重複排除・値競合の記録・欠測検出・月次CSV |
| `tests/test_excel_book.py` | 5 | Excel シート追加/更新・別月保護・更新前バックアップ |
| `tests/test_box_client.py` | 6 | JWT 署名・認証失敗時エラー（シークレット非漏洩）・フォルダ作成・sha1/size 検証・同名別名保存 |

## 0.2 ローカル検証（ビルド + API エンドポイント実行テスト）

- `tsc && npm run build`: **成功**。
- Serverless Function をローカル実行（モック req/res）し、Box 環境変数を未設定の状態で検証:
  - `GET /api/status` → **200**（box=未設定・missingEnv に不足変数名を列挙）
  - `GET /api/summary` → **200**（初期値 + box_state=未設定 + 警告メッセージ）
  - `GET /api/houses` → **200**（初期ハウス 5 施設）
  - `GET /api/history` → **200**（records: 空配列）
  - `GET /api/settings` → **200**（初期設定）
  - `POST /api/trigger`（MANAGEMENT_PROTECTION 未設定）→ **403**（無認証での重要操作を拒否）
  - 未知パス → 404
- ビルド成果物にログイン UI の要素は含まれない（前回検証済み・v1.0.1 のまま）。

## 1. 未検証項目（Vercel 本番環境での確認が必要）

| # | 項目 | 確認手順 |
|---|---|---|
| 1 | 本番で /api/status・/api/summary が 200 を返す | 再デプロイ後、ブラウザーの開発者ツールのネットワークタブで確認 |
| 2 | Box 未設定でダッシュボードが表示される | 環境変数を設定せずに開き「Box 接続状態: 未設定」と表示されることを確認 |
| 3 | 変更系 API の保護（Deployment Protection） | docs/setup-vercel.md §3 の設定後、チーム外ブラウザーで /api/trigger が保護されることを確認 |
| 4 | Box 実接続（JWT 認証）・GitHub Actions 月次実行・farmo 自動操作 | 前版の検証手順のまま（docs/operation.md・setup-box.md）。未実施 |

**原則として、Vercel 本番環境での動作確認が取れるまで、これらの項目を「動作済み」と報告することはありません。**

## 3. テストデータについて

テストに使用した CSV・鍵はすべて合成データであり、実データとは区別されています（リポジトリにはテストデータを含めず、テストコード内で生成）。
