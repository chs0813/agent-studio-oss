"""Actual video-duration and source-bound deterministic chapter IO; test-authored timed fixtures."""
import hashlib,json,os,subprocess,sys,tempfile,unittest
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
sys.dont_write_bytecode=True
BRIDGE=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
class Chapters(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);(self.root/'inputs').mkdir();self.video=self.root/'inputs/video.mp4'
  subprocess.run([HOST['ffmpeg'](),'-v','error','-f','lavfi','-i','color=c=blue:s=160x90:r=1:d=40','-c:v','libx264',str(self.video)],check=True,timeout=30)
  self.segments=[{'index':1,'start':0,'end':4,'text':'明确本次教程目标'},{'index':2,'start':12.4,'end':16.4,'text':'演示音频处理步骤'},{'index':3,'start':25.1,'end':29.1,'text':'检查字幕产物时间'}]
  self.source={'source':str(self.video),'model':'test-authored-contract-fixture','language':'zh','duration_sec':40,'num_segments':3,'segments':self.segments};self.save()
  self.chapters=[{'start':c['start'],'title':c['text']} for c in self.segments]
 def save(self):(self.root/'inputs/transcript.json').write_text(json.dumps(self.source,ensure_ascii=False))
 def tearDown(self):self.tmp.cleanup()
 def call(self,patch=None,ok=True):
  request={'operation':'chapters.write','inputPath':'inputs/video.mp4','transcriptPath':'inputs/transcript.json','chapters':self.chapters,'platform':'youtube','topic':'tutorial',**(patch or {})}
  p=subprocess.run([sys.executable,str(BRIDGE),'--workspace',str(self.root)],input=json.dumps(request),capture_output=True,text=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'},timeout=40)
  if ok:self.assertEqual(p.returncode,0,p.stderr);return json.loads(p.stdout)['value']
  self.assertNotEqual(p.returncode,0);return p.stderr
 def test_original_three_files_platform_formats_and_real_duration(self):
  for platform in ['youtube','bilibili','general']:
   value=self.call({'platform':platform,'topic':platform});self.assertEqual(value['backend']['id'],'easel-chapters');self.assertAlmostEqual(value['durationSec'],40,places=1);self.assertEqual(len(value['artifacts']),3)
   folder=self.root/'outputs'/platform;self.assertEqual(json.loads((folder/'chapters.json').read_text()),self.chapters);self.assertEqual((folder/'transcript.txt').read_text().splitlines(),[c['text'] for c in self.segments]);self.assertEqual((folder/'chapters.txt').read_text().splitlines(),['00:00 明确本次教程目标','00:12 演示音频处理步骤','00:25 检查字幕产物时间'])
   for a in value['artifacts']:
    p=self.root/a['path'];self.assertEqual(a['sha256'],'sha256:'+hashlib.sha256(p.read_bytes()).hexdigest());self.assertEqual(a['bytes'],p.stat().st_size)
 def test_time_rules_source_bounds_and_youtube_minimum(self):
  for chapters in [[{'start':1,'title':'明确本次教程目标'},*self.chapters[1:]],self.chapters[:2],[self.chapters[0],{'start':5,'title':'演示音频处理步骤'},self.chapters[2]],[self.chapters[0],self.chapters[2],self.chapters[1]],[*self.chapters[:2],{'start':35,'title':'检查字幕产物时间'}]]:
   self.call({'chapters':chapters},False);self.assertFalse((self.root/'outputs/tutorial/chapters.txt').exists())
 def test_source_and_owner_failures_no_partial_publication(self):
  for patch in [{'inputPath':'../outside.mp4'},{'transcriptPath':'../outside.json'},{'topic':'../outside'},{'agentId':'other'},{'chapters':[{'start':False,'title':'明确本次教程目标'}]}]:self.call(patch,False)
  original=json.loads(json.dumps(self.source))
  for patch in [{'source':'/foreign/video.mp4'},{'segments':[]},{'duration_sec':400},{'segments':[{'index':1,'start':0,'end':90,'text':'越界时间轴测试'}]}]:
   self.source={**original,**patch};self.save();self.call(ok=False);self.assertFalse((self.root/'outputs/tutorial/chapters.json').exists())
  self.source=original;self.save();folder=self.root/'outputs/tutorial';folder.mkdir(parents=True);(folder/'transcript.txt').write_text('existing owner');self.call(ok=False);self.assertFalse((folder/'chapters.txt').exists());self.assertFalse((folder/'chapters.json').exists());self.assertEqual((folder/'transcript.txt').read_text(),'existing owner')
 def test_registered_replacement_and_restore_with_real_three_file_delivery(self):
  from types import ModuleType
  sys.path.insert(0,str(BRIDGE.parent))
  import content_chapters,media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);module=ModuleType('easel_test_chapters');calls=[]
  def adapter(paths,request):calls.append(request.copy());return content_chapters.execute(paths,request)
  module.execute=adapter;sys.modules[module.__name__]=module;media_backends.BACKENDS['easel-test-chapters']={**media_backends.BACKENDS['easel-chapters'],'module':module.__name__}
  request={'operation':'chapters.write','inputPath':'inputs/video.mp4','transcriptPath':'inputs/transcript.json','chapters':self.chapters,'platform':'youtube','topic':'replacement'}
  try:
   media_backends.configure(paths,{'operation':'media.bind','capability':'chapters.write','backend':'easel-test-chapters'});value=media_backends.execute(paths,request);self.assertEqual(value['backend']['id'],'easel-test-chapters');self.assertEqual(len(calls),1);self.assertEqual(len(value['artifacts']),3)
   def failed(*args):raise ValueError('isolated selected chapter failure')
   module.execute=failed
   with self.assertRaisesRegex(ValueError,'selected chapter failure'):media_backends.execute(paths,request)
   media_backends.BACKENDS.pop('easel-test-chapters')
   with self.assertRaises(ValueError):media_backends.execute(paths,request)
   media_backends.configure(paths,{'operation':'media.unbind','capability':'chapters.write'});restored=media_backends.execute(paths,{**request,'topic':'restored'});self.assertEqual(restored['backend']['id'],'easel-chapters');self.assertEqual(restored['chapters'],value['chapters'])
  finally:media_backends.BACKENDS.pop('easel-test-chapters',None);sys.modules.pop(module.__name__,None)
if __name__=='__main__':unittest.main()
