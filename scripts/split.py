# -*- coding: utf-8 -*-
"""Farmo Auto Archive — 期間分割.

farmo の CSV ダウンロードは 1 回あたり最大 14 日間という制限があるため、
月次（または任意範囲）の取得期間を 14 日以下のチャンクへ自動分割する。

- 月末・12月・うるう年に対応（date 計算に一任するため漏れが発生しない）
- 重複・欠落が発生しない境界計算（各チャンクの翌日が次のチャンクの開始日）
- オプションで取得範囲を N 日重複させる（観測日時をキーに後段で重複排除）
"""
from __future__ import annotations

from datetime import date, timedelta

MAX_DAYS = 14


def month_bounds(year: int, month: int) -> tuple[date, date]:
    """月の初日と末日を返す（うるう年・12月対応）。"""
    if not 1 <= month <= 12:
        raise ValueError(f"月は 1〜12 で指定してください: {month}")
    start = date(year, month, 1)
    if month == 12:
        end = date(year, 12, 31)
    else:
        end = date(year, month + 1, 1) - timedelta(days=1)
    return start, end


def split_month(year: int, month: int, max_days: int = MAX_DAYS, overlap_days: int = 0) -> list[tuple[date, date]]:
    """1 か月を max_days 日以下の連続チャンクに分割する。

    例: 2026年11月, max_days=14, overlap_days=0
      → (11/01–11/14), (11/15–11/28), (11/29–11/30)

    overlap_days > 0 の場合、各チャンクの終端を指定日数だけ延長する
    （境界欠落への保険。取得後に観測日時で重複排除する）。
    """
    if max_days <= 0:
        raise ValueError("max_days は 1 以上")
    if overlap_days < 0:
        raise ValueError("overlap_days は 0 以上")
    start, end = month_bounds(year, month)
    chunks: list[tuple[date, date]] = []
    cur = start
    while cur <= end:
        hard_end = min(cur + timedelta(days=max_days - 1), end)
        chunk_end = min(hard_end + timedelta(days=overlap_days), end)
        chunks.append((cur, chunk_end))
        cur = hard_end + timedelta(days=1)
    return chunks


def split_range(start: date, end: date, max_days: int = MAX_DAYS, overlap_days: int = 0) -> list[tuple[date, date]]:
    """任意期間（過去データ一括取得など）を 14 日以下へ分割する。"""
    if end < start:
        raise ValueError("終了日は開始日以降を指定してください")
    chunks: list[tuple[date, date]] = []
    cur = start
    while cur <= end:
        hard_end = min(cur + timedelta(days=max_days - 1), end)
        chunk_end = min(hard_end + timedelta(days=overlap_days), end)
        chunks.append((cur, chunk_end))
        cur = hard_end + timedelta(days=1)
    return chunks


def coverage_ok(chunks: list[tuple[date, date]], start: date, end: date) -> bool:
    """分割後チャンクが対象期間を欠落なく覆っているか（重複は許容）。"""
    cursor = start
    for s, e in sorted(chunks):
        if s > cursor:
            return False  # 欠落
        cursor = max(cursor, e + timedelta(days=1))
    return cursor > end
