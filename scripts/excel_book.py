# -*- coding: utf-8 -*-
"""Farmo Auto Archive — 解析用 Excel 生成・安全更新.

- ハウスごとに 1 ファイル、シート名は yyyymm（例: 202611）
- 新しい月のシートを追加、同じ月の再取得はその月のシートのみを安全に更新
- 既存の別月シートは削除・上書きしない
- 更新前にバックアップを作り、保存後に再読込して検証してから置き換える
"""
from __future__ import annotations

import os
import shutil
from datetime import datetime
from typing import Optional

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter


def update_excel(path: str, yyyymm: str, header: list[str],
                 rows: list[list[str]]) -> dict:
    """Excel ファイルに yyyymm シートを追加/更新する（他シートは保持）。

    rows の 1 列目は "YYYY-MM-DD HH:MM" 形式の観測日時（昇順）であること。
    戻り値は検証結果の辞書。検証失敗時は例外を投げ、置き換えを行わない。
    """
    sheets_before: list[str] = []
    if os.path.exists(path):
        wb_old = load_workbook(path, read_only=True)
        sheets_before = list(wb_old.sheetnames)
        wb_old.close()

    backup_path: Optional[str] = None
    if os.path.exists(path):
        stamp = datetime.now().strftime("%Y%m%d%H%M%S")
        backup_path = f"{path}.backup-{stamp}.xlsx"
        shutil.copy2(path, backup_path)

    if os.path.exists(path):
        wb = load_workbook(path)
    else:
        wb = Workbook()
        # 新規作成時: openpyxl が自動生成する空シートを除去し、シート構成を yyyymm のみにする
        if wb.active is not None and wb.active.title != yyyymm:
            wb.remove(wb.active)

    # 該当月シートのみを入れ替え（別月シートには触れない）
    if yyyymm in wb.sheetnames:
        del wb[yyyymm]
    ws = wb.create_sheet(title=yyyymm)

    ws.append(header)
    for row in rows:
        values: list = []
        for i, v in enumerate(row):
            if i == 0 and v:
                try:
                    values.append(datetime.strptime(v, "%Y-%m-%d %H:%M"))
                except ValueError:
                    values.append(v)
            else:
                s = (v or "").strip()
                if s == "":
                    values.append(None)
                else:
                    try:
                        values.append(float(s))
                    except ValueError:
                        values.append(s)
        ws.append(values)
    # 日時列の表示形式 + 先頭行固定
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for r in range(2, ws.max_row + 1):
        ws.cell(row=r, column=1).number_format = "yyyy-mm-dd hh:mm"
    ws.freeze_panes = "A2"
    for col_idx in range(1, ws.max_column + 1):
        ws.column_dimensions[get_column_letter(col_idx)].width = 18

    tmp_path = path + ".tmp.xlsx"  # openpyxl は .xlsx 拡張子でのみ保存可
    wb.save(tmp_path)

    # --- 検証: 再読込して、別月シートの保持と新規シートの中身を確認してから置き換える ---
    wb_v = load_workbook(tmp_path, read_only=True)
    try:
        sheets_after = list(wb_v.sheetnames)
        if yyyymm not in sheets_after:
            raise RuntimeError(f"検証失敗: 新しいシート {yyyymm} が存在しません")
        lost = [s for s in sheets_before if s != yyyymm and s not in sheets_after]
        if lost:
            raise RuntimeError(f"検証失敗: 既存シートが失われました {lost}")
        ws_v = wb_v[yyyymm]
        if ws_v.max_row != len(rows) + 1:
            raise RuntimeError(f"検証失敗: 行数不一致 expected={len(rows) + 1} actual={ws_v.max_row}")
        if header and ws_v.cell(row=1, column=1).value != header[0]:
            raise RuntimeError("検証失敗: ヘッダ不一致")
    finally:
        wb_v.close()

    os.replace(tmp_path, path)
    return {
        "sheets_before": sheets_before,
        "sheets_after": sheets_after if os.path.exists(path) else sheets_after,
        "backup": backup_path,
        "rows": len(rows),
        "sheet": yyyymm,
    }
