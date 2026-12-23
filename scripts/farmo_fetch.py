# -*- coding: utf-8 -*-
"""Farmo Auto Archive — farmo クラウド CSV ダウンロード（Phase 3: 自動操作）.

*** 重要：このモジュールは未検証（UNVERIFIED）***

- farmo クラウドの実際の画面仕様（URL・セレクタ・CSVダウンロード手順）は未確認であり、
  この実装は「確認後に有効化する」ための骨格である。
- farmo の利用規約に違反する処理（CAPTCHA/多要素認証の回避、非公開 API の無断利用、
  アクセス制限の回避）は実装しない。ログインは人が入力した認証情報で普通の
  ブラウザ操作として行う。
- 自動操作が許可されていない場合はこのモジュールを使わず、手動 CSV 取り込み方式
  （scripts/manual_import.py + 管理画面のインポート機能）を利用すること。

セレクタは環境変数 FARMO_SELECTORS_JSON（JSON）で上書き可能にしてある
（画面仕様確認後に差し替える）。デフォルト値は仮置きであり、実在を保証しない。
"""
from __future__ import annotations

import json
import os
from datetime import date
from typing import Optional

from common import get_env, setup_logging

log = setup_logging()

# 仮置きセレクタ（未確認）。FARMO_SELECTORS_JSON で上書きする。
DEFAULT_SELECTORS = {
    "login_url": "https://farmo.cloud/login",
    "email_input": "input[type='email']",
    "password_input": "input[type='password']",
    "login_button": "button[type='submit']",
    "csv_download_page_url": "",       # 確認後に設定
    "house_select": "select[name='house']",
    "date_start_input": "input[name='date_start']",
    "date_end_input": "input[name='date_end']",
    "item_checkbox_css": "input[type='checkbox'][class*='item']",
    "download_button": "button:has-text('CSVダウンロード')",
}


def load_selectors() -> dict:
    raw = os.environ.get("FARMO_SELECTORS_JSON", "")
    if raw:
        try:
            user = json.loads(raw)
            selectors = {**DEFAULT_SELECTORS, **user}
            return selectors
        except json.JSONDecodeError:
            log.warning("FARMO_SELECTORS_JSON の JSON 解析に失敗したため既定値を使います")
    return dict(DEFAULT_SELECTORS)


def check_auto_fetch_allowed() -> tuple[bool, str]:
    """自動取得の利用可否（設定 + 検証済みフラグ）を返す。管理画面にも表示する。"""
    from common import DEFAULT_SETTINGS
    allowed = os.environ.get("FARMO_AUTO_FETCH_ENABLED", "").lower() in ("1", "true", "yes")
    verified = os.environ.get("FARMO_AUTO_FETCH_VERIFIED", "").lower() in ("1", "true", "yes")
    if not allowed:
        return False, "自動操作の許可が未確認のため無効（手動CSV取り込み方式を使用）"
    if not verified:
        return False, "実画面での動作検証が未完了のため無効"
    return True, "有効"


def fetch_month_csvs(house_id: str, chunks: list[tuple[date, date]],
                     out_dir: str) -> list[str]:
    """14日以下のチャンクごとに farmo から CSV をダウンロードする。

    戻り値は保存したローカル CSV パスのリスト。認証情報は環境変数
    FARMO_EMAIL / FARMO_PASSWORD のみから取得し、ログに出力しない。
    """
    allowed, reason = check_auto_fetch_allowed()
    if not allowed:
        raise RuntimeError(f"farmo 自動取得は無効です: {reason}")

    try:
        from playwright.sync_api import sync_playwright  # 遅延 import（process モードでは不要）
    except ImportError as exc:
        raise RuntimeError("playwright がインストールされていません（pip install playwright && playwright install chromium）") from exc

    email = get_env("FARMO_EMAIL")
    password = get_env("FARMO_PASSWORD")
    sel = load_selectors()
    os.makedirs(out_dir, exist_ok=True)
    saved: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(accept_downloads=True, locale="ja-JP")
        page = context.new_page()
        try:
            # --- ログイン（CAPTCHA や多要素認証が出た場合は続行せず明示的に失敗させる）---
            page.goto(sel["login_url"], wait_until="domcontentloaded")
            page.fill(sel["email_input"], email)
            page.fill(sel["password_input"], password)
            page.click(sel["login_button"])
            page.wait_for_load_state("domcontentloaded")
            # TODO(要確認): ログイン後の画面仕様・MFA/CAPTCHA の有無を確認した上で調整

            for start, end in chunks:
                if sel.get("csv_download_page_url"):
                    page.goto(sel["csv_download_page_url"], wait_until="domcontentloaded")
                page.select_option(sel["house_select"], house_id)
                page.fill(sel["date_start_input"], start.strftime("%Y-%m-%d"))
                page.fill(sel["date_end_input"], end.strftime("%Y-%m-%d"))
                # 取得可能な観測項目をすべて選択（画面に存在するチェックボックスのみ）
                for box in page.locator(sel["item_checkbox_css"]).all():
                    try:
                        if not box.is_checked():
                            box.check()
                    except Exception:
                        continue  # 選択できない項目は空欄扱い（推測補完しない）
                with page.expect_download() as dl_info:
                    page.click(sel["download_button"])
                download = dl_info.value
                fname = f"{house_id}_{start:%Y%m%d}_{end:%Y%m%d}.csv"
                dest = os.path.join(out_dir, fname)
                download.save_as(dest)
                saved.append(dest)
                log.info("CSV取得: house=%s %s〜%s -> %s", house_id, start, end, dest)
        finally:
            context.close()
            browser.close()
    return saved
