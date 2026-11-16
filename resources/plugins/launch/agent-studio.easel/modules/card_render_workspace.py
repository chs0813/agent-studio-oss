"""Run the unchanged card renderer with workspace-bound local resource access."""
import argparse
from functools import partial
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import runpy
import secrets
import sys
sys.dont_write_bytecode = True
from threading import Thread
from urllib.parse import quote, unquote, urlsplit
from urllib.request import url2pathname

from content_paths import inside

POLICY = "default-src 'self' data: http: https: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' http: https:; style-src 'self' 'unsafe-inline' http: https:; base-uri 'self' http: https:"


def local_file(root, value):
    parsed = urlsplit(value)
    if parsed.netloc.lower() not in {'', 'localhost'}:
        raise ValueError('Card file resource must belong to the execution workspace')
    return inside(root, Path(url2pathname(parsed.path)), existing=True)


class Resources(HTMLParser):
    def __init__(self, root, origin):
        super().__init__()
        self.root, self.origin, self.replacements = root, origin, {}

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in {'src', 'href', 'poster', 'data'} and value and urlsplit(value).scheme.lower() == 'file':
                path = local_file(self.root, value)
                self.replacements[value] = self.origin + quote(path.relative_to(self.root).as_posix())


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, root, token, failures, **kwargs):
        self.root, self.token, self.failures = root, token, failures
        super().__init__(*args, directory=str(root), **kwargs)

    def log_message(self, *_):
        pass

    def translate_path(self, value):
        raw = unquote(urlsplit(value).path)
        prefix = '/' + self.token + '/'
        if not raw.startswith(prefix):
            raise ValueError('Card resource is outside the authorized route')
        return str(inside(self.root, self.root / raw[len(prefix):], existing=True))

    def do_GET(self):
        if urlsplit(self.path).path == '/favicon.ico':
            self.send_response(204)
            self.end_headers()
            return
        try:
            path = Path(self.translate_path(self.path))
            if path.is_file() and path.suffix.lower() in {'.html', '.htm'}:
                document = path.read_text(encoding='utf-8')
                origin = f'http://127.0.0.1:{self.server.server_port}/{self.token}/'
                resources = Resources(self.root, origin)
                resources.feed(document)
                for value, replacement in resources.replacements.items():
                    document = document.replace(value, replacement)
                body = document.encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                super().do_GET()
        except (ValueError, OSError) as exc:
            self.failures.append(type(exc).__name__)
            self.send_error(403, 'Card resource is outside the execution workspace or unavailable')

    def do_HEAD(self):
        try:
            self.translate_path(self.path)
            super().do_HEAD()
        except (ValueError, OSError):
            self.send_error(403)

    def end_headers(self):
        self.send_header('Content-Security-Policy', POLICY)
        self.send_header('Referrer-Policy', 'no-referrer')
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--workspace', required=True)
    args, original_args = parser.parse_known_args()
    root = Path(args.workspace).resolve(strict=True)
    source = inside(root, Path(original_args[original_args.index('--html') + 1]), existing=True)
    token, failures = secrets.token_urlsafe(32), []
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, root=root, token=token, failures=failures))
    thread = Thread(target=server.serve_forever, kwargs={'poll_interval': 0.05}, daemon=True)
    thread.start()
    from playwright.async_api import Page
    original_goto = Page.goto

    def resource_error(message):
        description = message.text.lower()
        if message.type == 'error' and ('not allowed to load local resource' in description or
                                        ('content security policy' in description and 'file:' in description)):
            failures.append('Blocked local file resource')

    async def workspace_goto(page, url, *positional, **keywords):
        if url == 'file://' + str(source):
            page.on('console', resource_error)
            url = f'http://127.0.0.1:{server.server_port}/{token}/' + quote(source.relative_to(root).as_posix())
        elif urlsplit(url).scheme.lower() == 'file':
            raise ValueError('Card navigation is outside the execution workspace')
        return await original_goto(page, url, *positional, **keywords)

    Page.goto = workspace_goto
    original = Path(__file__).with_name('vendor') / 'shared/scripts/render_card.py'
    sys.argv = [str(original), *original_args]
    try:
        try:
            runpy.run_path(str(original), run_name='__main__')
        except SystemExit as exc:
            code = exc.code or 0
        if failures:
            raise ValueError('Card resource is outside the execution workspace or unavailable')
        return code
    finally:
        Page.goto = original_goto
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(2)
