# テスト結果・未実装/未検証項目

Farmo Auto Archive — v1.0.2（モジュール読み込みエラー修正）— 2026-12-23 時点

## v1.0.2 修正: ERR_MODULE_NOT_FOUND

- **エラー**: Vercel 本番の Functions ログで `ERR_MODULE_NOT_FOUND: Cannot find module '/var/task/api/box'`。
- **原因**: `api/index.ts` から相対 import していた `api/box.ts` が、Vercel の実行環境（`/var/task`）に同梱されず、実行時のモジュール解決に失敗していた。
- **対策**: Box クライアント（JWT・REST 直呼び）の全コードを `api/index.ts` に統合し、**`api/box.ts` を廃止**。Function は単一ファイルで完結し、実行時の相対モジュール解決自体を不要にした（Serverless Functions は 1 個のまま）。
- **バージョン管理**: `package.json` を 1.0.2 に更新。`/api/status` が `version` を返却し、フッターとダッシュボードに「v1.0.2」を表示。以後の修正ではパッチバージョンを必ず 1 つ進める（同じ番号を再利用しない）。

## v1.0.1 削除対象ファイル（GitHub 上で必ず削除）

| ファイル | 理由 |
|---|---|
| `src/components/Login.tsx` | 管理者ログイン画面（廃止・v1.0.1） |
| `api/auth.ts` | ADMIN_PASSWORD_HASH 認証（廃止・v1.0.1） |
| `api/box.ts` | 内容を `api/index.ts` に統合済み（廃止・v1.0.2）。**残すと ERR_MODULE_NOT_FOUND とは別に古い実装が残存します** |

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
  - `GET /api/status` → **200**（box=未設定・missingEnv に不足変数名を列挙・`version: "1.0.2"`）
  - `GET /api/summary` → **200**（初期値 + box_state=未設定 + 警告メッセージ）
  - `GET /api/houses` → **200**（初期ハウス 5 施設）
  - `GET /api/history` → **200**（records: 空配列）
  - `GET /api/settings` → **200**（初期設定）
  - `POST /api/trigger`（MANAGEMENT_PROTECTION 未設定）→ **403**（無認証での重要操作を拒否）
  - 未知パス → 404
- ビルド成果物にログイン UI の要素は含まれない（v1.0.1 検証済み・構成変更なし）。

## 1. 未検証項目（Vercel 本番環境での確認が必要）

| # | 項目 | 確認手順 |
|---|---|---|
| 1 | 本番で `/api/status`・`/api/summary` が 200 を返す（ERR_MODULE_NOT_FOUND の解消確認） | 再デプロイ後、ブラウザーの開発者ツールのネットワークタブで確認 |
| 2 | Box 未設定でダッシュボードが表示される | 環境変数を設定せずに開き「Box 接続状態: 未設定」と表示されることを確認 |
| 3 | フッター・ダッシュボードに v1.0.2 が表示される | 再デプロイ後に画面下部とダッシュボードで確認 |
| 4 | 変更系 API の保護（Deployment Protection） | docs/setup-vercel.md §3 の設定後、チーム外ブラウザーで /api/trigger が保護されることを確認 |
| 5 | Box 実接続（JWT 認証）・GitHub Actions 月次実行・farmo 自動操作 | 前版の検証手順のまま（docs/operation.md・setup-box.md）。未実施 |

**原則として、Vercel 本番環境での動作確認が取れるまで、これらの項目を「動作済み」と報告することはありません。**
