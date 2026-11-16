"""Check native-owner API credentials with the original SDK, without YAML or token caches."""
from datetime import datetime, timezone
import importlib
import os
from pathlib import Path
import sys


def token_sdk():
    scripts = str(Path(__file__).with_name("vendor") / "skills/skill-wechat-publisher/scripts")
    sys.path.insert(0, scripts)
    try:
        return importlib.import_module("wechat_token")
    finally:
        sys.path.remove(scripts)


def execute(paths, request):
    if request != {"operation": "accounts.wechat.check"}:
        raise ValueError("Unknown WeChat account operation")
    app_id = os.environ.get("WECHAT_APP_ID", "").strip()
    app_secret = os.environ.get("WECHAT_APP_SECRET", "").strip()
    configured = bool(app_id and app_secret)
    status, message = "not_configured", "请先保存 AppID 和 AppSecret · Save AppID and AppSecret first"
    if configured:
        try:
            sdk = token_sdk()
        except ImportError:
            status, message = "unverifiable", "缺少公众号 SDK 依赖 · WeChat SDK dependencies unavailable"
        else:
            try:
                token = sdk._fetch_token_with_retry(app_id, app_secret, account_key="studio", retries=0)
                if not isinstance(token.get("access_token"), str) or not token["access_token"].strip():
                    raise ValueError("Empty access token")
                status, message = "verified", "API 凭证检查通过 · API credentials verified"
            except Exception:
                # Provider exceptions can contain the secret-bearing request URL.
                status, message = "failed", "连接检查失败，请检查凭证、IP 白名单与网络 · Check credentials, IP allowlist and network"
    return {"kind": "wechat_connection", "platform": "wechat-oa", "configured": configured,
            "status": status, "message": message, "checkedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")}
