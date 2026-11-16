"""Actual stdlib CLI parity, subscription input and shared business owner checks."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / "resources/plugins/launch/agent-studio.easel/modules"


def rss(title, items):
    return '<rss version="2.0"><channel><title>' + title + '</title>' + ''.join(
        '<item><title>' + name + '</title><link>' + link + '</link><description>' + summary +
        '</description><pubDate>' + published + '</pubDate></item>'
        for name, link, summary, published in items) + '</channel></rss>'


class RssSmoke(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="easel-rss-cli-")
        self.workspace = Path(self.temp.name).resolve()
        self.responses, self.redirects, self.calls = {}, {}, []
        self.delay, self.active, self.peak = 0, 0, 0
        guard = threading.Lock()
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                with guard:
                    owner.calls.append(self.path)
                    owner.active += 1
                    owner.peak = max(owner.peak, owner.active)
                time.sleep(owner.delay)
                if self.path in owner.redirects:
                    self.send_response(302)
                    self.send_header('Location', owner.redirects[self.path])
                    self.end_headers()
                    with guard:
                        owner.active -= 1
                    return
                raw = owner.responses.get(self.path)
                self.send_response(200 if raw is not None else 503)
                self.end_headers()
                if raw is not None:
                    self.wfile.write(raw.encode())
                with guard:
                    owner.active -= 1

            def log_message(self, *_args):
                pass

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'
        self.responses['/rss'] = rss('Technology', [
            ('AI future', 'https://story.example/ai', '&lt;b&gt;Research&lt;/b&gt;', 'Fri, 01 Jan 2099 10:00:00 +0000'),
            ('Unknown date', 'https://story.example/unknown', 'Agent research', ''),
            ('AI old', 'https://story.example/old', 'old', 'Mon, 01 Jan 2001 10:00:00 +0000'),
            ('Ignored duplicate', 'https://story.example/shared', 'other', '')])
        self.responses['/atom'] = '''<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom blog</title>
          <entry><title>Agent Atom</title><link href="https://story.example/shared"/><summary>AI practice</summary><updated>2099-01-02T10:00:00Z</updated></entry>
          <entry><title>Duplicate</title><link href="https://story.example/ai"/><summary>AI</summary></entry></feed>'''

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def cli(self, operation, *, fail=False, **fields):
        result = subprocess.run([sys.executable, '-X', 'utf8', '-S', str(MODULES / 'content_bridge.py'),
            '--workspace', str(self.workspace)], input=json.dumps({'operation': operation, **fields}),
            text=True, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 2 if fail else 0, result.stderr)
        return result.stderr if fail else json.loads(result.stdout)['value']

    def fetch(self, **fields):
        return self.cli('rss.fetch', urls=[self.base + '/rss', self.base + '/atom'], keyword='AI,Agent', since=7, **fields)

    def test_original_parser_filter_dedup_sort_and_render_parity(self):
        value = self.fetch()
        self.assertEqual([item['title'] for item in value['items']], ['Agent Atom', 'AI future', 'Unknown date'])
        self.assertEqual(value['items'][0]['sourceUrl'], self.base + '/atom')
        self.assertEqual(value['items'][1]['summary'], 'Research')
        original = subprocess.run([sys.executable, '-S', str(MODULES / 'vendor/rss_digest.py'), 'fetch',
            '--url', self.base + '/rss', '--url', self.base + '/atom', '--keyword', 'AI,Agent', '--since', '7'],
            capture_output=True, text=True, check=True, timeout=30)
        self.assertEqual(json.loads(value['json']), json.loads(original.stdout))
        original_md = subprocess.run([sys.executable, '-S', str(MODULES / 'vendor/rss_digest.py'), 'fetch',
            '--url', self.base + '/rss', '--url', self.base + '/atom', '--keyword', 'AI,Agent', '--since', '7', '--format', 'md'],
            capture_output=True, text=True, check=True, timeout=30)
        self.assertEqual(value['markdown'], original_md.stdout.rstrip('\n'))
        provenance = json.loads((MODULES.parent / 'source-provenance.json').read_text())['rss_modules']
        self.assertEqual(hashlib.sha256((MODULES / 'vendor/rss_digest.py').read_bytes()).hexdigest(), provenance['source_sha256'])

    def test_file_subscriptions_restart_and_concurrent_transport(self):
        self.delay = .2
        (self.workspace / 'feeds.txt').write_text(f'# subscriptions\n{self.base}/rss\n\n{self.base}/atom\n')
        configured = self.cli('rss.configure', urls=[], feedFile='feeds.txt', keyword='AI,Agent', since=7, limit=2)
        value = self.cli('rss.fetch')
        self.assertEqual(value['count'], 2)
        self.assertGreaterEqual(self.peak, 2)
        self.assertEqual(self.cli('rss.settings'), configured)
        self.assertEqual(self.cli('rss.latest'), value)

    def test_source_failures_do_not_erase_a_previous_digest(self):
        self.responses['/bad'] = '<not-xml'
        value = self.cli('rss.fetch', urls=[self.base + '/rss', self.base + '/bad', self.base + '/failed'])
        self.assertEqual(len([s for s in value['sources'] if s['error']]), 2)
        self.cli('rss.fetch', urls=[self.base + '/failed'], fail=True)
        self.assertEqual(self.cli('rss.latest'), value)

    def test_shared_idea_native_context_and_original_exports(self):
        self.cli('profiles.create', name='RSS creator')
        self.cli('profiles.writeFile', name='RSS creator', filename='PERSONA.md', content='Voice: precise and source-backed')
        self.cli('profiles.select', name='RSS creator')
        value = self.fetch()
        item = value['items'][0]
        first = self.cli('rss.saveIdea', id=item['id'])
        self.assertEqual(self.cli('rss.saveIdea', id=item['id']), first)
        self.assertEqual(first['entry']['source'], item['link'])
        draft = self.cli('rss.prepare', id=item['id'])
        self.assertEqual(draft['kind'], 'planning_task')
        self.assertIn('source-backed', draft['prompt'])
        for key in ['title', 'published', 'sourceUrl', 'fetchedAt']:
            self.assertIn(str(item[key]), draft['prompt'])
        for format in ['md', 'json']:
            output = self.cli('rss.export', format=format, outputPath='outputs/digest.' + format)
            self.assertEqual((self.workspace / output['path']).read_text(), value['markdown' if format == 'md' else 'json'])
            self.cli('rss.export', format=format, outputPath=output['path'], fail=True)
        self.cli('rss.get', id='0' * 32, fail=True)

    def test_invalid_input_and_workspace_escape_are_rejected_before_network(self):
        for url in ['file:///etc/passwd', 'https://user:password@example.com/feed', 'https://example.com/with space']:
            self.cli('rss.fetch', urls=[url], fail=True)
        self.cli('rss.fetch', urls=[self.base + '/rss'] * 51, fail=True)
        self.cli('rss.fetch', feedFile='../outside.txt', fail=True)
        self.assertEqual(self.calls, [])
        with tempfile.TemporaryDirectory() as outside:
            (Path(outside) / 'feeds.txt').write_text(self.base + '/rss')
            (self.workspace / 'escape').symlink_to(outside, target_is_directory=True)
            self.cli('rss.fetch', feedFile='escape/feeds.txt', fail=True)
            self.cli('rss.export', outputPath='escape/digest.md', fail=True)
        self.redirects['/redirect'] = self.base + '/rss'
        value = self.cli('rss.fetch', urls=[self.base + '/redirect'])
        self.assertEqual(value['items'][0]['sourceUrl'], self.base + '/redirect')
        self.assertEqual(value['items'][0]['resolvedUrl'], self.base + '/rss')
        before = self.cli('rss.latest')
        self.redirects['/redirect'] = self.base.replace('://', '://user:password@') + '/rss'
        calls = len(self.calls)
        self.cli('rss.fetch', urls=[self.base + '/redirect'], fail=True)
        self.assertEqual(self.calls[calls:], ['/redirect'])
        self.assertEqual(self.cli('rss.latest'), before)

    def test_response_bounds_and_corrupt_digest_are_explicit(self):
        self.responses['/large'] = 'x' * (2 * 1024 * 1024 + 1)
        self.cli('rss.fetch', urls=[self.base + '/large'], fail=True)
        self.fetch()
        # Locate the existing owner rather than inventing another metadata directory.
        path = next(self.workspace.rglob('rss-latest.json'))
        value = json.loads(path.read_text())
        value['items'][0]['fetchedAt'] = 'not a timestamp'
        path.write_text(json.dumps(value))
        before = path.read_bytes()
        self.cli('rss.export', fail=True)
        self.assertEqual(path.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
