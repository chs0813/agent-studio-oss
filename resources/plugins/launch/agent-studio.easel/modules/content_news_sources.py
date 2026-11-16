"""Request-scoped original news functions and a bounded, verified HTTP transport."""
import argparse
import builtins
import concurrent.futures
import contextlib
import hashlib
import io
import json
import sys
import threading
import time
from pathlib import Path
from types import FunctionType, SimpleNamespace

from content_rss_sources import http_url


NEWS_SOURCES = Path(__file__).with_name('vendor') / 'news'


def vendors():
    # The original scripts import their siblings as top-level modules; keep them unmodified.
    if str(NEWS_SOURCES) not in sys.path:
        sys.path.insert(0, str(NEWS_SOURCES))
    try:
        import daily_briefing
        import fetch_news
        import rss_parser
    except ImportError as error:
        raise ValueError("News research requires requests and beautifulsoup4 in the execution host Python; configure its existing Python environment") from error
    return fetch_news, daily_briefing, rss_parser


class Transport:
    def __init__(self, requests):
        self.requests, self.cache, self.receipts = requests, {}, {}
        self.guard = threading.Lock()

    def get(self, url, **options):
        http_url(url)
        with self.guard:
            owner = url not in self.cache
            if owner:
                self.cache[url] = concurrent.futures.Future()
            future = self.cache[url]
        if owner:
            receipt = {"url": url, "resolvedUrl": "", "fetchedAt": int(time.time()), "error": ""}
            try:
                current = url
                for _ in range(6):
                    http_url(current)
                    response = self.requests.get(current, **{**options, "verify": True, "stream": True,
                        "allow_redirects": False, "timeout": min(options.get("timeout", 15), 15)})
                    if response.is_redirect:
                        from urllib.parse import urljoin
                        current = urljoin(current, response.headers['Location'])
                        response.close()
                        continue
                    chunks, size = [], 0
                    try:
                        response.raise_for_status()
                        for chunk in response.iter_content(65536):
                            size += len(chunk)
                            if size > 2 * 1024 * 1024:
                                raise ValueError("News source exceeds 2 MiB")
                            chunks.append(chunk)
                        response._content = b"".join(chunks)
                        response._content_consumed = True
                    finally:
                        response.close()
                    receipt['resolvedUrl'] = http_url(response.url)
                    future.set_result(response)
                    break
                else:
                    raise ValueError("Too many news source redirects")
            except Exception as error:
                receipt['error'] = str(error)
                future.set_exception(error)
            receipt['fetchedAt'] = int(time.time())
            self.receipts[url] = receipt
        return future.result()


def clone(function, namespace):
    return FunctionType(function.__code__, namespace, function.__name__, function.__defaults__, function.__closure__)


def namespace(request_args):
    news, daily, parser = vendors()
    transport = Transport(news.requests)
    rss = clone(parser.fetch_rss_feed, {**vars(parser), "requests": transport,
                "time": SimpleNamespace(sleep=lambda _seconds: None)})
    class Parser(argparse.ArgumentParser):
        def parse_args(self, args=None, namespace=None):
            return super().parse_args(request_args if args is None else args, namespace)
    scoped_parser = SimpleNamespace(fetch_rss_feed=rss)

    def scoped_import(name, *args, **kwargs):
        # Upstream imports rss_parser inside functions; keep it on this request's transport.
        return scoped_parser if name == "rss_parser" else builtins.__import__(name, *args, **kwargs)

    ns = {**vars(news), "requests": transport, "fetch_rss_feed": rss,
          "argparse": SimpleNamespace(ArgumentParser=Parser),
          "__builtins__": {**vars(builtins), "__import__": scoped_import}}
    for name, value in vars(news).items():
        if isinstance(value, FunctionType) and value.__globals__ is vars(news):
            ns[name] = clone(value, ns)
    return ns, transport, daily


def catalog():
    news, daily, _ = vendors()
    urls = {"36kr": "https://36kr.com/newsflashes",
            "wallstreetcn": "https://api-one.wallstcn.com/apiv1/content/information-flow?channel=global-channel&accept=article&limit=30",
            "tencent": "https://i.news.qq.com/web_backend/v2/getTagInfo?tagId=aEWqxLtdgmQ%3D"}
    names = {"36kr": "36氪", "wallstreetcn": "华尔街见闻", "tencent": "腾讯新闻"}
    return {"kind": "news_catalog", "sources": [{"key": key, "name": names.get(key) or news.RSS_SOURCES[key][0],
        "url": urls.get(key) or news.RSS_SOURCES[key][1], "domain": news.source_domain(key)} for key in news.build_sources_map()],
        "profiles": [{"key": key, "sections": list(value)} for key, value in daily.PROFILES.items()]}


