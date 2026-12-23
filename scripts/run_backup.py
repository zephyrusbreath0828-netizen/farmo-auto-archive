# -*- coding: utf-8 -*-
"""Farmo Auto Archive — バックアップ実行オーケストレータ.

モード:
  auto      farmo 自動取得（Playwright, Phase 3 有効時）→ 処理 まで一括
  process   Box に既にある Original CSV を結合・Excel 生成・保存（手動取り込み運用）
  fetch-only farmo 取得と原本保存のみ

処理の流れ（ハウス × 対象年月ごと）:
  1. 対象月を 14 日以下へ自動分割（必要に応じ重複取得 → 観測日時で重複排除）
  2. 原本 CSV を Box の Original CSV/<yyyymm>/ へ保存（チェックサム重複排除）
  3. 原本 CSV を結合 → 月次 CSV を Monthly CSV/ へ保存
  4. Excel の該当月シートを安全更新（バックアップ→検証→置換）→ Excel/ へ保存
  5. 実行履歴を Box の history/ へ記録

実行制御:
  - Box 上のロックファイルで同一処理の重複実行を防止（6 時間で stale 判定→引き継ぎ）
  - ハウス単位で進捗・取得件数・保存結果を記録
  - 1 ハウスの失敗で他ハウスを止めない。失敗時はステータス failed を記録し再実行可能
"""
from __future__ import annotations

import argparse
import os
from datetime import date, datetime

from box_client import BoxClient, BoxError
from common import (DEFAULT_HOUSES, DEFAULT_SETTINGS, dump_json, get_env, load_json_bytes,
                    now_jst, prev_month_jst, setup_logging, yyyymm)
from merge import detect_gaps, merge_files, to_monthly_csv
from excel_book import update_excel
from split import split_month, split_range

log = setup_logging()

LOCK_TTL_HOURS = 6
HISTORY_LIMIT = 1000


class BoxPaths:
    """Box 上のフォルダ構成ヘルパ。"""

    def __init__(self, box: BoxClient, root_folder_id: str, root_name: str):
        self.box = box
        self.root = box.ensure_folder(root_folder_id, [root_name])

    def house_folder(self, house_name: str, kind: str, target_ym: str = "") -> str:
        parts = [house_name]
        if kind == "original":
            parts += ["Original CSV", target_ym]
        elif kind == "monthly":
            parts += ["Monthly CSV"]
        elif kind == "excel":
            parts += ["Excel"]
        return self.box.ensure_folder(self.root, parts)

    def config_folder(self) -> str:
        return self.box.ensure_folder(self.root, ["_config"])

    def history_folder(self) -> str:
        return self.box.ensure_folder(self.root, ["_history"])

    def lock_folder(self) -> str:
        return self.box.ensure_folder(self.root, ["_config", "_locks"])


def read_json_file(box: BoxClient, folder_id: str, name: str, default):
    f = box.find_file(folder_id, name)
    if not f:
        return default
    try:
        return load_json_bytes(box.download_file(f["id"]))
    except (BoxError, ValueError):
        log.warning("設定ファイル %s の読み込みに失敗したため既定値を使います", name)
        return default


def write_json_file(box: BoxClient, folder_id: str, name: str, obj) -> dict:
    return box.upload_file(folder_id, name, dump_json(obj))


def acquire_lock(box: BoxClient, lock_folder_id: str, key: str) -> bool:
    """重複実行防止ロック。stale ロック（>6h）は引き継ぐ。"""
    now = now_jst()
    f = box.find_file(lock_folder_id, f"{key}.json")
    if f:
        try:
            lock = load_json_bytes(box.download_file(f["id"]))
            ts = datetime.strptime(lock.get("updated_at", ""), "%Y-%m-%d %H:%M:%S")
            if (now - ts.replace(tzinfo=now.tzinfo)).total_seconds() < LOCK_TTL_HOURS * 3600:
                if lock.get("status") == "running":
                    log.info("ロック取得 skip（実行中）: %s", key)
                    return False
        except (ValueError, KeyError, BoxError):
            pass  # 破損ロックは引き継ぐ
    write_json_file(box, lock_folder_id, f"{key}.json",
                    {"status": "running", "updated_at": now.strftime("%Y-%m-%d %H:%M:%S")})
    return True


def release_lock(box: BoxClient, lock_folder_id: str, key: str, status: str) -> None:
    write_json_file(box, lock_folder_id, f"{key}.json",
                    {"status": status, "updated_at": now_jst().strftime("%Y-%m-%d %H:%M:%S")})


def append_history(box: BoxClient, history_folder_id: str, record: dict) -> None:
    hist = read_json_file(box, history_folder_id, "log.json", [])
    hist.append(record)
    write_json_file(box, history_folder_id, "log.json", hist[-HISTORY_LIMIT:])


