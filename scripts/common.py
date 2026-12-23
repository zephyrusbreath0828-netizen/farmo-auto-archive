# -*- coding: utf-8 -*-
"""Farmo Auto Archive — 共通ユーティリティ.

- ログ設定（認証情報は絶対に出力しない）
- 環境変数取得ヘルパ
- チェックサム計算
- 日本時間ユーティリティ
- Box 上の設定ファイル (houses.json / settings.json / history) の既定値
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
from datetime import datetime, timezone, timedelta
from typing import Any, Optional
from zoneinfo import ZoneInfo

JST = ZoneInfo("Asia/Tokyo")
UTC = timezone.utc


def now_jst() -> datetime:
    """現在の日本時刻（tz aware）。"""
    return datetime.now(JST)


def setup_logging() -> logging.Logger:
    """ログを初期化する。シークレット系の環境変数は一切出力しない。"""
    level = os.environ.get("LOG_LEVEL", "INFO")
    logging.basicConfig(
        level=level,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    return logging.getLogger("farmo-archive")


def get_env(name: str, required: bool = True, default: Optional[str] = None) -> Optional[str]:
    """環境変数を取得する。未設定かつ必須なら明確なエラーを返す。"""
    value = os.environ.get(name, default)
    if (value is None or value == "") and required:
        raise RuntimeError(f"環境変数 {name} が未設定です（GitHub Secrets / 実行環境の設定を確認してください）")
    return value


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha1_bytes(data: bytes) -> str:
    return hashlib.sha1(data).hexdigest()


def file_checksum(path: str, algo: str = "sha256") -> str:
    h = hashlib.new(algo)
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json_bytes(data: bytes) -> Any:
    return json.loads(data.decode("utf-8"))


def dump_json(obj: Any) -> bytes:
    return json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8")


# ---------------------------------------------------------------------------
# Box 上に保持する設定ファイルの既定値
# ---------------------------------------------------------------------------

DEFAULT_HOUSES: list[dict] = [
    {"id": "suu8h", "name": "木沢南棟", "product_id": "suu8h", "enabled": True},
    {"id": "sn21f", "name": "木沢北棟", "product_id": "sn21f", "enabled": True},
    {"id": "", "name": "鬼北ハウス3", "product_id": "", "enabled": False,
     "note": "製品ID未確認。farmo画面で確認できたら登録すること（推測IDの登録は禁止）"},
    {"id": "syc96", "name": "神山東棟南側", "product_id": "syc96", "enabled": True},
    {"id": "s35x4", "name": "神山東棟北側-育苗棚", "product_id": "s35x4", "enabled": True},
]

DEFAULT_SETTINGS: dict = {
    # 毎月1日（日本時間）に前月分を実行。実働は GitHub Actions の cron が UTC 表記のため
    # 管理画面で表示する希望時刻と workflow の cron 定義を一致させる手順は docs/setup-github.md 参照。
    "schedule_day_of_month": 1,
    "schedule_jst_hour": 6,
    "box_root_folder": "Farmo Auto Archive",
    "overlap_days": 1,           # 取得範囲の重複（観測日時で重複排除する）
    "auto_fetch_enabled": False,  # Phase 3: farmo自動操作の許可確認後に true へ
    "auto_fetch_verified": False,  # 実画面での動作検証が済んだら true へ
}


def prev_month_jst(ref: Optional[datetime] = None) -> tuple[int, int]:
    """日本時間基準で「前月」の (year, month) を返す。"""
    d = (ref or now_jst()) - timedelta(days=45)
    return d.year, d.month


def yyyymm(year: int, month: int) -> str:
    return f"{year:04d}{month:02d}"
