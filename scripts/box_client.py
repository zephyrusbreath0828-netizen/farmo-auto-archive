# -*- coding: utf-8 -*-
"""Farmo Auto Archive — Box REST クライアント（依存最小・SDK 不使用）.

Box OAuth 2.0（JWT 認証 / Service Account）で動作する。無人実行（cron）では
Authorization Code のリフレッシュトークン運用は困難なため、Box 公式が
自動化向けに案内している JWT Grant を採用している（docs/setup-box.md 参照）。

設計方針:
- 認証情報（秘密鍵・シークレット）をログに出力しない
- アップロード成功判定は API 応答だけでなく、GET files/{id} による
  名前・サイズ・sha1 の突合で確認する
- 既存ファイルを削除・上書きしない（同名衝突は別名にする）
"""
from __future__ import annotations

import io
import time
import uuid
from typing import Any, Optional

import jwt as pyjwt
import requests

TOKEN_URL = "https://api.box.com/oauth2/token"
API_BASE = "https://api.box.com/2.0"
UPLOAD_URL = "https://upload.box.com/api/2.0"


class BoxError(RuntimeError):
    pass


class BoxClient:
    def __init__(self, client_id: str, client_secret: str, enterprise_id: str,
                 private_key: str, private_key_passphrase: str = "",
                 box_sub_type: str = "enterprise") -> None:
        self.client_id = client_id
        self.client_secret = client_secret
        self.enterprise_id = enterprise_id
        # GitHub Secrets / Vercel 環境変数では改行が "\n" 表記になることがあるため両対応
        self.private_key = private_key.replace("\\n", "\n") if "\\n" in private_key else private_key
        self.passphrase = private_key_passphrase or None
        self.box_sub_type = box_sub_type
        self._token: Optional[str] = None
        self._token_exp = 0.0
        self._http = requests.Session()

    # ------------------------------------------------------------------
    # 認証
    # ------------------------------------------------------------------
    def get_token(self) -> str:
        if self._token and time.time() < self._token_exp - 60:
            return self._token
        now = int(time.time())
        claims = {
            "iss": self.client_id,
            "sub": self.enterprise_id,
            "aud": "https://api.box.com/oauth2/token",
            "box_sub_type": self.box_sub_type,
            "jti": uuid.uuid4().hex,
            "exp": now + 45,
            "iat": now,
        }
        try:
            assertion = pyjwt.encode(claims, self.private_key, algorithm="RS256")
        except Exception as exc:  # 秘密鍵の形式不備など（内容は出力しない）
            raise BoxError(f"JWT 署名に失敗しました（秘密鍵の形式を確認してください）: {type(exc).__name__}") from exc
        resp = self._http.post(TOKEN_URL, data={
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
            "assertion": assertion,
            "client_id": self.client_id,
            "client_secret": self.client_secret,
        }, timeout=30)
        if resp.status_code != 200:
            raise BoxError(f"Box トークン取得に失敗しました (HTTP {resp.status_code})")
        body = resp.json()
        self._token = body["access_token"]
        self._token_exp = now + int(body.get("expires_in", 3600))
        return self._token

    def _headers(self) -> dict:
        return {"Authorization": f"Bearer {self.get_token()}"}

    def _request(self, method: str, url: str, retries: int = 3, **kwargs) -> requests.Response:
        last_exc: Optional[Exception] = None
        for attempt in range(retries):
            try:
                resp = self._http.request(method, url, timeout=60,
                                          headers={**self._headers(), **kwargs.pop("headers", {})}, **kwargs)
                if resp.status_code in (429, 500, 502, 503, 504):
                    time.sleep(2 ** attempt)
                    continue
                return resp
            except requests.RequestException as exc:
                last_exc = exc
                time.sleep(2 ** attempt)
        if last_exc:
            raise BoxError(f"Box 通信が {retries} 回失敗しました: {type(last_exc).__name__}")
        raise BoxError("Box 通信に失敗しました")

    # ------------------------------------------------------------------
    # フォルダ操作
    # ------------------------------------------------------------------
    def folder_info(self, folder_id: str) -> dict:
        resp = self._request("GET", f"{API_BASE}/folders/{folder_id}")
        if resp.status_code != 200:
            raise BoxError(f"フォルダ取得に失敗 (HTTP {resp.status_code}, folder={folder_id})")
        return resp.json()

    def list_items(self, folder_id: str) -> list[dict]:
        items: list[dict] = []
        offset = 0
        while True:
            resp = self._request("GET", f"{API_BASE}/folders/{folder_id}/items",
                                 params={"fields": "name,size,sha1,type,id", "limit": 200, "offset": offset})
            if resp.status_code != 200:
                raise BoxError(f"フォルダ一覧取得に失敗 (HTTP {resp.status_code})")
            body = resp.json()
            entries = body.get("entries", [])
            items.extend(entries)
            total = body.get("total_count", len(items))
            offset += len(entries)
            if offset >= total or not entries:
                break
        return items

    def ensure_folder(self, root_id: str, parts: list[str]) -> str:
        """root から parts のパスを辿り、無ければ作成してフォルダ ID を返す。"""
        current = root_id
        for part in parts:
            found = None
            for item in self.list_items(current):
                if item.get("type") == "folder" and item.get("name") == part:
                    found = item["id"]
                    break
            if not found:
                resp = self._request("POST", f"{API_BASE}/folders",
                                     json={"name": part, "parent": {"id": current}})
                if resp.status_code not in (200, 201):
                    raise BoxError(f"フォルダ作成に失敗 ({part}, HTTP {resp.status_code})")
                found = resp.json()["id"]
            current = found
        return current

    # ------------------------------------------------------------------
    # ファイル操作
    # ------------------------------------------------------------------
    def find_file(self, folder_id: str, name: str) -> Optional[dict]:
        for item in self.list_items(folder_id):
            if item.get("type") == "file" and item.get("name") == name:
                return item
        return None

    def upload_file(self, folder_id: str, name: str, data: bytes) -> dict:
        """ファイルをアップロードし、存在・sha1・サイズを検証してから結果を返す。

        同名ファイルが既にあり内容が同一なら再アップロードしない（重複保存防止）。
        同名で内容が異なる場合は上書きせず別名（name.1, name.2, ...）で保存する。
        """
        import hashlib
        existing = self.find_file(folder_id, name)
        local_sha1 = hashlib.sha1(data).hexdigest()
        if existing and existing.get("sha1") == local_sha1:
            return {"skipped": True, "reason": "identical-file-exists", "file_id": existing["id"],
                    "sha1": local_sha1, "name": name, "size": len(data)}
        target_name = name
        n = 1
        while self.find_file(folder_id, target_name):
            stem, dot, ext = name.rpartition(".")
            target_name = f"{stem}({n}).{ext}" if dot else f"{name}({n})"
            n += 1
        resp = self._request("POST", f"{UPLOAD_URL}/files/content",
                             files={"file": (target_name, io.BytesIO(data))},
                             data={"attributes": json_dumps({"name": target_name, "parent": {"id": folder_id}})})
        if resp.status_code not in (200, 201, 202):
            raise BoxError(f"アップロードに失敗 ({target_name}, HTTP {resp.status_code})")
        file_id = resp.json()["entries"][0]["id"]
        # --- 検証: API 応答だけでなく実体を取得して突合する ---
        info = self._request("GET", f"{API_BASE}/files/{file_id}",
                             params={"fields": "name,size,sha1"})
        if info.status_code != 200:
            raise BoxError(f"アップロード後の検証に失敗 ({target_name}, HTTP {info.status_code})")
        meta = info.json()
        if meta.get("sha1") != local_sha1 or int(meta.get("size", -1)) != len(data):
            raise BoxError(f"アップロード検証不一致 ({target_name}): sha1/size が一致しません")
        return {"skipped": False, "file_id": file_id, "name": target_name,
                "sha1": local_sha1, "size": len(data), "verified": True}

    def download_file(self, file_id: str) -> bytes:
        resp = self._request("GET", f"{API_BASE}/files/{file_id}/content")
        if resp.status_code != 200:
            raise BoxError(f"ダウンロードに失敗 (file={file_id}, HTTP {resp.status_code})")
        return resp.content


def json_dumps(obj: Any) -> str:
    import json
    return json.dumps(obj, ensure_ascii=False)
