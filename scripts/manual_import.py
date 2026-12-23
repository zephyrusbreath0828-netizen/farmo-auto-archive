# -*- coding: utf-8 -*-
"""Farmo Auto Archive — 手動 CSV 取り込み.

farmo 側で自動操作が許可されていない場合の代替手段。
ユーザーが farmo クラウドから手動ダウンロードした CSV を、管理画面（Vercel）経由で
Box の Original CSV フォルダへ登録する。ここではローカルフォルダからの
登録も行える（actions からの process モード実行と組み合わせる）。

原本 CSV の内容は一切変更しない。文字コード判定のみ行い、チェックサムで重複排除する。
"""
from __future__ import annotations

import os
import shutil

from box_client import BoxClient
from common import dump_json, get_env, setup_logging, sha256_bytes, yyyymm
from merge import detect_encoding

log = setup_logging()


def register_original_csv(box: BoxClient, root_folder_id: str, house_name: str,
                          target_ym: str, filename: str, data: bytes) -> dict:
    """原本 CSV を Box へ保存する（チェックサムで重複検出）。"""
    folder = box.ensure_folder(root_folder_id, [house_name, "Original CSV", target_ym])
    # upload_file がチェックサムで重複検出し、同一内容は再保存しない（異なる内容は別名保存）
    result = box.upload_file(folder, filename, data)
    log.info("原本CSV保存: %s/%s (%s) skipped=%s", house_name, target_ym, filename, result.get("skipped", False))
    return result


def main() -> int:
    """使い方: python scripts/manual_import.py --input-dir ./csv --house 木沢南棟 --year 2026 --month 11

    --input-dir 内の CSV を文字コード判定して Box の Original CSV へ登録する。
    """
    import argparse
    parser = argparse.ArgumentParser(description="手動ダウンロードした farmo CSV を Box へ登録")
    parser.add_argument("--input-dir", required=True)
    parser.add_argument("--house", required=True, help="ハウス名（Box フォルダ名）")
    parser.add_argument("--year", type=int, required=True)
    parser.add_argument("--month", type=int, required=True)
    args = parser.parse_args()

    from common import DEFAULT_SETTINGS
    box = BoxClient(
        client_id=str(get_env("BOX_CLIENT_ID")),
        client_secret=str(get_env("BOX_CLIENT_SECRET")),
        enterprise_id=str(get_env("BOX_ENTERPRISE_ID")),
        private_key=str(get_env("BOX_PRIVATE_KEY")),
        private_key_passphrase=str(os.environ.get("BOX_PRIVATE_KEY_PASSPHRASE", "")),
    )
    root = str(get_env("BOX_ROOT_FOLDER_ID"))
    root_id = box.ensure_folder(root, [DEFAULT_SETTINGS["box_root_folder"]])
    ym = yyyymm(args.year, args.month)
    count = 0
    for name in sorted(os.listdir(args.input_dir)):
        if not name.lower().endswith(".csv"):
            continue
        path = os.path.join(args.input_dir, name)
        with open(path, "rb") as f:
            data = f.read()
        detect_encoding(data)  # 判定できないファイルはエラーで明示
        register_original_csv(box, root_id, args.house, ym, name, data)
        count += 1
    log.info("手動取り込み完了: %d 件", count)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
