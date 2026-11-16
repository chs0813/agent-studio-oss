"""Original schedule/idea CRUD and calendar summaries under the content writer lock."""
import asyncio
import contextlib
import io
import json
import re
import time
import uuid
from datetime import date
from pathlib import Path
from types import SimpleNamespace

from content_paths import atomic_json, inside, page, read_json
from vendor import calendar_ops, planning_routes

SCHEDULE_FIELDS = {"title": "", "date": "", "platform": "", "time": "", "status": "idea",
                   "note": "", "kind": "content", "url": "", "source": "manual",
                   "event_type": "", "end_date": ""}
IDEA_FIELDS = {"title": "", "note": "", "source": "", "status": "pending"}


def path(paths, category):
    if category not in {"schedule", "ideas"}:
        raise ValueError("Unknown planning category")
    return inside(paths.workspace, paths.workspace / "outputs" / f"_{category}.json")


def validate_rows(items, category):
    if not isinstance(items, list):
        raise ValueError("Planning data must be an array; original data was preserved")
    seen = set()
    fields = SCHEDULE_FIELDS if category == "schedule" else IDEA_FIELDS
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"] or len(item["id"]) > 128:
            raise ValueError("Planning entry requires its original string ID")
        if item["id"] in seen:
            raise ValueError("Duplicate planning ID; original data was preserved")
        seen.add(item["id"])
        if any(not isinstance(item.get(key, default), str) for key, default in fields.items()):
            raise ValueError("Invalid planning field; original data was preserved")
        if "title" not in item or (category == "schedule" and "date" not in item):
            raise ValueError("Planning entry is missing title or date")
        if category == "ideas" and (not isinstance(item.get("created", 0), (int, float)) or isinstance(item.get("created"), bool)):
            raise ValueError("Invalid idea creation timestamp")
    return items


def read(paths, category):
    return validate_rows(read_json(path(paths, category), []), category)


def write(paths, category, items):
    atomic_json(path(paths, category), validate_rows(items, category))


def get(paths, category, identifier):
    return next((item for item in read(paths, category) if item["id"] == identifier), None)


CHECKS_CATEGORIES = {"schedule", "ideas"}
CHECKS_VERDICTS = {"ok", "attention"}


def checks_path(paths):
    return inside(paths.workspace, paths.workspace / "outputs" / "_publish_checks.json")


def validate_check_rows(items):
    if not isinstance(items, list):
        raise ValueError("Publish checks must be an array; original data was preserved")
    seen = set()
    for item in items:
        if (
            not isinstance(item, dict)
            or not isinstance(item.get("id"), str)
            or not item["id"]
            or len(item["id"]) > 128
        ):
            raise ValueError("Publish check requires its original string ID")
        if item["id"] in seen:
            raise ValueError("Duplicate publish check ID; original data was preserved")
        seen.add(item["id"])
        if item.get("category") not in CHECKS_CATEGORIES or not isinstance(item.get("entryId"), str):
            raise ValueError("Publish check requires a known category and entry ID")
        if not isinstance(item.get("title"), str) or item.get("verdict") not in CHECKS_VERDICTS:
            raise ValueError("Invalid publish check verdict; original data was preserved")
        created = item.get("created")
        if not isinstance(created, (int, float)) or isinstance(created, bool):
            raise ValueError("Invalid publish check timestamp")
        if (
            not isinstance(item.get("items"), list)
            or any(
                not isinstance(rule, dict)
                or not isinstance(rule.get("key"), str)
                or not isinstance(rule.get("ok"), bool)
                or not isinstance(rule.get("detail"), str)
                for rule in item["items"]
            )
        ):
            raise ValueError("Invalid publish check items; original data was preserved")
    return items


def read_checks(paths):
    return validate_check_rows(read_json(checks_path(paths), []))


def write_checks(paths, items):
    atomic_json(checks_path(paths), validate_check_rows(items))


def valid_calendar_date(value):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def check_rules(category, item):
    rules = []

    def rule(key, ok, detail):
        rules.append({"key": key, "ok": bool(ok), "detail": detail})

    rule("title", bool(item.get("title", "").strip()), item.get("title", "").strip() or "缺少标题 · Missing title")
    if category == "schedule":
        rule("date", valid_calendar_date(item.get("date", "")), "有效日期 YYYY-MM-DD · Valid calendar date")
        is_content = item.get("kind", "content") != "event"
        if is_content:
            rule("platform", bool(item.get("platform", "").strip()), item.get("platform", "").strip() or "缺少发布平台 · Missing platform")
        rule("note_or_url", bool(item.get("note", "").strip() or item.get("url", "").strip()), "备注或发布链接其一 · Note or URL required")
        if item.get("status") == "published":
            rule("published_url", bool(item.get("url", "").strip()), "已发状态需链接 · Published entry needs URL")
    else:
        rule("source", bool(item.get("source", "").strip()), item.get("source", "").strip() or "缺少来源 · Missing source")
    return rules


def run_check(paths, category, identifier):
    item = get(paths, category, identifier)
    if item is None:
        raise ValueError("Planning entry does not exist")
    items = check_rules(category, item)
    verdict = "ok" if all(rule["ok"] for rule in items) else "attention"
    record = {
        "id": uuid.uuid4().hex[:12],
        "category": category,
        "entryId": identifier,
        "title": item.get("title", ""),
        "verdict": verdict,
        "items": items,
        "created": int(time.time()),
    }
    records = read_checks(paths)
    records.append(record)
    write_checks(paths, records)
    return record


