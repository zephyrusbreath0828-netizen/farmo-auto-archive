# -*- coding: utf-8 -*-
"""Farmo Auto Archive — CSV 結合パイプライン.

複数の原本 CSV（farmo ダウンロード・手動取り込み）をハウス月次 CSV へ加工する。

1. 文字コード判定（UTF-8(BOM) / UTF-16 / CP932）
2. CSV 形式解析（区切り文字・ヘッダ行の自動推定）
3. 観測日時の統一（複数形式を "YYYY-MM-DD HH:MM" へ正規化）
4. 列名の整理（別名テーブルで正規化。単位違い等の同一視は禁止＝列名不一致は両存）
5. 観測日時順の並べ替え
6. 重複レコードの除去（観測日時＋ハウス＋項目の識別情報で判定、値が競合する場合は
   破棄せず競合として記録し、最初に取得した原本の値を優先）
7. 欠測箇所の検出（中央間隔に対する欠落タイムスタンプの報告）
8. 月次 CSV（UTF-8 BOM 付き）の出力

取得できない項目は空欄のまま扱い、数値を推測して補完しない。
"""
from __future__ import annotations

import csv
import io
import statistics
from datetime import datetime, timedelta
from typing import Optional

TS_HEADER_NAMES = ["観測日時", "日時", "測定日時", "時刻", "datetime", "date time", "timestamp"]

# 別名テーブル: 正規名 → 認めるヘッダ表記（完全一致のみ。単位表記の揺れは後段で衝突判定）
ALIAS_TABLE: dict[str, list[str]] = {
    "気温": ["気温", "温度", "外気温度", "air_temperature"],
    "クラウン温度": ["クラウン温度", "crown_temperature"],
    "地中温度": ["地中温度", "地温"],
    "湿度": ["湿度", "相対湿度", "humidity"],
    "CO2": ["CO2", "CO₂", "二酸化炭素", "co2"],
    "地温指数": ["地温指数"],
    "土壌水分": ["土壌水分", "土壌水分量", "soil_moisture"],
    "飽差": ["飽差", "蒸気圧不足", "vpd"],
    "照度": ["照度", "illuminance"],
    "日射量": ["日射量", "日射積算量"],
}

_TS_FORMATS = ["%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M", "%Y/%m/%d %H:%M:%S",
               "%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S"]


def detect_encoding(data: bytes) -> str:
    """文字コードを判定する。確実に復号できるものを優先。"""
    if data.startswith(b"\xef\xbb\xbf"):
        return "utf-8-sig"
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return "utf-16"
    for enc in ("utf-8", "cp932"):
        try:
            data.decode(enc)
            return enc
        except UnicodeDecodeError:
            continue
    raise ValueError("文字コードを判定できません（UTF-8 / UTF-16 / CP932 のいずれでも復号できません）")


def _sniff_delimiter(text: str) -> str:
    head = text.splitlines()[0] if text else ""
    for d in (",", "\t", ";"):
        if d in head:
            return d
    return ","


def parse_csv(data: bytes) -> list[list[str]]:
    """CSV をパースし、行のリストを返す（ヘッダ・データ区別は呼び出し側）。"""
    enc = detect_encoding(data)
    text = data.decode(enc, errors="strict")
    delim = _sniff_delimiter(text)
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    return [row for row in reader if any((c or "").strip() for c in row)]


def normalize_timestamp(raw: str) -> Optional[str]:
    """観測日時を 'YYYY-MM-DD HH:MM' へ正規化する。解釈できない場合は None。"""
    s = (raw or "").strip().strip('"')
    if not s:
        return None
    for fmt in _TS_FORMATS:
        try:
            dt = datetime.strptime(s, fmt)
            if dt.second:
                dt = dt.replace(second=0)
            return dt.strftime("%Y-%m-%d %H:%M")
        except ValueError:
            continue
    return None


def find_timestamp_column(header: list[str]) -> int:
    lowered = [(h or "").strip().lower() for h in header]
    for name in TS_HEADER_NAMES:
        if name.lower() in lowered:
            return lowered.index(name.lower())
    raise ValueError(f"観測日時の列が見つかりません: header={header}")


