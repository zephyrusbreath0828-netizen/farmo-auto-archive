# ファイル構成一覧・総ファイル数

**総ファイル数: 42 個**（制約: 100 個以下 ✔ / 推奨: 50 個以下 ✔）

`node_modules/`・`dist/`（ビルド成果物）・`__pycache__/` は含まない。

```
farmo-auto-archive/
├── .github/
│   └── workflows/
│       ├── monthly-backup.yml      月次バックアップ（cron + 手動実行）
│       └── ci.yml                  pytest + フロントエンドビルド + API ゲートテストの CI
├── api/                            Vercel Serverless（Functions は 1 個のみ）
│   ├── index.ts                    単一 API エントリポイント（rewrite で /api/* を集約。書き込み許可の判定を含む）
│   └── box.ts                      Box REST クライアント（JWT）
├── docs/
│   ├── setup-github.md             GitHub アップロード・Secrets・cron 手順
│   ├── setup-vercel.md             Vercel デプロイ・環境変数・アクセス制御と書き込み許可
│   ├── setup-box.md                Box アプリ（OAuth 2.0 JWT）設定手順
│   ├── operation.md                初回バックアップ・手動取り込み・過去一括取得
│   ├── verification.md             テスト結果・未実装/未検証項目
│   └── file-list.md                本ファイル
├── scripts/
│   ├── common.py                   共通（ログ・環境変数・チェックサム・日本時間）
│   ├── split.py                    14 日制限の期間分割
│   ├── merge.py                    CSV 結合・重複排除・欠測検出・月次 CSV
│   ├── excel_book.py               Excel 月別シート安全更新
│   ├── box_client.py               Box REST クライアント（Python・JWT）
│   ├── farmo_fetch.py              farmo 自動取得（Phase 3・未検証の骨格）
│   ├── manual_import.py            手動 CSV 取り込み
│   └── run_backup.py               バックアップ実行オーケストレータ
├── src/
│   ├── main.tsx / App.tsx / styles.css   管理画面（日本語 UI・ログイン画面なし）
│   ├── lib/{api.ts, types.ts}
│   └── components/{Dashboard, Houses, History, Settings}.tsx
├── tests/
│   ├── test_split.py               期間分割（14日・月末・年末・うるう年・重複）
│   ├── test_merge.py               CSV 結合・重複排除・欠測・文字コード
│   ├── test_excel_book.py          Excel シート追加/更新・別月保護・バックアップ
│   ├── test_box_client.py          Box クライアント（モック・オフライン）
│   └── api_gate.test.mjs           API の認証撤廃・書き込み許可・秘密情報非露出（Node・モック）
├── conftest.py                     pytest 用 import パス設定
├── index.html                      Vite エントリ
├── package.json / package-lock.json
├── tsconfig.json / vite.config.ts
├── vercel.json                     rewrite で API を 1 Functions に集約
├── requirements.txt
├── README.md
└── .gitignore
```

## v1.0.1 で削除したファイル（GitHub リポジトリから削除）

| ファイル | 理由 |
|---|---|
| `api/auth.ts` | パスワード照合（`ADMIN_PASSWORD_HASH`）・セッショントークン・Cookie の処理。認証撤廃により不要 |
| `src/components/Login.tsx` | 管理者パスワード入力画面・ログインボタン。不要 |

## v1.0.1 で追加したファイル

| ファイル | 理由 |
|---|---|
| `tests/api_gate.test.mjs` | 「パスワードなしで参照できる」「重要 API は既定で 403」「書き込み許可時のみ成功する」ことを自動テストで固定するため |

## アップロード不要なファイル（`.gitignore` 済・ZIP に含めない）

| 対象 | 理由 |
|---|---|
| `node_modules/` | 依存パッケージ（npm install で復元） |
| `dist/` | ビルド成果物（Vercel が生成） |
| `.env` / `.env.*` / `*.pem` / `secrets/` | 機密情報（GitHub Secrets / Vercel 環境変数で管理） |
| `__pycache__/` / `.pytest_cache/` | Python 実行時生成物 |
| `tmp_fetch/` / `tmp_excel/` / `output/` | 実行時生成物 |
| `*.backup-*.xlsx` / `*.tmp.xlsx` | Excel 更新時の作業・バックアップファイル |

`package-lock.json` は CI で再現性のあるビルドを行うため意図的に含めています。
