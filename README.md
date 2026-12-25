# Farmo Auto Archive v1.0.2

農業IoTサービス「farmo（ファーモ）」の観測データを、**有料 API を契約せずに**自動取得・整理・保存する Web アプリケーションです。

- farmo クラウド標準搭載の **CSV ダウンロード機能**を利用（有料 API 不使用）
- **最大 14 日間**のダウンロード期間制限に、月次データを自動分割して対応
- 複数 CSV の結合・重複排除・**月次 CSV**・**解析用 Excel（月別シート）**を自動生成
- **Box** に原本 CSV / 月次 CSV / Excel を保存
- **GitHub Actions**（定期実行）+ **Vercel**（日本語管理画面）+ **Box**（保存）の無料枠で運用
- ソースファイル数 **41 ファイル**（100 個以下の制約をクリア、目標の 50 個以下。v1.0.1 で認証関連 2 ファイルを削除、v1.0.2 で Box クライアントを index.ts へ統合・version.ts を追加で増減なし）

## 構成

```
┌─────────────────────┐   workflow_dispatch    ┌──────────────────────────┐
│ Vercel 管理画面       │ ─────────────────────→ │ GitHub Actions (cron 月次) │
│ React + TypeScript   │   認証付き手動実行依頼    │ Playwright / Python        │
│ API: 単一 Functions  │                        │ 期間分割・結合・Excel生成    │
└─────────┬───────────┘                        └────────────┬─────────────┘
          │ 参照（houses / history）                         │ 保存
          ▼                                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ Box（原本CSV / Monthly CSV / Excel / _config / _history / _locks）    │
└─────────────────────────────────────────────────────────────────────┘
```

定期実行（GitHub Actions）と管理画面（Vercel）は分離。Vercel の Serverless Functions は **1 個のみ**（過去の Functions 上限超過問題への対策。`vercel.json` の rewrite で `/api/*` を単一エントリポイントへ集約）。

## ディレクトリ

| パス | 内容 |
|---|---|
| `src/` | React 管理画面（ダッシュボード / ハウス管理 / 履歴 / 設定） |
| `api/` | Vercel Serverless（単一 `index.ts` にエントリポイント + Box クライアントを統合） |
| `scripts/` | Python バッチ（期間分割・CSV結合・Excel生成・Box連携・farmo取得・実行制御） |
| `tests/` | pytest テストスイート（期間分割 / CSV結合 / Excel / Box モック） |
| `.github/workflows/` | 月次バックアップ + CI |
| `docs/` | セットアップ・運用手順書 |

## ドキュメント（手順書）

1. [docs/setup-github.md](docs/setup-github.md) — GitHub アップロード手順・Secrets 設定・cron 調整
2. [docs/setup-vercel.md](docs/setup-vercel.md) — Vercel デプロイ手順・環境変数
3. [docs/setup-box.md](docs/setup-box.md) — Box アプリ作成（OAuth 2.0 JWT）・フォルダー準備
4. [docs/operation.md](docs/operation.md) — 初回バックアップ・手動CSV取り込み・過去一括取得
5. [docs/verification.md](docs/verification.md) — テスト結果・**未実装・未検証項目一覧**
6. [docs/file-list.md](docs/file-list.md) — ファイル構成一覧・総ファイル数

## 変更履歴

- **v1.0.2**（2026-12-23）: Vercel 本番の `ERR_MODULE_NOT_FOUND: Cannot find module '/var/task/api/box'` を修正。Box クライアント（JWT）を `api/index.ts` に統合し `api/box.ts` を廃止（実行時の相対モジュール解決を不要に）。`/api/status`・`/api/summary` の動作を確認。`/api/status` が `version` を返却し、フッターとダッシュボードにバージョン表示を追加
- v1.0.1（2026-12-23）: 管理者パスワード認証の完全撤廃。API 500 を解消（rewrite で元パスを確実に取得・Box 未接続時は GET 系が 200 + 初期値・構造化エラーログ・重要操作の保護ゲート）
- v1.0.0: 初版

## セキュリティ（v1.0.1）

- **管理者パスワード認証は廃止**。管理画面はログイン不要でダッシュボードを直接表示する
- 重要な操作（バックアップ実行依頼・設定変更・CSV取り込み）は無認証では公開しない:
  Vercel の Deployment Protection（アクセス制御）を有効にし、環境変数 `MANAGEMENT_PROTECTION=vercel` を設定して運用する。
  未設定の場合、これらの操作は API 側で 403 により無効化され、画面に理由を表示する（参照は可能）
- farmo の接続認証・Box OAuth 認証・GitHub Actions 認証は維持
- farmo 自動操作は CAPTCHA / 多要素認証 / アクセス制限を回避しない。許可が未確認の間は手動 CSV 取り込み方式を使用
- 既存 Excel の別月シートは削除・上書きしない（更新前バックアップ → 検証 → 置換）

## 開発

```bash
npm install && npm run build     # 管理画面ビルド
pytest -q                        # Python テスト
npm run dev                      # ローカル開発サーバー
```