def load_houses(box: BoxClient, config_folder_id: str) -> list[dict]:
    saved = read_json_file(box, config_folder_id, "houses.json", None)
    if saved and isinstance(saved.get("houses"), list):
        return saved["houses"]
    # 初回: 既定の 5 施設で初期化（管理画面から編集可能）
    write_json_file(box, config_folder_id, "houses.json", {"houses": DEFAULT_HOUSES})
    return list(DEFAULT_HOUSES)


def collect_originals(box: BoxClient, original_folder_id: str) -> list[tuple[str, bytes]]:
    files = []
    for item in box.list_items(original_folder_id):
        if item.get("type") == "file" and item.get("name", "").lower().endswith(".csv"):
            files.append((item["name"], box.download_file(item["id"])))
    return sorted(files)


def process_house(box: BoxClient, paths: BoxPaths, house: dict, year: int, month: int,
                  settings: dict, do_fetch: bool) -> dict:
    """1 ハウス × 1 か月の処理。失敗時は例外を呼び出し元へ。"""
    name = house["name"]
    target_ym = yyyymm(year, month)
    overlap = int(settings.get("overlap_days", 1))
    chunks = split_month(year, month, overlap_days=overlap)
    record = {"ts": now_jst().strftime("%Y-%m-%d %H:%M:%S"), "house": name,
              "ym": target_ym, "csv_count": 0, "record_count": 0,
              "saved_files": [], "status": "ok", "error": ""}

    original_folder = paths.house_folder(name, "original", target_ym)
    if do_fetch:
        if not house.get("product_id"):
            raise RuntimeError("製品IDが未登録のため farmo 取得ができません（管理画面で登録してください）")
        from farmo_fetch import fetch_month_csvs
        tmp_dir = os.path.join("tmp_fetch", f"{house['id']}_{target_ym}")
        saved_paths = fetch_month_csvs(house["product_id"], chunks, tmp_dir)
        for p in saved_paths:
            with open(p, "rb") as f:
                data = f.read()
            res = box.upload_file(original_folder, os.path.basename(p), data)
            record["csv_count"] += 1
            record["saved_files"].append(os.path.basename(p))
        record["fetch_chunks"] = [f"{s.isoformat()}〜{e.isoformat()}" for s, e in chunks]

    # --- 結合 → 月次 CSV ---
    originals = collect_originals(box, original_folder)
    if not originals:
        record["status"] = "empty"
        record["error"] = "Original CSV が存在しません（手動取り込みまたは farmo 取得を実行してください）"
        return record
    merged = merge_files(originals)
    monthly_bytes = to_monthly_csv(merged)
    monthly_folder = paths.house_folder(name, "monthly")
    box.upload_file(monthly_folder, f"{name}_{target_ym}.csv", monthly_bytes)
    record["csv_count"] = len(originals)
    record["record_count"] = len(merged.rows)
    record["dropped_duplicates"] = merged.dropped_duplicates
    record["conflicts"] = len(merged.conflicts)
    record["columns"] = merged.columns

    # --- Excel 安全更新（バックアップ → 検証 → 置換。別月シートは保持）---
    excel_folder = paths.house_folder(name, "excel")
    excel_name = f"{name}.xlsx"
    os.makedirs("tmp_excel", exist_ok=True)
    local_path = os.path.join("tmp_excel", excel_name)
    if os.path.exists(local_path):
        os.remove(local_path)
    existing = box.find_file(excel_folder, excel_name)
    if existing:
        with open(local_path, "wb") as f:
            f.write(box.download_file(existing["id"]))
    excel_result = update_excel(local_path, target_ym, merged.columns, merged.data_rows())
    with open(local_path, "rb") as f:
        excel_bytes = f.read()
    box.upload_file(excel_folder, excel_name, excel_bytes)
    record["excel"] = {"sheet": excel_result["sheet"], "rows": excel_result["rows"],
                       "sheets": excel_result["sheets_after"]}
    if excel_result.get("backup"):
        # 更新前 Excel のバックアップも Box に残す
        backup_folder = box.ensure_folder(excel_folder, ["_backup"])
        with open(excel_result["backup"], "rb") as f:
            box.upload_file(backup_folder, os.path.basename(excel_result["backup"]), f.read())

    # --- 欠測検出の報告 ---
    ts_list = merged.sorted_timestamps()
    gaps = detect_gaps(ts_list)
    if gaps:
        record["gaps"] = gaps[:50]
        log.info("欠測検出: %s %s（%d 箇所・空欄のまま保存、補完しない）", name, target_ym, len(gaps))
    return record


