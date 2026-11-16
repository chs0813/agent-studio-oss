"""Original hot-list reads and provenance, shared by the workshop and Workflow CLI."""
import concurrent.futures
import hashlib
import json
import math
import time

import content_planning
from content_paths import atomic_json, inside, read_json
import urllib.error
from vendor.trends import TREND_LABELS, TREND_SOURCES, _http_get_json, _parse_hot

# Studio-owned source order on top of the extracted upstream table (kept untouched for sync):
# B站 first tries the source that carries heat values; 小红书 is listed so a failure is reported
# as unavailable with its reason instead of silently missing. 视频号 has no public hot list.
SOURCES = {
    **TREND_SOURCES,
    "bilibili": ("https://60s.viki.moe/v2/bili", "https://v2.xxapi.cn/api/bilibilihot"),
    "rednote": ("https://60s.viki.moe/v2/rednote", None),
}
LABELS = {**TREND_LABELS, "rednote": "小红书"}
RATE_LIMIT_RETRY_SECONDS = 2


def cache_path(paths):
    return inside(paths.workspace, paths.root / "trends-cache.json")


def checked_items(items):
    if not isinstance(items, list) or any(not isinstance(item, dict) or
        any(not isinstance(item.get(key), str) for key in ("title", "hot", "url")) for item in items):
        raise ValueError("Invalid hot-list data; original data was preserved")
    return items


def read_cache(paths):
    data = read_json(cache_path(paths), {})
    if not isinstance(data, dict):
        raise ValueError("Invalid hot-list cache; original data was preserved")
    for platform, item in data.items():
        if platform not in SOURCES or not isinstance(item, dict) or not isinstance(item.get("sourceUrl"), str) or item["sourceUrl"] not in SOURCES[platform]:
            raise ValueError("Invalid hot-list cache source; original data was preserved")
        fetched = item.get("fetchedAt")
        if not isinstance(fetched, (int, float)) or isinstance(fetched, bool) or not math.isfinite(fetched) or fetched < 0:
            raise ValueError("Invalid hot-list cache timestamp")
        checked_items(item.get("items"))
    return data


def _get_with_retry(url):
    try:
        return _http_get_json(url)
    except urllib.error.HTTPError as error:
        if error.code != 429:
            raise
        # A rate-limited public source usually answers again after a short pause.
        time.sleep(RATE_LIMIT_RETRY_SECONDS)
        return _http_get_json(url)


def fetch(platform):
    errors, heatless = [], None
    for url in SOURCES[platform]:
        if not url:
            continue
        try:
            items = checked_items(_parse_hot(_get_with_retry(url)))
            if not items:
                errors.append({"sourceUrl": url, "message": "Source returned no hot-list items"})
                continue
            result = {"sourceUrl": url, "fetchedAt": int(time.time()), "items": items}
            if any(item["hot"] for item in items):
                return result, errors
            # Titles without heat values are kept only if no source has them.
            heatless = heatless or result
            errors.append({"sourceUrl": url, "message": "Source returned no heat values"})
        except Exception as error:
            errors.append({"sourceUrl": url, "message": str(error)})
    return heatless, errors


def listing(paths, request):
    platforms = request.get("platforms", "weibo,douyin,zhihu")
    limit = request.get("limit", 12)
    if not isinstance(platforms, str) or not isinstance(limit, int) or isinstance(limit, bool):
        raise ValueError("Hot-list platforms must be CSV and limit an integer")
    platforms = [p.strip() for p in platforms.split(",") if p.strip() in SOURCES]
    now, cache = time.time(), read_cache(paths)
    pending = list(dict.fromkeys(p for p in platforms if p not in cache or now - cache[p]["fetchedAt"] >= 300))
    updates = {}
    if pending:
        # Six original platform groups, each retaining its primary/backup sequence.
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            updates = dict(zip(pending, pool.map(fetch, pending)))
    changed, groups = False, []
    for platform in platforms:
        errors, availability = [], "cached"
        if platform in updates:
            fresh, errors = updates[platform]
            if fresh:
                cache[platform], changed, availability = fresh, True, "live"
            else:
                availability = "stale" if platform in cache else "unavailable"
        item = cache.get(platform, {"sourceUrl": None, "fetchedAt": None, "items": []})
        groups.append({"platform": platform, "label": LABELS.get(platform, platform),
                       **item, "items": item["items"][:max(1, min(limit, 30))],
                       "availability": availability, "errors": errors})
    if changed:
        atomic_json(cache_path(paths), cache)
    return {"kind": "trends", "trends": groups, "updated": int(now)}


def selected(paths, request):
    platform, title = request["platform"], request["title"]
    if platform not in SOURCES or not isinstance(title, str) or not title:
        raise ValueError("Select an original hot-list platform and title")
    group = read_cache(paths).get(platform)
    item = next((item for item in group["items"] if item["title"] == title), None) if group else None
    if item is None:
        raise ValueError("Hot-list item changed or is unavailable; refresh before selecting")
    return {**item, "platform": platform, "label": LABELS[platform],
            "sourceUrl": group["sourceUrl"], "fetchedAt": group["fetchedAt"],
            "stale": time.time() - group["fetchedAt"] >= 300}


def execute(paths, request):
    if request["operation"] == "trends.list":
        return listing(paths, request)
    item = selected(paths, request)
    if request["operation"] == "trends.get":
        return {"kind": "trend", "entry": item}
    if request["operation"] == "trends.prepare":
        identifier = "trend-" + hashlib.sha256(json.dumps(item, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:12]
        return content_planning.prepare_topic(paths, item, identifier, request.get("profile") or paths.selected())
    if request["operation"] == "trends.saveIdea":
        source = item["url"] or item["sourceUrl"]
        existing = next((idea for idea in content_planning.read(paths, "ideas")
                         if idea["title"] == item["title"] and idea.get("source") == source), None)
        if existing:
            return {"kind": "planning_item", "category": "ideas", "entry": existing}
        note = f"{item['label']}热搜；热度：{item['hot']}\n热榜来源：{item['sourceUrl']}\n采集时间（Unix）：{item['fetchedAt']}\n过期缓存：{item['stale']}"
        return content_planning.execute(paths, {"operation": "ideas.create", "title": item["title"],
                                               "note": note, "source": source, "status": "pending"})
    raise ValueError("Unknown hot-list operation")
