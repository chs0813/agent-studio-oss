"""Shared RSS business entry for workshop and Workflow callers."""
import hashlib
import json
import time

import content_planning
from content_paths import atomic_json, publish_text, digest, inside, read_json
from content_rss_sources import DEFAULTS, digest as collect_digest, http_url, settings


def file(paths, name):
    return inside(paths.workspace, paths.root / ("rss-" + name + ".json"))


def configuration(paths):
    return settings(read_json(file(paths, "settings"), DEFAULTS.copy()))


def identifier(item):
    return hashlib.sha256(json.dumps({key: item[key] for key in
        ("title", "link", "summary", "published", "sourceUrl")}, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:32]


def snapshot(paths):
    value = read_json(file(paths, "latest"), None)
    if value is None:
        return {"kind": "rss_digest", "updated": None, "settings": configuration(paths),
                "count": 0, "items": [], "sources": [], "markdown": "", "json": ""}
    if not isinstance(value, dict) or value.get("kind") != "rss_digest" or not isinstance(value.get("items"), list):
        raise ValueError("Invalid RSS digest; existing data was preserved")
    if set(value) != {"kind", "updated", "settings", "count", "items", "sources", "markdown", "json"} or not isinstance(value.get("sources"), list):
        raise ValueError("Invalid RSS digest; existing data was preserved")
    settings(value["settings"])
    if not timestamp(value["updated"]) or value["count"] != len(value["items"]) or not all(isinstance(value[key], str) for key in ("markdown", "json")):
        raise ValueError("Invalid RSS digest metadata; existing data was preserved")
    for source in value["sources"]:
        if not isinstance(source, dict) or not all(isinstance(source.get(key), str) for key in ("url", "resolvedUrl", "title", "error")) or not timestamp(source.get("fetchedAt")):
            raise ValueError("Invalid RSS source; existing data was preserved")
        http_url(source["url"])
        if source["resolvedUrl"]:
            http_url(source["resolvedUrl"])
    for item in value["items"]:
        if not isinstance(item, dict) or any(not isinstance(item.get(key), str) for key in
            ("title", "link", "summary", "published", "sourceUrl", "resolvedUrl", "feed", "_dt", "id")) or not timestamp(item.get("fetchedAt")) or item["id"] != identifier(item):
            raise ValueError("Invalid RSS item; existing data was preserved")
        http_url(item["sourceUrl"])
        http_url(item["resolvedUrl"])
    return value


def timestamp(value):
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 9007199254740991


def selected(paths, request):
    item = next((item for item in snapshot(paths)["items"] if item["id"] == request.get("id")), None)
    if item is None:
        raise ValueError("RSS item changed or is unavailable; refresh before selecting")
    return item


def execute(paths, request):
    operation = request["operation"]
    if operation == "rss.settings":
        return {"kind": "rss_settings", "settings": configuration(paths)}
    if operation == "rss.configure":
        value = settings({key: request.get(key, default) for key, default in DEFAULTS.items()})
        if value["feedFile"]:
            paths.workspace_file(value["feedFile"])
        atomic_json(file(paths, "settings"), value)
        return {"kind": "rss_settings", "settings": value}
    if operation == "rss.latest":
        return snapshot(paths)
    if operation == "rss.fetch":
        value = settings({**configuration(paths), **{key: request[key] for key in DEFAULTS if key in request}})
        result = collect_digest(paths, value)
        for item in result["items"]:
            item["id"] = identifier(item)
        atomic_json(file(paths, "latest"), result)
        return result
    if operation == "rss.export":
        value = snapshot(paths)
        format = request.get("format", "md")
        if value["updated"] is None or format not in {"md", "json"}:
            raise ValueError("Collect a digest before exporting as Markdown or JSON")
        output = inside(paths.workspace, paths.workspace / (request.get("outputPath") or f"outputs/资讯简报/digest-{time.time_ns()}.{format}"))
        if output.is_relative_to(paths.root) or output.exists() or output.suffix.lower() != "." + format:
            raise ValueError("Export requires a new workspace path with the selected extension")
        publish_text(output, value["markdown" if format == "md" else "json"])
        return {"kind": "rss_export", "path": str(output.relative_to(paths.workspace)),
                "byteLength": output.stat().st_size, "sha256": "sha256:" + digest(output)}
    item = selected(paths, request)
    if operation == "rss.get":
        return {"kind": "rss_item", "entry": item}
    if operation == "rss.prepare":
        return content_planning.prepare_topic(paths, item, "rss-" + item["id"], request.get("profile") or paths.selected())
    if operation == "rss.saveIdea":
        source = item["link"] or item["sourceUrl"]
        existing = next((idea for idea in content_planning.read(paths, "ideas")
                         if idea["title"] == item["title"] and idea.get("source") == source), None)
        if existing:
            return {"kind": "planning_item", "category": "ideas", "entry": existing}
        note = f"{item['summary']}\n订阅：{item['feed']}\n订阅来源：{item['sourceUrl']}\n原发布时间：{item['published']}\n采集时间（Unix）：{item['fetchedAt']}\n资讯仅为来源摘要，未验证全文。"
        return content_planning.execute(paths, {"operation": "ideas.create", "title": item["title"],
                                               "note": note, "source": source, "status": "pending"})
    raise ValueError("Unknown RSS operation")