def run_backup(year: int, month: int, houses_filter: list[str], mode: str) -> int:
    box = BoxClient(
        client_id=str(get_env("BOX_CLIENT_ID")),
        client_secret=str(get_env("BOX_CLIENT_SECRET")),
        enterprise_id=str(get_env("BOX_ENTERPRISE_ID")),
        private_key=str(get_env("BOX_PRIVATE_KEY")),
        private_key_passphrase=str(os.environ.get("BOX_PRIVATE_KEY_PASSPHRASE", "")),
    )
    root_folder_id = str(get_env("BOX_ROOT_FOLDER_ID"))
    settings = DEFAULT_SETTINGS.copy()
    paths = BoxPaths(box, root_folder_id, settings["box_root_folder"])
    cfg = read_json_file(box, paths.config_folder(), "settings.json", None)
    if cfg:
        settings.update(cfg)
    houses = load_houses(box, paths.config_folder())

    if houses_filter:
        houses = [h for h in houses if h["name"] in houses_filter or h.get("product_id") in houses_filter]
    houses = [h for h in houses if h.get("enabled", True)]
    if not houses:
        log.error("有効なハウスがありません（管理画面でハウス設定を確認してください）")
        return 1

    do_fetch = mode in ("auto", "fetch-only")
    if do_fetch:
        from farmo_fetch import check_auto_fetch_allowed
        allowed, reason = check_auto_fetch_allowed()
        if not allowed:
            log.error("farmo 自動取得は無効です: %s（--mode process で手動CSV運用が可能です）", reason)
            return 1

    failures = 0
    for house in houses:
        key = f"{house['name']}_{yyyymm(year, month)}"
        if not acquire_lock(box, paths.lock_folder(), key):
            continue  # 重複実行防止
        try:
            record = process_house(box, paths, house, year, month, settings, do_fetch)
            status = record["status"]
            append_history(box, paths.history_folder(), record)
            log.info("完了: %s (%s) status=%s", house["name"], yyyymm(year, month), status)
            release_lock(box, paths.lock_folder(), key, status)
        except Exception as exc:
            failures += 1
            err = f"{type(exc).__name__}: {exc}"
            log.error("失敗: %s (%s) %s", house["name"], yyyymm(year, month), err)
            append_history(box, paths.history_folder(),
                           {"ts": now_jst().strftime("%Y-%m-%d %H:%M:%S"), "house": house["name"],
                            "ym": yyyymm(year, month), "status": "failed", "error": err})
            release_lock(box, paths.lock_folder(), key, "failed")
    return 1 if failures else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Farmo Auto Archive 月次バックアップ")
    parser.add_argument("--year", type=int, default=0, help="対象年（0 なら前月を自動計算・日本時間基準）")
    parser.add_argument("--month", type=int, default=0, help="対象月（0 なら前月を自動計算）")
    parser.add_argument("--houses", default="", help="対象ハウス名（カンマ区切り・空欄なら全有効ハウス）")
    parser.add_argument("--mode", choices=["auto", "process", "fetch-only"], default="process")
    parser.add_argument("--bulk-from", default="", help="過去一括取得の開始日 YYYY-MM-DD（14日以下へ自動分割）")
    parser.add_argument("--bulk-to", default="", help="過去一括取得の終了日 YYYY-MM-DD")
    args = parser.parse_args()

    if args.year and args.month:
        year, month = args.year, args.month
    else:
        year, month = prev_month_jst()
        log.info("対象月を前月（日本時間基準）に自動設定: %04d-%02d", year, month)

    if args.bulk_from or args.bulk_to:
        # 過去一括取得: 指定期間を 14 日以下に自動分割して原本取得のみ実施
        start = date.fromisoformat(args.bulk_from)
        end = date.fromisoformat(args.bulk_to) if args.bulk_to else date(year, month, 1)
        chunks = split_range(start, end)
        log.info("一括取得: %s〜%s を %d チャンクに分割", start, end, len(chunks))
        from farmo_fetch import fetch_month_csvs
        box = BoxClient(
            client_id=str(get_env("BOX_CLIENT_ID")),
            client_secret=str(get_env("BOX_CLIENT_SECRET")),
            enterprise_id=str(get_env("BOX_ENTERPRISE_ID")),
            private_key=str(get_env("BOX_PRIVATE_KEY")),
            private_key_passphrase=str(os.environ.get("BOX_PRIVATE_KEY_PASSPHRASE", "")),
        )
        paths = BoxPaths(box, str(get_env("BOX_ROOT_FOLDER_ID")), DEFAULT_SETTINGS["box_root_folder"])
        for house in load_houses(box, paths.config_folder()):
            if not house.get("enabled", True) or not house.get("product_id"):
                continue
            saved = fetch_month_csvs(house["product_id"], chunks, f"tmp_fetch/bulk_{house['id']}")
            for p in saved:
                with open(p, "rb") as f:
                    data = f.read()
                folder = paths.house_folder(house["name"], "original", f"{p[8:12] if False else start.strftime('%Y%m')}")
                box.upload_file(folder, os.path.basename(p), data)
        return 0

    houses_filter = [h.strip() for h in args.houses.split(",") if h.strip()]
    return run_backup(year, month, houses_filter, args.mode)


if __name__ == "__main__":
    raise SystemExit(main())