def fields(request, category):
    defaults = SCHEDULE_FIELDS if category == "schedule" else IDEA_FIELDS
    value = {key: request.get(key, default) for key, default in defaults.items()}
    if any(not isinstance(item, str) for item in value.values()):
        raise ValueError("Planning fields must be strings")
    return SimpleNamespace(**value)


def calendar_call(function, **arguments):
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        function(SimpleNamespace(**arguments))
    return json.loads(output.getvalue())


def context(paths, days, gap=7):
    # Validate before the original script's tolerant load, so corrupt data is not hidden.
    read(paths, "schedule")
    return calendar_call(calendar_ops.cmd_context, data=str(path(paths, "schedule")), days=days, gap=gap)


def prepare(paths, request):
    item = get(paths, "ideas", request["id"])
    if item is None:
        raise ValueError("Idea does not exist")
    profile = request.get("profile") or paths.selected()
    return prepare_topic(paths, item, item["id"], profile)


def prepare_topic(paths, item, identifier, profile):
    from content_profiles import execute as profiles
    parts = ["请依据以下选题、来源和日历规划制作内容。保留事实与来源，不编造研究或发布回执。",
             "## 选题\n" + json.dumps(item, ensure_ascii=False),
             "## 日历规划\n" + json.dumps(context(paths, 14), ensure_ascii=False)]
    if profile:
        parts.append("## 创作者画像\n" + profiles(paths, {"operation": "profiles.context", "name": profile})["content"])
    return {"kind": "planning_task", "id": identifier, "profile": profile, "prompt": "\n\n".join(parts)}


def execute(paths, request):
    if request['operation'] in {'schedule.seedHolidays', 'schedule.importEvents', 'schedule.upcoming', 'schedule.recordPublish'}:
        from content_calendar_events import execute as calendar_execute
        return calendar_execute(paths, request, read, write, calendar_call, valid_calendar_date)
    category, action = request["operation"].split(".", 1)
    if category not in {"schedule", "ideas"}:
        raise ValueError("Unknown planning operation")
    if action == "prepare" and category == "ideas":
        return prepare(paths, request)
    if action == "context" and category == "schedule":
        days = request.get("days", 14)
        if not isinstance(days, int) or isinstance(days, bool):
            raise ValueError("Calendar context days must be an integer")
        days = max(1, min(days, 90))
        gap = request.get('gap', 7)
        if not isinstance(gap, int) or isinstance(gap, bool) or not 1 <= gap <= 365:
            raise ValueError('Calendar gap threshold must be 1–365 days')
        return {"kind": "planning_context", "summary": context(paths, days, gap),
                "ideas": page([item for item in read(paths, "ideas") if item.get("status", "pending") != "done"], 0)}
    if action == "list":
        items = read(paths, category)
        if category == "schedule":
            items = calendar_call(calendar_ops.cmd_list, data=str(path(paths, category)),
                                  kind=request.get("itemKind"), platform=request.get("platform"),
                                  since=request.get("since"), until=request.get("until"))["items"]
        if request.get("status"):
            items = [item for item in items if item.get("status", "pending" if category == "ideas" else "idea") == request["status"]]
        return {"kind": "planning_items", "category": category, **page(items, request.get("offset", 0))}
    if action == "get":
        item = get(paths, category, request["id"])
        if item is None:
            raise ValueError("Planning entry does not exist")
        return {"kind": "planning_item", "category": category, "entry": item}
    if action == "check":
        item_id = request.get("id")
        if not isinstance(item_id, str) or not item_id:
            raise ValueError("Publish check requires an entry ID")
        record = run_check(paths, category, item_id)
        return {"kind": "publish_check", "category": category, "entryId": item_id,
                "title": record["title"], "verdict": record["verdict"], "items": record["items"],
                "created": record["created"]}
    if action == "checks":
        records = read_checks(paths)
        filter_category = request.get("filterCategory")
        if filter_category is not None:
            if filter_category not in CHECKS_CATEGORIES:
                raise ValueError("Unknown publish check category filter")
            records = [record for record in records if record["category"] == filter_category]
        offset = request.get("offset", 0)
        if not isinstance(offset, int) or isinstance(offset, bool) or offset < 0:
            raise ValueError("Publish check offset must be a non-negative integer")
        return {"kind": "publish_checks", "category": category, **page(records, offset)}
    routes = planning_routes.operations(lambda: read(paths, "schedule"), lambda items: write(paths, "schedule", items),
                                       lambda: read(paths, "ideas"), lambda items: write(paths, "ideas", items))
    if action == "create":
        value = asyncio.run(routes[f"{category}.create"](fields(request, category)))
    elif action == "update":
        value = asyncio.run(routes[f"{category}.update"](request["id"], fields(request, category)))
    elif action == "delete":
        value = asyncio.run(routes[f"{category}.delete"](request["id"]))
        return {"kind": "planning_deleted", "category": category, "id": value["deleted"]}
    else:
        raise ValueError("Unknown planning operation")
    return {"kind": "planning_item", "category": category, "entry": value}
