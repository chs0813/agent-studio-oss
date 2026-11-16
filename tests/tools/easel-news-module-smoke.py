"""Actual shared CLI with deterministic HTTP fixtures; public availability is separate."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
CHILD = '''
import json,sys,urllib.parse
sys.dont_write_bytecode=True
sys.path.insert(0,sys.argv[1])
import content_bridge,content_news_sources
from pathlib import Path
from types import SimpleNamespace
news,_,_=content_news_sources.vendors()
original=news.requests.get
def get(url,**options):
 if options.get('verify') is not True: raise ValueError('TLS must remain verified')
 return original(sys.argv[3]+'/'+urllib.parse.quote(url,safe=''),**options)
news.requests=SimpleNamespace(get=get)
try: print(json.dumps(content_bridge.execute(Path(sys.argv[2]),json.load(sys.stdin)),ensure_ascii=False))
except (ValueError,OSError,KeyError,TypeError) as error:
 print(str(error),file=sys.stderr);sys.exit(2)
'''


class NewsSmoke(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-news-cli-')
        self.workspace = Path(self.temp.name).resolve()
        self.failed, self.calls = set(), []
        owner = self
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                url = unquote(self.path[1:])
                owner.calls.append(url)
                self.send_response(503 if url in owner.failed else 200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.end_headers()
                if url in owner.failed:
                    self.wfile.write(b'Unavailable')
                elif 'articles.example' in url:
                    self.wfile.write(('<html><header>Remove header</header><script>Remove script</script><p>' + 'Real article body ' * 250 + '</p><footer>Remove footer</footer></html>').encode())
                elif '36kr.com/newsflashes' in url:
                    self.wfile.write(b'<div class="newsflash-item"><a class="item-title" href="https://articles.example/kr">AI financing</a><span class="time">2099</span></div>')
                elif 'wallstcn.com' in url:
                    self.wfile.write(json.dumps({'data': {'items': [{'resource': {'title': 'AI markets', 'uri': 'https://articles.example/wall', 'display_time': 1791230000}}]}}).encode())
                elif 'i.news.qq.com' in url:
                    self.wfile.write(json.dumps({'data': {'tabs': [{'articleList': [{'title': 'AI news', 'url': 'https://articles.example/tencent', 'pub_time': '2099'}]}]}}).encode())
                else:
                    self.wfile.write(('<rss><channel><title>Feed</title>' + ''.join(
                        f'<item><title>{title}</title><link>https://articles.example/{index}</link><description>Source summary</description><pubDate>Fri, 01 Jan 2099 10:00:00 +0000</pubDate></item>'
                        for index, title in enumerate(['AI unique', 'Another topic', 'Third topic'])) + '</channel></rss>').encode())
            def log_message(self, *_args):
                pass
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def cli(self, operation, fail=False, **fields):
        result = subprocess.run([sys.executable, '-X', 'utf8', '-B', '-c', CHILD, str(MODULES),
            str(self.workspace), self.base], input=json.dumps({'operation': operation, **fields}),
            text=True, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 2 if fail else 0, result.stderr)
        return result.stderr if fail else json.loads(result.stdout)['value']

    def fetch(self, **fields):
        return self.cli('news.fetch', sources='woshipm,huxiu', **fields)

    def test_catalog_sources_and_all_original_preset_sections(self):
        catalog = self.cli('news.catalog')
        self.assertEqual(len(catalog['sources']), 11)
        self.assertEqual(len(catalog['profiles']), 5)
        for profile in catalog['profiles']:
            value = self.cli('news.fetch', mode='briefing', briefingProfile=profile['key'])
            self.assertEqual([group['name'] for group in value['groups']], profile['sections'])
            self.assertTrue(any(group['items'] for group in value['groups']))

    def test_keyword_smart_fill_retains_original_labels_and_source_provenance(self):
        value = self.fetch(keyword='unique', limit=2)
        items = [i for g in value['groups'] for i in g['items']]
        self.assertEqual(len(items), 4)
        filled = [item for item in items if item['data'].get('smart_fill')]
        self.assertEqual(len(filled), 2)
        self.assertTrue(all(item['data']['time'].startswith('⚠️') for item in filled))
        self.assertTrue(all(item['sourceUrl'].startswith('https://') for item in items))
        self.assertEqual(self.cli('news.latest'), value)

    def test_body_extraction_limits_text_and_failed_refresh_does_not_become_fresh(self):
        value = self.fetch(limit=1)
        item = value['groups'][0]['items'][0]
        value = self.cli('news.enrich', ids=[item['id']])
        updated = next(i for g in value['groups'] for i in g['items'] if i['id'] == item['id'])
        self.assertEqual(updated['bodyStatus'], 'live')
        self.assertEqual(len(updated['data']['content']), 3000)
        self.assertNotIn('Remove', updated['data']['content'])
        self.failed.add(updated['data']['url'])
        value = self.cli('news.enrich', ids=[item['id']])
        stale = next(i for g in value['groups'] for i in g['items'] if i['id'] == item['id'])
        self.assertEqual(stale['bodyStatus'], 'stale')
        self.assertEqual(stale['data']['content'], updated['data']['content'])
        self.assertEqual(stale['bodyFetchedAt'], updated['bodyFetchedAt'])

    def test_original_reports_shared_ideas_and_native_context(self):
        value = self.cli('news.fetch', mode='briefing', briefingProfile='business')
        item = next(i for g in value['groups'] for i in g['items'])
        first = self.cli('news.saveIdea', id=item['id'])
        self.assertEqual(self.cli('news.saveIdea', id=item['id']), first)
        prepared = self.cli('news.prepare', id=item['id'])
        self.assertEqual(prepared['kind'], 'planning_task')
        self.assertIn(item['sourceUrl'], prepared['prompt'])
        exported = self.cli('news.export')
        files = {Path(f['path']).name: self.workspace / f['path'] for f in exported['files']}
        self.assertIn('business_briefing_unified.json', files)
        self.assertEqual(json.loads(files['business_briefing_unified.json'].read_text()),
                         {g['name']: [i['data'] for i in g['items']] for g in value['groups']})

    def test_failures_and_invalid_inputs_preserve_existing_research(self):
        value = self.fetch(limit=1)
        self.failed.update(['https://www.woshipm.com/feed', 'https://www.huxiu.com/rss/0.xml'])
        self.fetch(limit=1, fail=True)
        self.assertEqual(self.cli('news.latest'), value)
        self.cli('news.fetch', sources='unknown', fail=True)
        self.cli('news.enrich', ids=['0' * 32], fail=True)
        self.cli('news.enrich', ids=['0' * 32] * 21, fail=True)


if __name__ == '__main__':
    unittest.main()