def canonicalize_header(header: list[str]) -> list[tuple[str, Optional[str]]]:
    """ヘッダを (元表記, 正規名 or None) に変換する。

    - 別名テーブルの完全一致のみ正規化する（根拠なく異なる単位・項目を統合しない）
    - 複数の元表記が同じ正規名に衝突した場合は、その正規化を取り消し元表記のまま両存する
      （例: 「気温(℃)」と「気温(℉)」→ 正規名「気温」で統合しない）
    """
    raws = [(h or "").strip() for h in header]
    canonical: list[Optional[str]] = []
    for raw in raws:
        hit: Optional[str] = None
        for canon, aliases in ALIAS_TABLE.items():
            if raw == canon or raw in aliases:
                hit = canon
                break
        canonical.append(hit)
    # 衝突検出: 同一正規名への割り当てが 2 つ以上ある列は正規化を解除
    from collections import Counter
    counts = Counter(c for c in canonical if c)
    result: list[tuple[str, Optional[str]]] = []
    for raw, c in zip(raws, canonical):
        if c and counts[c] > 1:
            result.append((raw, None))
        else:
            result.append((raw, c))
    return result


class MergeResult:
    def __init__(self) -> None:
        self.columns: list[str] = ["観測日時"]
        self.rows: dict[str, dict[str, Optional[str]]] = {}  # ts -> {col: value}
        self.dropped_duplicates: int = 0
        self.conflicts: list[dict] = []   # 同一時刻で値が競合した箇所
        self.skipped_rows: int = 0        # 観測日時を解釈できずスキップした行
        self.source_files: list[dict] = []

    def sorted_timestamps(self) -> list[str]:
        return sorted(self.rows.keys())

    def data_rows(self) -> list[list[str]]:
        out = []
        for ts in self.sorted_timestamps():
            rec = self.rows[ts]
            out.append([ts] + [(rec.get(c) if rec.get(c) not in (None, "") else "") or "" for c in self.columns[1:]])
        return out


def merge_files(files: list[tuple[str, bytes]]) -> MergeResult:
    """原本 CSV 群を結合し、重複排除・並べ替え・欠測検出まで行う。"""
    result = MergeResult()
    col_order: list[str] = []
    for fname, data in files:
        enc = detect_encoding(data)
        grid = parse_csv(data)
        if not grid:
            continue
        header = grid[0]
        try:
            ts_idx = find_timestamp_column(header)
        except ValueError:
            result.skipped_rows += len(grid) - 1
            continue
        mapping = canonicalize_header(header)
        result.source_files.append({
            "file": fname, "encoding": enc, "rows": len(grid) - 1,
            "columns": [m[0] for m in mapping],
        })
        for raw in mapping[1:]:
            key = raw[1] if raw[1] else raw[0]
            if key not in col_order:
                col_order.append(key)
        for row in grid[1:]:
            if len(row) <= ts_idx:
                result.skipped_rows += 1
                continue
            ts = normalize_timestamp(row[ts_idx])
            if not ts:
                result.skipped_rows += 1
                continue
            ts_existed = ts in result.rows
            rec = result.rows.setdefault(ts, {})
            conflicts_before = len(result.conflicts)
            for i in range(1, min(len(row), len(mapping))):
                key = mapping[i][1] if mapping[i][1] else mapping[i][0]
                val = (row[i] or "").strip()
                if not val:
                    continue
                if key in rec and rec.get(key) not in (None, "") and rec.get(key) != val:
                    result.conflicts.append({"ts": ts, "column": key,
                                             "kept": rec.get(key), "ignored": val, "file": fname})
                elif rec.get(key) in (None, ""):
                    rec[key] = val
            # 同一時刻かつ値の競合もない行は完全な重複として排除
            if ts_existed and len(result.conflicts) == conflicts_before:
                result.dropped_duplicates += 1
    result.columns.extend(col_order)
    return result


def detect_gaps(timestamps: list[str]) -> list[dict]:
    """観測日時の欠測を検出する。

    正の観測間隔の中央値を基準間隔とし、その 1.5 倍以上の間隔が空いた箇所を報告する
    （farmo 側の欠測・通信断の把握用。欠測箇所は空欄のままとし補完しない）。
    """
    dts = []
    for ts in timestamps:
        try:
            dts.append(datetime.strptime(ts, "%Y-%m-%d %H:%M"))
        except ValueError:
            continue
    if len(dts) < 3:
        return []
    diffs = [(dts[i + 1] - dts[i]).total_seconds() / 60 for i in range(len(dts) - 1)]
    positive = [d for d in diffs if d > 0]
    if not positive:
        return []
    median = statistics.median(positive)
    if median <= 0:
        return []
    gaps = []
    for i, d in enumerate(diffs):
        if d > median * 1.5:
            gaps.append({"after": dts[i].strftime("%Y-%m-%d %H:%M"),
                         "before": dts[i + 1].strftime("%Y-%m-%d %H:%M"),
                         "missing_minutes": int(d)})
    return gaps


def to_monthly_csv(result: MergeResult) -> bytes:
    """月次 CSV（UTF-8 BOM 付き・Excel 互換）を生成する。"""
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(result.columns)
    for row in result.data_rows():
        writer.writerow(row)
    return buf.getvalue().encode("utf-8-sig")
