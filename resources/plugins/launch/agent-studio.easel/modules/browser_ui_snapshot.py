"""Validate an explicit browser UI archive; it never grants execution or login authority."""
import math
from datetime import datetime

from content_paths import read_json

FILENAME = "easel-browser-ui.json"
PLATFORMS = {"xiaohongshu", "douyin", "kuaishou", "weixin-channels", "zhihu", "bilibili", "wechat-oa"}
SESSION_KEYS = {"easel_sessions", "easel-sessions", "postcraft_sessions"}
ACTIVE_KEYS = {"easel_active_session", "postcraft_active_session"}
DRAFT_KEYS = {"easel_publish_draft", "postcraft_publish_draft"}


def require(condition):
    if not condition:
        raise ValueError("Invalid browser UI snapshot; preserve the original data")


def obj(value, keys, required=()):
    require(isinstance(value, dict) and not value.keys() - set(keys) and set(required) <= value.keys())


def text(value):
    require(isinstance(value, str))


def number(value):
    require(type(value) in (int, float) and math.isfinite(value))


def nullable_number(value):
    if value is not None:
        number(value)


def boolean(value):
    require(type(value) is bool)


def optional(value, key, check):
    if key in value:
        check(value[key])


def array(value, check):
    require(isinstance(value, list))
    for entry in value:
        check(entry)


def platform(value):
    require(isinstance(value, str) and value in PLATFORMS)


def attachment(value):
    obj(value, {"id", "name", "path"}, {"id", "name", "path"})
    for field in value.values():
        text(field)


def message(value):
    obj(value, {"role", "content", "agentContent", "attachments", "thinking", "activity"}, {"role", "content"})
    require(value["role"] in ("user", "assistant"))
    text(value["content"])
    for key in ("agentContent", "thinking", "activity"):
        optional(value, key, text)
    optional(value, "attachments", lambda items: array(items, attachment))


def session(value):
    obj(value, {"id", "title", "messages", "persona", "created", "archived"}, {"id", "title", "messages", "created"})
    text(value["id"])
    text(value["title"])
    number(value["created"])
    array(value["messages"], message)
    optional(value, "persona", text)
    optional(value, "archived", boolean)


def draft(value):
    obj(value, {"title", "body", "tags", "platforms", "overrides"})
    for key in ("title", "body", "tags"):
        optional(value, key, text)
    if "platforms" in value:
        array(value["platforms"], platform)
        require(len(set(value["platforms"])) == len(value["platforms"]))
    if "overrides" in value:
        obj(value["overrides"], PLATFORMS)
        for field in value["overrides"].values():
            text(field)


def metric(value):
    obj(value, {"label", "value", "vs"}, {"label", "value"})
    for field in value.values():
        text(field)


def note(value):
    obj(value, {"title", "url", "cover", "stat"}, {"title", "url"})
    for field in value.values():
        text(field)


def growth(value):
    obj(value, {"last", "day", "week", "month", "year"})
    for change in value.values():
        if change is not None:
            obj(change, {"followers", "likes", "posts", "since_days"})
            for field in change.values():
                nullable_number(field)


def observation(value):
    if value in ("loading", "error"):
        return
    obj(value, {"platform", "name", "nickname", "loggedIn", "followers", "likes", "following", "posts", "metrics", "notes", "growth", "fetched_at"})
    for key in ("name", "nickname"):
        optional(value, key, text)
    optional(value, "platform", platform)
    optional(value, "loggedIn", boolean)
    for key in ("followers", "likes", "following", "posts", "fetched_at"):
        optional(value, key, nullable_number)
    optional(value, "metrics", lambda items: array(items, metric))
    optional(value, "notes", lambda items: array(items, note))
    optional(value, "growth", growth)


def validate_file(path):
    require(path.stat().st_size <= 16 * 1024 * 1024)
    value = read_json(path, None)
    validate(value)


def validate(value):
    obj(value, {"format", "version", "exportedAt", "storage", "tabSession"}, {"format", "version", "exportedAt", "storage"})
    require(value["format"] == "easel-browser-ui" and type(value["version"]) is int and value["version"] == 1)
    text(value["exportedAt"])
    datetime.fromisoformat(value["exportedAt"].replace("Z", "+00:00"))
    optional(value, "tabSession", text)
    storage = value["storage"]
    obj(storage, SESSION_KEYS | ACTIVE_KEYS | DRAFT_KEYS | {"easel_analytics"})
    for key in SESSION_KEYS:
        optional(storage, key, lambda items: array(items, session))
    for key in ACTIVE_KEYS:
        optional(storage, key, text)
    for key in DRAFT_KEYS:
        optional(storage, key, draft)
    if "easel_analytics" in storage:
        obj(storage["easel_analytics"], PLATFORMS)
        for value in storage["easel_analytics"].values():
            observation(value)
