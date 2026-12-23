# -*- coding: utf-8 -*-
"""CSV 結合・重複排除・欠測検出・文字コード判定のテスト（合成テストデータのみ）。"""
import csv
import io

import pytest

from merge import (detect_encoding, find_timestamp_column, normalize_timestamp,
                   canonicalize_header, merge_files, detect_gaps, to_monthly_csv)


def make_csv(ts_col: str, rows: list[tuple[str, str, str]], delim: str = ",") -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter=delim, lineterminator="\n")
    writer.writerow([ts_col, "気温", "湿度"])
    for r in rows:
        writer.writerow(r)
    return buf.getvalue().encode("utf-8")


CSV_A = make_csv("日時", [("2026/11/01 00:00", "18.5", "60"),
                          ("2026/11/01 00:10", "18.6", "61"),
                          ("2026/11/01 00:20", "18.7", "62")])
# 10分間隔の重複行つき第2ファイル（オーバーラップ取得を模擬）
CSV_B = make_csv("観測日時", [("2026-11-01 00:10", "18.6", "61"),
                              ("2026-11-01 00:30", "19.0", "63"),
                              ("2026-11-01 00:40", "19.1", "64")])


def test_encoding_detection_utf8_sjis():
    assert detect_encoding(CSV_A) == "utf-8"
    sjis = "日時,気温\n2026-11-01 00:00,18.5\n".encode("cp932")
    assert detect_encoding(sjis) == "cp932"
    with_bom = b"\xef\xbb\xbf" + CSV_A
    assert detect_encoding(with_bom) == "utf-8-sig"


def test_normalize_timestamp_formats():
    assert normalize_timestamp("2026/11/01 00:10") == "2026-11-01 00:10"
    assert normalize_timestamp("2026-11-01 00:10:30") == "2026-11-01 00:10"
    assert normalize_timestamp("") is None
    assert normalize_timestamp("abc") is None


def test_merge_dedupe_and_sort():
    result = merge_files([("a.csv", CSV_A), ("b.csv", CSV_B)])
    ts = result.sorted_timestamps()
    assert ts == sorted(ts)
    assert ts == ["2026-11-01 00:00", "2026-11-01 00:10", "2026-11-01 00:20",
                  "2026-11-01 00:30", "2026-11-01 00:40"]
    # 重複時刻は 1 レコードに統合（値が同一なら競合扱いにしない）
    assert len(result.conflicts) == 0


def test_merge_columns_union():
    result = merge_files([("a.csv", CSV_A), ("b.csv", CSV_B)])
    assert result.columns[0] == "観測日時"
    assert "気温" in result.columns and "湿度" in result.columns


def test_merge_missing_items_stay_blank():
    # 気温しか無いファイルと湿度しか無いファイル → 両方の列が生じ、欠けている値は空欄
    csv1 = make_csv("日時", [("2026/11/01 00:00", "18.5", "")])
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["日時", "照度"])
    w.writerow(["2026/11/01 00:00", "1200"])
    csv2 = buf.getvalue().encode("utf-8")
    result = merge_files([("1.csv", csv1), ("2.csv", csv2)])
    assert "照度" in result.columns
    row = result.data_rows()[0]
    idx = result.columns.index("照度")
    assert row[idx] == "1200"
    idx_h = result.columns.index("湿度")
    assert row[idx_h] == ""  # 推測補完しない


def test_conflicting_values_recorded_not_guessed():
    csv_bad = make_csv("日時", [("2026-11-01 00:00", "99.9", "60")])
    result = merge_files([("a.csv", CSV_A), ("bad.csv", csv_bad)])
    assert len(result.conflicts) == 1
    assert result.conflicts[0]["kept"] == "18.5"
    assert result.conflicts[0]["ignored"] == "99.9"


def test_gap_detection():
    rows = [("2026/11/01 00:%02d" % m, "1", "1") for m in range(0, 10)] + \
           [("2026/11/01 01:%02d" % m, "1", "1") for m in range(0, 10)]  # 00:10〜00:59 が欠測
    csv_data = make_csv("日時", rows)
    result = merge_files([("g.csv", csv_data)])
    gaps = detect_gaps(result.sorted_timestamps())
    assert any(g["after"] == "2026-11-01 00:09" and g["missing_minutes"] >= 50 for g in gaps)


def test_monthly_csv_output_is_excel_friendly():
    out = to_monthly_csv(merge_files([("a.csv", CSV_A)]))
    assert out.startswith(b"\xef\xbb\xbf")  # UTF-8 BOM
    text = out.decode("utf-8-sig")
    assert text.splitlines()[0].startswith("観測日時")


def test_timestamp_column_detection():
    assert find_timestamp_column(["日時", "気温"]) == 0
    assert find_timestamp_column(["気温", "観測日時"]) == 1
    with pytest.raises(ValueError):
        find_timestamp_column(["気温", "湿度"])


def test_no_unfounded_column_merging():
    # 「気温(℃)」と「気温(℉)」は正規名に統合せず両存すること
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["日時", "気温(℃)", "気温(℉)"])
    w.writerow(["2026-11-01 00:00", "18.5", "65.3"])
    result = merge_files([("u.csv", buf.getvalue().encode("utf-8"))])
    mapping = canonicalize_header(["日時", "気温(℃)", "気温(℉)"])
    assert mapping[1][1] is None and mapping[2][1] is None
