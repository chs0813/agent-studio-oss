"""Real CLI processes with local HTTP fixtures; live providers are verified separately."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from urllib.parse import unquote

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / "resources/plugins/launch/agent-studio.easel/modules"
sys.path.insert(0, str(MODULES))
from vendor.trends import TREND_SOURCES

CHILD = """
import json,sys,urllib.parse
sys.dont_write_bytecode=True
sys.path.insert(0,sys.argv[1])
import content_bridge,content_trends
from pathlib import Path
original=content_trends._http_get_json
content_trends._http_get_json=lambda url: original(sys.argv[3]+"/"+urllib.parse.quote(url,safe=""))
if sys.argv[4]: content_trends.time.time=lambda: float(sys.argv[4])
try: print(json.dumps(content_bridge.execute(Path(sys.argv[2]),json.loads(sys.stdin.read())),ensure_ascii=False))
except (OSError,ValueError,KeyError,TypeError) as error:
 print(str(error),file=sys.stderr);sys.exit(2)
"""

class TrendsSmoke(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="easel-trends-cli-")
        self.workspace = Path(self.temp.name).resolve()
        self.responses, self.calls, self.active, self.peak = {}, [], 0, 0
        self.delay = 0
        self.guard = threading.Lock()
        owner = self
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                url = unquote(self.path[1:])
                with owner.guard:
                    owner.calls.append(url);owner.active += 1;owner.peak = max(owner.peak,owner.active)
                try:
                    time.sleep(owner.delay)
                    value = owner.responses.get(url)
                    self.send_response(200 if value is not None else 503);self.end_headers()
                    self.wfile.write(json.dumps(value if value is not None else {"error":"fixture unavailable"}).encode())
                finally:
                    with owner.guard: owner.active -= 1
            def log_message(self, *_args): pass
        self.server = ThreadingHTTPServer(("127.0.0.1",0),Handler)
        self.thread = threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown();self.server.server_close();self.thread.join();self.temp.cleanup()

    def invoke(self, request, *, clock="", success=True):
        result = subprocess.run([sys.executable,"-S","-c",CHILD,str(MODULES),str(self.workspace),self.url,str(clock)],input=json.dumps(request),text=True,capture_output=True,timeout=30)
        if not success:
            self.assertEqual(result.returncode,2,result.stdout);return result.stderr
        self.assertEqual(result.returncode,0,result.stderr)
        return json.loads(result.stdout)

    def seed(self, platform="weibo", title="原热点"):
        self.responses[TREND_SOURCES[platform][0]] = {"data":[{"title":title,"hot":123,"url":"https://example.com/story"}]}

    def test_original_default_parser_limit_platform_order_and_cross_process_cache(self):
        self.responses[TREND_SOURCES["weibo"][0]]={"data":{"list":[None,{}, {"word":"词条","hot_value":42,"mobil_url":"https://example.com/word"}]+[{"name":f"题{i}","num":i,"link":f"https://example.com/{i}"} for i in range(45)]}}
        first=self.invoke({"operation":"trends.list","platforms":"weibo,unknown,weibo","limit":999},clock=1000)
        groups=first["value"]["trends"]
        self.assertEqual([g["platform"] for g in groups],["weibo","weibo"]);self.assertEqual(len(groups[0]["items"]),30)
        self.assertEqual(groups[0]["items"][0],{"title":"词条","hot":"42","url":"https://example.com/word"})
        self.assertEqual(groups[0]["availability"],"live");self.assertEqual(groups[0]["sourceUrl"],TREND_SOURCES["weibo"][0]);self.assertEqual(groups[0]["fetchedAt"],1000)
        count=len(self.calls);second=self.invoke({"operation":"trends.list","platforms":"weibo","limit":0},clock=1299)
        self.assertEqual(len(self.calls),count);self.assertEqual(second["value"]["trends"][0]["availability"],"cached");self.assertEqual(len(second["value"]["trends"][0]["items"]),1)
        self.assertEqual(set(first["sourceHashes"]),{"persona.py","templates.py","trends.py"})
        self.assertEqual(set(self.invoke({"operation":"profiles.list"})["sourceHashes"]),{"persona.py","templates.py"})
        self.assertEqual([g["platform"] for g in self.invoke({"operation":"trends.list"},clock=1001)["value"]["trends"]],["weibo","douyin","zhihu"])

    def test_backup_stale_unavailable_and_cache_bytes_preserved(self):
        self.responses[TREND_SOURCES["weibo"][1]]={"data":[{"title":"备用来源","url":"https://example.com/backup"}]}
        first=self.invoke({"operation":"trends.list","platforms":"weibo"},clock=1000)["value"]["trends"][0]
        self.assertEqual(first["sourceUrl"],TREND_SOURCES["weibo"][1]);self.assertEqual([e["message"] for e in first["errors"]][-1],"Source returned no heat values")
        cache=self.workspace/".easel-studio/trends-cache.json";before=cache.read_bytes();self.responses.clear()
        stale=self.invoke({"operation":"trends.list","platforms":"weibo,zhihu"},clock=1300)["value"]["trends"]
        self.assertEqual(stale[0]["availability"],"stale");self.assertEqual(stale[0]["fetchedAt"],1000);self.assertEqual(stale[0]["items"],first["items"])
        self.assertEqual(stale[1]["availability"],"unavailable");self.assertEqual(stale[1]["items"],[]);self.assertIsNone(stale[1]["fetchedAt"]);self.assertIsNone(stale[1]["sourceUrl"])
        self.assertEqual(cache.read_bytes(),before)

    def test_bilibili_prefers_heat_values_and_rednote_reports_unavailable(self):
        import content_trends
        self.responses[content_trends.SOURCES["bilibili"][0]]={"data":[{"title":"B站热点","hot":"99万","url":"https://example.com/b"}]}
        groups=self.invoke({"operation":"trends.list","platforms":"bilibili,rednote"},clock=1000)["value"]["trends"]
        self.assertEqual(groups[0]["sourceUrl"],"https://60s.viki.moe/v2/bili");self.assertEqual(groups[0]["items"][0]["hot"],"99万")
        self.assertEqual(groups[1]["label"],"小红书");self.assertEqual(groups[1]["availability"],"unavailable");self.assertTrue(groups[1]["errors"])

    def test_six_platform_reads_overlap_and_keep_requested_order(self):
        self.delay=0.12
        for p in TREND_SOURCES: self.seed(p,p)
        groups=self.invoke({"operation":"trends.list","platforms":",".join(reversed(TREND_SOURCES))})["value"]["trends"]
        self.assertEqual([g["platform"] for g in groups],list(reversed(TREND_SOURCES)))
        self.assertGreater(self.peak,1);self.assertTrue(all(g["availability"]=="live" for g in groups))

    def test_save_idea_is_idempotent_and_prepare_keeps_source_time_profile_and_calendar(self):
        self.seed();self.invoke({"operation":"trends.list","platforms":"weibo"},clock=1000)
        self.invoke({"operation":"profiles.create","name":"品牌"});self.invoke({"operation":"profiles.writeFile","name":"品牌","filename":"01-identity.md","content":"品牌事实"});self.invoke({"operation":"profiles.select","name":"品牌"})
        self.invoke({"operation":"schedule.create","title":"原活动","date":"2099-01-01","kind":"event"})
        selection={"platform":"weibo","title":"原热点"}
        selected=self.invoke({"operation":"trends.get",**selection},clock=1001)["value"]["entry"]
        self.assertEqual(selected["sourceUrl"],TREND_SOURCES["weibo"][0]);self.assertEqual(selected["url"],"https://example.com/story")
        a=self.invoke({"operation":"trends.saveIdea",**selection},clock=1001)["value"]["entry"]
        b=self.invoke({"operation":"trends.saveIdea",**selection},clock=1002)["value"]["entry"]
        self.assertEqual(a,b);self.assertEqual(a["source"],"https://example.com/story");self.assertIn(TREND_SOURCES["weibo"][0],a["note"]);self.assertIn("1000",a["note"])
        before=(self.workspace/"outputs/_ideas.json").read_bytes()
        prepared=self.invoke({"operation":"trends.prepare",**selection},clock=1301)["value"]
        self.assertEqual(prepared["kind"],"planning_task");self.assertEqual(prepared["profile"],"品牌")
        for value in ["原热点","https://example.com/story",TREND_SOURCES["weibo"][0],"1000","品牌事实",'"stale": true']: self.assertIn(value,prepared["prompt"])
        self.assertEqual((self.workspace/"outputs/_ideas.json").read_bytes(),before)
        self.assertEqual(len(self.invoke({"operation":"ideas.list"})["value"]["items"]),1)

    def test_invalid_source_cache_and_missing_selection_preserve_original(self):
        self.seed();self.invoke({"operation":"trends.list","platforms":"weibo"})
        self.assertIn("changed or is unavailable",self.invoke({"operation":"trends.saveIdea","platform":"weibo","title":"missing"},success=False))
        cache=self.workspace/".easel-studio/trends-cache.json";data=json.loads(cache.read_text());data["weibo"]["sourceUrl"]="http://127.0.0.1/private";cache.write_text(json.dumps(data));before=cache.read_bytes()
        self.assertIn("cache source",self.invoke({"operation":"trends.list"},success=False));self.assertEqual(cache.read_bytes(),before)
        self.assertFalse((self.workspace/"outputs/_ideas.json").exists())

    def test_malformed_provider_does_not_become_valid_data(self):
        # Upstream's parser keeps a titled entry but drops a non-string link.
        self.responses[TREND_SOURCES["zhihu"][0]]={"data":[{"title":"invalid","url":{"secret":"not a link"}}]}
        group=self.invoke({"operation":"trends.list","platforms":"zhihu"})["value"]["trends"][0]
        self.assertEqual(group["items"],[{"title":"invalid","hot":"","url":""}])
        self.assertNotIn("secret",json.dumps(group))
        self.responses[TREND_SOURCES["weibo"][0]]={"data":"not a list"}
        self.responses[TREND_SOURCES["weibo"][1]]={"data":"not a list"}
        group=self.invoke({"operation":"trends.list","platforms":"weibo"})["value"]["trends"][0]
        self.assertEqual(group["availability"],"unavailable");self.assertEqual(group["items"],[])

if __name__=="__main__":unittest.main()