def collect(request):
    mode = request.get('mode', 'sources')
    if mode not in {'sources', 'briefing'}:
        raise ValueError('Unknown news research mode')
    source = request.get('sources', 'all')
    limit, keyword = request.get('limit', 10), request.get('keyword', '')
    if not isinstance(request.get('deep', False), bool):
        raise ValueError('Deep research must be a boolean')
    if not isinstance(source, str) or not isinstance(keyword, str) or len(keyword) > 1000 or not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 30:
        raise ValueError('News research requires source keys, keyword text and limit 1–30')
    metadata = catalog()
    allowed = {item['key'] for item in metadata['sources']}
    if source != 'all' and (not source or any(key.strip() not in allowed for key in source.split(','))):
        raise ValueError('Unknown news source key')
    profile = request.get('briefingProfile', 'creator')
    if profile not in {item['key'] for item in metadata['profiles']}:
        raise ValueError('Unknown daily briefing profile')
    arguments = ['--source', source, '--limit', str(limit), '--no-save']
    if keyword:
        arguments += ['--keyword', keyword]
    ns, transport, daily = namespace(arguments)
    capture = io.StringIO()
    with contextlib.redirect_stdout(capture), contextlib.redirect_stderr(io.StringIO()):
        if mode == 'sources':
            ns['main']()
            data = json.loads(capture.getvalue())
            groups = [{'name': '资讯', 'enrich': request.get('deep', False), 'raw': data}]
        else:
            # Rebuild the original preset with the request's cloned fetchers; defer only
            # body calls to the same shared owner so each host request stays bounded.
            daily_ns = {**vars(daily), **{key: ns[key] for key in ('fetch_36kr', 'fetch_wallstreetcn', 'fetch_tencent', 'build_sources_map')},
                        '_SM': ns['build_sources_map'](), 'enrich_items_with_content': lambda items, **_options: items}
            daily_ns['_rss'] = clone(daily._rss, daily_ns)
            # Preset source closures keep their original limits/keywords.
            config = {}
            original_map = daily._SM
            for section, value in daily.PROFILES[profile].items():
                selected = []
                for fn, count, word in value['sources']:
                    key = next(key for key, original in original_map.items() if original is fn)
                    selected.append((daily_ns['_SM'][key], count, word))
                config[section] = {**value, 'sources': selected}
            section_fn = clone(daily.fetch_section, daily_ns)
            with concurrent.futures.ThreadPoolExecutor(max_workers=len(config)) as pool:
                sections = list(pool.map(lambda pair: section_fn(*pair), config.items()))
            groups = [{'name': section, 'enrich': config[section].get('enrich', False), 'raw': items}
                      for section, items in zip(config, sections)]
    by_name = {item['name']: item for item in metadata['sources']}
    for group in groups:
        group['items'] = []
        for data in group.pop('raw'):
            origin = by_name.get(data.get('source'))
            if not origin or not isinstance(data.get('title'), str):
                raise ValueError('Original news result has an unknown source or title')
            receipt = transport.receipts.get(origin['url'])
            if not receipt:
                raise ValueError('Original news result has no transport provenance')
            identifier = hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:32]
            group['items'].append({'id': identifier, 'data': data, 'sourceKey': origin['key'], 'sourceUrl': origin['url'],
                'resolvedUrl': receipt['resolvedUrl'], 'fetchedAt': receipt['fetchedAt'], 'bodyStatus': 'not_requested',
                'bodyError': '', 'bodyFetchedAt': None, 'bodySourceUrl': ''})
    if transport.receipts and all(item['error'] for item in transport.receipts.values()):
        raise ValueError('All news sources failed; previous research was preserved: ' + '; '.join(item['url'] + ': ' + item['error'] for item in transport.receipts.values()))
    by_url = {item['url']: item['key'] for item in metadata['sources']}
    receipts = [{**receipt, 'sourceKey': by_url[url], 'matchedItems': sum(item['sourceKey'] == by_url[url]
                for group in groups for item in group['items'])} for url, receipt in transport.receipts.items()]
    return {'kind': 'news_digest', 'updated': int(time.time()), 'mode': mode, 'query': {'sources': source,
            'limit': limit, 'keyword': keyword, 'briefingProfile': profile, 'deep': bool(request.get('deep', False))},
            'groups': groups, 'sources': receipts}


def enrich(items):
    ns, transport, _ = namespace([])
    fresh = [{key: value for key, value in item['data'].items() if key != 'content'} for item in items]
    with contextlib.redirect_stderr(io.StringIO()):
        ns['enrich_items_with_content'](fresh)
    for item, data in zip(items, fresh):
        receipt = transport.receipts.get(item['data'].get('url'))
        if data.get('content'):
            item['data']['content'] = data['content']
            item['bodyStatus'] = 'live'
            item['bodyFetchedAt'] = receipt['fetchedAt'] if receipt else None
            item['bodySourceUrl'] = receipt['resolvedUrl'] if receipt else ''
        else:
            item['bodyStatus'] = 'stale' if item['data'].get('content') else 'unavailable'
        item['bodyError'] = receipt['error'] if receipt and receipt['error'] else '' if item['bodyStatus'] == 'live' else 'Article body is unavailable'
    return items
