# -*- coding: utf-8 -*-
"""14 日間制限・期間分割のテスト（テスト用データ＝実データなし）。"""
from datetime import date

import pytest

from split import month_bounds, split_month, split_range, coverage_ok, MAX_DAYS


def test_split_november_2026_matches_spec_example():
    chunks = split_month(2026, 11)
    assert chunks == [(date(2026, 11, 1), date(2026, 11, 14)),
                      (date(2026, 11, 15), date(2026, 11, 28)),
                      (date(2026, 11, 29), date(2026, 11, 30))]


def test_all_chunks_within_14_days():
    for year in (2024, 2025, 2026):
        for month in range(1, 13):
            for s, e in split_month(year, month):
                assert (e - s).days + 1 <= MAX_DAYS


def test_no_gap_no_duplicate():
    for year in (2024, 2025, 2026):
        for month in (1, 2, 12):
            start, end = month_bounds(year, month)
            chunks = split_month(year, month)
            assert coverage_ok(chunks, start, end), f"{year}-{month} で欠落が発生"


def test_february_leap_year():
    # 2024年2月はうるう年で29日
    start, end = month_bounds(2024, 2)
    assert (start, end) == (date(2024, 2, 1), date(2024, 2, 29))
    chunks = split_month(2024, 2)
    assert chunks[-1][1] == date(2024, 2, 29)
    assert coverage_ok(chunks, start, end)


def test_february_common_year():
    start, end = month_bounds(2026, 2)
    assert end == date(2026, 2, 28)


def test_year_end_december():
    chunks = split_month(2026, 12)
    assert chunks[-1][1] == date(2026, 12, 31)
    assert coverage_ok(chunks, date(2026, 12, 1), date(2026, 12, 31))


def test_overlap_extends_chunks_and_still_covers():
    chunks = split_month(2026, 11, overlap_days=1)
    assert (chunks[0][0], chunks[0][1]) == (date(2026, 11, 1), date(2026, 11, 15))
    assert (chunks[1][0], chunks[1][1]) == (date(2026, 11, 15), date(2026, 11, 29))
    assert (chunks[2][0], chunks[2][1]) == (date(2026, 11, 29), date(2026, 11, 30))
    assert coverage_ok(chunks, date(2026, 11, 1), date(2026, 11, 30))


def test_split_range_bulk():
    chunks = split_range(date(2025, 1, 1), date(2025, 3, 31))
    assert coverage_ok(chunks, date(2025, 1, 1), date(2025, 3, 31))
    for s, e in chunks:
        assert (e - s).days + 1 <= MAX_DAYS


def test_invalid_inputs():
    with pytest.raises(ValueError):
        split_month(2026, 13)
    with pytest.raises(ValueError):
        split_range(date(2026, 1, 2), date(2026, 1, 1))
