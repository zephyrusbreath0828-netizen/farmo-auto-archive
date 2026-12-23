# Farmo Auto Archive v1.0.1

農業IoTサービス「farmo（ファーモ）」の観測データを、**有料 API を契約せずに**自動取得・整理・保存する Web アプリケーションです。

- farmo クラウド標準搭載の **CSV ダウンロード機能**を利用（有料 API 不使用）
- **最大 14 日間**のダウンロード期間制限に、月次データを自動分割して対応
- 複数 CSV の結合・重複排除・**月次 CSV**・**解析用 Excel（月別シート）**を自動生成
- **Box** に原本 CSV / 月次 CSV / Excel を保存
- **GitHub Actions**（定期実行）+ **Vercel**（日本語管理画面）+ **Box**（保存）の無料枠で運用
- ソースファイル数 **42 ファイル**（100 個以下の制約をクリア、目標の 50 個以下）

## v1.0.1 の変更点（アプリ独自のパスワード認証の撤廃）

管理画面のログインで HTTP 500 が発生していたため、**アプリ独自の管理者パスワード認証を撤廃**しました（`/api/login`・`/api/logout`・`/api/me`・セッション Cookie・`ADMIN_PASSWORD_HASH` 依存処理を削除）。

| 項目 | v1.0.0 | v1.0.1 |
|---|---|---|
| 画面表示 | ログイン画面 → ダッシュボード | **パスワードなしで直接ダッシュボード** |
| 参照（status / houses / settings / history / summary） | ログイン必須 | パスワードなしで利用可 |
| 変更（設定保存・ハウス保存・手動実行・CSV 取り込み） | ログイン必須 | **書き込み許可がある場合のみ**（既定は読み取り専用・403） |

書き込み許可の方法は 2 つです（どちらもアプリ独自のパスワード画面は使いません）。

1. **Vercel Deployment Protection（推奨）** — Vercel Authentication で全デプロイ（本番含む）を保護し、環境変数 `FARMO_WRITE_ACCESS=vercel-protection` を設定する
2. **管理者トークン（自動化向け）** — 環境変数 `FARMO_ADMIN_TOKEN` を設定し、`Authorization: Bearer <トークン>`（または `x-farmo-admin-token`）で呼び出す

どちらも未設定の場合、ダッシュボード・ハウス一覧・Box 接続状態・バックアップ履歴はそのまま閲覧でき、変更系のボタンは無効（API は 403）になります。手順は [docs/setup-vercel.md](docs/setup-vercel.md) の「5. アクセス制御と書き込み許可」を参照してください。

不要になった Vercel 環境変数 `ADMIN_PASSWORD_HASH` / `AUTH_SECRET` は削除して構いません（参照箇所はありません）。バックアップ機能・保存済みデータ（Box の CSV / Excel / `_config` / `_history`）は v1.0.0 から変更していません。

## 構成

```
┌─────────────────────┐   workflow_dispatch    ┌──────────────────────────┐
│ Vercel 管理画面       │ ─────────────────────→ │ GitHub Actions (cron 月次) │
│ React + TypeScript   │  手動実行依頼(書き込み許可) │ Playwright / Python        │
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
| `api/` | Vercel Serverless（1 エントリポイント + Box クライアント） |
| `scripts/` | Python バッチ（期間分割・CSV結合・Excel生成・Box連携・farmo取得・実行制御） |
| `tests/` | pytest テストスイート + API の認証撤廃/書き込み許可テスト（Node） |
| `.github/workflows/` | 月次バックアップ + CI |
| `docs/` | セットアップ・運用手順書 |

## ドキュメント（手順書）

1. [docs/setup-github.md](docs/setup-github.md) — GitHub アップロード手順・Secrets 設定・cron 調整
2. [docs/setup-vercel.md](docs/setup-vercel.md) — Vercel デプロイ手順・環境変数・**アクセス制御と書き込み許可**
3. [docs/setup-box.md](docs/setup-box.md) — Box アプリ作成（OAuth 2.0 JWT）・フォルダー準備
4. [docs/operation.md](docs/operation.md) — 初回バックアップ・手動CSV取り込み・過去一括取得
5. [docs/verification.md](docs/verification.md) — テスト結果・**未実装・未検証項目一覧**
6. [docs/file-list.md](docs/file-list.md) — ファイル構成一覧・総ファイル数

## セキュリティ

- 認証情報は GitHub Secrets / Vercel 環境変数のみ。ソースコード・ログ・画面に一切出力しない（farmo の認証情報・Box のアクセストークンは画面に表示しない）
- 管理画面はアプリ独自のパスワード認証を持たない。参照はパスワードなし、変更系 API は書き込み許可（Vercel Deployment Protection または管理者トークン）がある場合のみ実行でき、既定は読み取り専用
- 公開範囲を絞りたい場合は Vercel Deployment Protection（Vercel Authentication）で全デプロイを保護する。手順は docs/setup-vercel.md
- farmo 自動操作は CAPTCHA / 多要素認証 / アクセス制限を回避しない。許可が未確認の間は手動 CSV 取り込み方式を使用
- 既存 Excel の別月シートは削除・上書きしない（更新前バックアップ → 検証 → 置換）

## 開発

```bash
npm install && npm run build            # 管理画面ビルド
node --test tests/api_gate.test.mjs     # API の認証撤廃・書き込み許可テスト
pytest -q                               # Python テスト
npm run dev                             # ローカル開発サーバー
```
