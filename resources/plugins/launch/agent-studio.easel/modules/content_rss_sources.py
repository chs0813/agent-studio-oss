"""Subscription input and transport for the original stdlib RSS aggregator."""
import concurrent.futures
import contextlib
import io
import json
import time
import urllib.request
from types import FunctionType, SimpleNamespace
from urllib.parse import urlsplit

from vendor import rss_digest

DEFAULTS = {"urls": [], "feedFile": "", "keyword": "", "since": 0, "limit": 50}


class FeedRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, newurl):
        http_url(newurl)
        return super().redirect_request(request, response, code, message, headers, newurl)


def http_url(value):
    if not isinstance(value, str) or len(value) > 4096:
        raise ValueError("Feed URL must be text")
    parts = urlsplit(value)
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.password:
        raise ValueError("Feed URL must be HTTP(S), without credentials")
    if any(ord(c) < 33 for c in value) or parts.port == 0:
        raise ValueError("Invalid feed URL")
    return value


def settings(value):
    if not isinstance(value, dict) or set(value) != set(DEFAULTS):
        raise ValueError("Invalid subscription settings; existing data was preserved")
    if not isinstance(value["urls"], list) or len(value["urls"]) > 50:
        raise ValueError("At most 50 subscription URLs are supported per request")
    for url in value["urls"]:
        http_url(url)
    for key, size in (("feedFile", 4096), ("keyword", 1000)):
        if not isinstance(value[key], str) or len(value[key]) > size:
            raise ValueError("Invalid subscription text")
    for key, maximum in (("since", 36500), ("limit", 5000)):
        if not isinstance(value[key], int) or isinstance(value[key], bool) or not 0 <= value[key] <= maximum:
            raise ValueError("Invalid subscription filter")
    return value


def urls(paths, value):
    result = list(value["urls"])
    if value["feedFile"]:
        file = paths.workspace_file(value["feedFile"])
        if not file.is_file() or file.stat().st_size > 256 * 1024:
            raise ValueError("Subscription list must be a workspace text file under 256 KiB")
        result += [line.strip() for line in file.read_text(encoding="utf-8").splitlines()
                   if line.strip() and not line.strip().startswith("#")]
    if not result or len(result) > 50:
        raise ValueError("Provide 1–50 subscription URLs or a workspace subscription list")
    return [http_url(url) for url in result]


def fetch(url):
    try:
        # The original User-Agent/proxy environment and urllib TLS verification remain.
        request = urllib.request.Request(url, headers={"User-Agent": "Easel-rss/0.1"})
        with urllib.request.build_opener(FeedRedirectHandler()).open(request, timeout=20) as response:
            resolved = http_url(response.geturl())
            raw = response.read(2 * 1024 * 1024 + 1)
        if len(raw) > 2 * 1024 * 1024:
            raise ValueError("Feed exceeds 2 MiB")
        xml = raw.decode("utf-8", "replace")
        title, items = rss_digest.parse_feed(xml)
        return {"url": url, "resolvedUrl": resolved, "title": title,
                "fetchedAt": int(time.time()), "count": len(items), "error": "", "xml": xml}
    except (OSError, ValueError, SystemExit) as error:
        return {"url": url, "resolvedUrl": "", "title": "", "fetchedAt": int(time.time()),
                "count": 0, "error": "Feed XML could not be parsed" if isinstance(error, SystemExit) else str(error), "xml": ""}


def collect(paths, value):
    selected = urls(paths, value)
    rss_digest._ensure_proxy()
    unique = list(dict.fromkeys(selected))
    # Explicit bounded input, not a background subscription scheduler.
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(unique)) as pool:
        sources = list(pool.map(fetch, unique))
    if all(source["error"] for source in sources):
        raise ValueError("No subscription could be read; previous digest was preserved. " +
                         "; ".join(source["url"] + ": " + source["error"] for source in sources))
    return selected, sources


def aggregate(selected, sources, value, format="json", moment=None):
    fetched = {source["url"]: source["xml"] for source in sources}
    # Clone only this trusted original function's globals. No process-global monkeypatch:
    # its parser, filter, URL deduplication, date ordering and renderer stay unchanged.
    original = rss_digest.cmd_fetch
    class RequestDateTime(rss_digest.datetime):
        @classmethod
        def now(cls, tz=None):
            return rss_digest.datetime.fromtimestamp(moment, tz)
    command = FunctionType(original.__code__, {**vars(rss_digest), "_fetch": fetched.get,
                           "datetime": RequestDateTime},
                           original.__name__, original.__defaults__, original.__closure__)
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        command(SimpleNamespace(url=selected, feeds=None, keyword=value["keyword"],
                                since=value["since"], limit=value["limit"], output=None, format=format))
    return output.getvalue().rstrip("\n")


def digest(paths, value):
    selected, sources = collect(paths, value)
    moment = time.time()
    serialized = aggregate(selected, sources, value, moment=moment)
    data = json.loads(serialized)
    provenance = {}
    for source in sources:
        if not source["xml"]:
            continue
        _, items = rss_digest.parse_feed(source["xml"])
        for item in items:
            if item["title"]:
                provenance.setdefault((source["title"], item["title"], item["link"], item["summary"], item["published"]), source)
    for item in data["items"]:
        source = provenance[(item["feed"], item["title"], item["link"], item["summary"], item["published"])]
        item.update(sourceUrl=source["url"], resolvedUrl=source["resolvedUrl"], fetchedAt=source["fetchedAt"])
    return {"kind": "rss_digest", "updated": int(time.time()), "settings": value,
            "count": data["count"], "items": data["items"],
            "sources": [{key: item for key, item in source.items() if key != "xml"} for source in sources],
            "markdown": aggregate(selected, sources, value, "md", moment), "json": serialized}
