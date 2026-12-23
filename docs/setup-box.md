# Box 連携設定手順

本アプリは Box の **OAuth 2.0 JWT Grant（Service Account）** を使用します。無人実行（cron）では
Authorization Code のリフレッシュトークン運用が困難なため、Box 公式が自動化向けに案内している
JWT 方式を採用しています（ユーザーが許可したフォルダー配下のみにアクセスします）。

## 1. Box アプリの作成

1. https://app.box.com/developers/console で **Create Platform App → Custom App** を作成。
2. Authentication は **OAuth 2.0 with JWT (Server Authentication)** を選択。
3. **App Access Level** は `App + Enterprise Access`（Enterprise 内の指定フォルダーのみ操作）。
4. Application Scopes: `Read all files and folders`・`Write all files and folders` を付与。
5. **Generate Key Pair**（公開鍵/秘密鍵ペア）を生成 → 秘密鍵 JSON をダウンロードし、
   `privateKey` の内容（PEM 全文）を GitHub Secrets の `BOX_PRIVATE_KEY` へ、`passphrase` を
   `BOX_PRIVATE_KEY_PASSPHRASE` へ設定。
6. `clientID`・`clientSecret`・`enterpriseID` を控え、それぞれ Secrets / Vercel 環境変数へ設定。
7. Box 管理コンソール（Admin Console → Apps）で作成したアプリを **承認（Authorize）** する
   （Enterprise 管理者承認が必要です）。
8. 保存先フォルダー: Service Account がアクセスできるフォルダー（通常はルート `BOX_ROOT_FOLDER_ID=0`）を指定。
   特定フォルダーに限定したい場合は、そのフォルダーを Service Account と共有し、フォルダー ID を
   `BOX_ROOT_FOLDER_ID` に設定してください（フォルダー ID は URL の末尾の数字）。

## 2. アプリが作るフォルダー構成

初回実行時に自動作成されます（管理画面の「保存先フォルダー」で名称変更可能）:

```
Farmo Auto Archive
├── 木沢南棟
│   ├── Original CSV
│   │   └── 202611/          ← 原本CSV（farmoダウンロードをそのまま保存・内容変更なし）
│   ├── Monthly CSV          ← 月次CSV（結合・重複排除済み）
│   │   └── 木沢南棟_202611.csv
│   └── Excel
│       ├── 木沢南棟.xlsx     ← 月別シート（202610 / 202611 / ...）
│       └── _backup          ← Excel更新前のバックアップ
├── 木沢北棟 / 神山東棟南側 / 神山東棟北側-育苗棚 …（同様の構成）
├── _config                  ← houses.json / settings.json / _locks（重複実行防止）
└── _history                 ← log.json（実行履歴。管理画面の「バックアップ履歴」で表示）
```

## 3. 保証されている動作

- **既存ファイルを削除しない**: 本アプリは Box のファイル削除 API を一切呼び出しません。同名ファイルは内容同一なら再アップロードをスキップ、内容が異なれば `名前(1).ext` の別名で保存します。
- **アップロード成功判定**: API 応答だけでなく、`GET /files/{id}` で名前・サイズ・sha1 を突合して検証してから成功と判定します（scripts/box_client.py）。
- **実行状態の永続化**: GitHub Actions 実行環境は一時的なため、設定・履歴・ロックはすべて Box 上の `_config` / `_history` に保存します（ローカルファイルに依存しない）。

## 4. 動作確認（初回接続時）

1. すべての Secrets / Vercel 環境変数を設定後、管理画面を開き（v1.0.1 はパスワード不要）、ダッシュボードの「Box 接続状態」が「接続済み」になっているか確認。
2. 「設定」タブで保存先フォルダー名を確認し、手動 CSV を 1 件取り込んで Box 上にファイルが現れることを確認（この検証は docs/operation.md 参照）。
