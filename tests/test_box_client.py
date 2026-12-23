# -*- coding: utf-8 -*-
"""Box クライアントのオフラインテスト（実 Box への接続は行わない・モック検証）。"""
import hashlib
import json
from unittest import mock

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from box_client import BoxClient, BoxError


def _rsa_pem() -> str:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return key.private_bytes(serialization.Encoding.PEM,
                             serialization.PrivateFormat.PKCS8,
                             serialization.NoEncryption()).decode()


def make_client() -> BoxClient:
    return BoxClient(client_id="cid", client_secret="csecret", enterprise_id="12345",
                     private_key=_rsa_pem())


class FakeResponse:
    def __init__(self, status_code=200, body=None, content=b""):
        self.status_code = status_code
        self._body = body if body is not None else {}
        self.content = content
        self.text = json.dumps(self._body)

    def json(self):
        return self._body


def test_private_key_escaped_newline_normalized():
    c = BoxClient(client_id="c", client_secret="s", enterprise_id="1",
                  private_key="-----BEGIN RSA PRIVATE KEY-----\\nAAA\\n-----END RSA PRIVATE KEY-----\\n")
    assert "\n" in c.private_key and "\\n" not in c.private_key


def test_token_failure_raises_without_leaking_secret():
    c = make_client()
    with mock.patch.object(c._http, "post", return_value=FakeResponse(401, {"error": "invalid_client"})):
        with pytest.raises(BoxError) as exc:
            c.get_token()
    assert "401" in str(exc.value)
    # エラーメッセージにシークレットや鍵が含まれないこと
    assert "csecret" not in str(exc.value)


def test_signing_failure_does_not_leak_key():
    c = BoxClient(client_id="cid", client_secret="csecret", enterprise_id="1",
                  private_key="not-a-valid-key")
    with pytest.raises(BoxError) as exc:
        c.get_token()
    assert "csecret" not in str(exc.value)
    assert "not-a-valid-key" not in str(exc.value)


def test_ensure_folder_creates_missing_folders():
    c = make_client()
    calls = []

    def fake_request(method, url, **kw):
        calls.append((method, url))
        if url.endswith("/items"):
            return FakeResponse(200, {"entries": [], "total_count": 0})
        if method == "POST" and url.endswith("/folders"):
            name = kw["json"]["name"]
            return FakeResponse(201, {"id": f"f_{name}"})
        return FakeResponse(200, {"entries": [], "total_count": 0})

    with mock.patch.object(c, "_request", side_effect=fake_request):
        fid = c.ensure_folder("0", ["木沢南棟", "Original CSV", "202611"])
    assert fid == "f_202611"
    posts = [x for x in calls if x[0] == "POST"]
    assert len(posts) == 3  # 3 階層分を作成（既存フォルダは作り直さない）


def test_upload_verifies_sha1_and_size():
    c = make_client()
    data = b"csv,data\n1,2\n"
    sha1 = hashlib.sha1(data).hexdigest()

    with mock.patch.object(c, "find_file", return_value=None), \
         mock.patch.object(c, "_request") as req:
        req.side_effect = lambda method, url, **kw: (
            FakeResponse(201, {"entries": [{"id": "file1"}]})
            if (method == "POST" and url.endswith("/files/content"))
            else FakeResponse(200, {"name": "a.csv", "size": len(data), "sha1": sha1})
        )
        result = c.upload_file("fld", "a.csv", data)
    assert result["verified"] is True
    assert result["sha1"] == sha1


def test_upload_fails_on_checksum_mismatch():
    c = make_client()
    data = b"csv,data\n1,2\n"
    with mock.patch.object(c, "find_file", return_value=None), \
         mock.patch.object(c, "_request") as req:
        req.side_effect = lambda method, url, **kw: (
            FakeResponse(201, {"entries": [{"id": "file1"}]})
            if method == "POST"
            else FakeResponse(200, {"name": "a.csv", "size": 999, "sha1": "deadbeef"})
        )
        with pytest.raises(BoxError):
            c.upload_file("fld", "a.csv", data)


def test_identical_file_skips_reupload():
    c = make_client()
    data = b"same\n"
    sha1 = hashlib.sha1(data).hexdigest()
    with mock.patch.object(c, "find_file", return_value={"type": "file", "id": "f1", "name": "a.csv", "sha1": sha1}):
        result = c.upload_file("fld", "a.csv", data)
    assert result["skipped"] is True


def test_conflicting_name_gets_suffix_not_overwrite():
    c = make_client()
    data = b"new content\n"
    sha1 = hashlib.sha1(data).hexdigest()
    # 1回目: 既存 a.csv（内容不同）→ 別名候補 a(1).csv を確認（同じ既存名は別名候補に引っかからない表現のため
    # ここでは既存 a.csv が 2 回、a(1).csv は存在しない、という実在状況を模擬）
    with mock.patch.object(c, "find_file",
                           side_effect=[{"id": "old", "sha1": "different"},
                                        {"id": "old", "sha1": "different"},
                                        None]), \
         mock.patch.object(c, "_request") as req:
        req.side_effect = lambda method, url, **kw: (
            FakeResponse(201, {"entries": [{"id": "n1"}]})
            if method == "POST"
            else FakeResponse(200, {"name": "a(1).csv", "size": len(data), "sha1": sha1})
        )
        result = c.upload_file("fld", "a.csv", data)
    assert result["name"] == "a(1).csv"
