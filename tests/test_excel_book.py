# -*- coding: utf-8 -*-
"""Excel 生成・既存月シート保護のテスト（openpyxl、実 Excel 生成はローカル検証可能）。"""
import os

import pytest
from openpyxl import load_workbook

from excel_book import update_excel

HEADER = ["観測日時", "気温", "湿度"]


def rows_for(month: str, times: list[str]) -> list[list[str]]:
    return [[t, "18.5", "60"] for t in times]


def test_create_new_workbook(tmp_path):
    path = str(tmp_path / "ハウス.xlsx")
    result = update_excel(path, "202611", HEADER, rows_for("202611", ["2026-11-01 00:00", "2026-11-01 00:10"]))
    assert os.path.exists(path)
    wb = load_workbook(path)
    assert wb.sheetnames == ["202611"]
    ws = wb["202611"]
    assert ws.max_row == 3  # ヘッダ + 2行
    assert ws.cell(row=1, column=1).value == "観測日時"


def test_add_month_keeps_existing_sheets(tmp_path):
    path = str(tmp_path / "ハウス.xlsx")
    update_excel(path, "202610", HEADER, rows_for("202610", ["2026-10-01 00:00"]))
    update_excel(path, "202611", HEADER, rows_for("202611", ["2026-11-01 00:00"]))
    wb = load_workbook(path)
    assert set(wb.sheetnames) == {"202610", "202611"}
    # 既存シートの中身が変わっていないこと
    assert wb["202610"].max_row == 2


def test_same_month_update_replaces_only_that_sheet(tmp_path):
    path = str(tmp_path / "ハウス.xlsx")
    update_excel(path, "202611", HEADER, rows_for("202611", ["2026-11-01 00:00"]))
    update_excel(path, "202611", HEADER, rows_for("202611", ["2026-11-01 00:00", "2026-11-01 00:10"]))
    wb = load_workbook(path)
    assert wb.sheetnames == ["202611"]  # シートの二重登録はしない
    assert wb["202611"].max_row == 3


def test_backup_created_before_update(tmp_path):
    path = str(tmp_path / "ハウス.xlsx")
    update_excel(path, "202611", HEADER, rows_for("202611", ["2026-11-01 00:00"]))
    result = update_excel(path, "202611", HEADER, rows_for("202611", ["2026-11-01 00:00", "2026-11-01 00:10"]))
    assert result["backup"] and os.path.exists(result["backup"])
    # バックアップには更新前の行数が残る
    wb = load_workbook(result["backup"])
    assert wb["202611"].max_row == 2


def test_ascending_order_written(tmp_path):
    path = str(tmp_path / "ハウス.xlsx")
    data = [["2026-11-01 00:10", "18.6", "61"], ["2026-11-01 00:00", "18.5", "60"]]
    # 呼び出し側が昇順ソート済みで渡す契約だが、Excel 側は渡された順に書く
    update_excel(path, "202611", HEADER, data)
    wb = load_workbook(path)
    assert wb["202611"].cell(row=2, column=1).value.strftime("%Y-%m-%d %H:%M") == "2026-11-01 00:10"
