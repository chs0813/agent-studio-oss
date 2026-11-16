"""Actual candidate timing, cuts, manifest publication and selected implementation boundaries."""
import hashlib,json,os,runpy,shutil,subprocess,sys,tempfile,unittest
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
sys.dont_write_bytecode=True
BRIDGE=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
TRACE=Path(__file__).with_name('easel-highlights-trace.py')
class Highlights(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);(self.root/'inputs').mkdir()
  ffmpeg=HOST['ffmpeg']()
  audio=r'0.02*sin(2*PI*300*t)+between(t\,1.8\,2.2)*0.7*sin(2*PI*600*t)+between(t\,6.8\,7.2)*0.9*sin(2*PI*900*t)'
  subprocess.run([ffmpeg,'-y','-f','lavfi','-i','testsrc2=s=160x90:r=12:d=10','-f','lavfi','-i','aevalsrc='+audio+':d=10:s=22050','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',str(self.root/'inputs/live.mp4')],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 def tearDown(self):self.tmp.cleanup()
 def call(self,fields,ok=True):
  r=subprocess.run([sys.executable,str(TRACE),str(BRIDGE),'--workspace',str(self.root)],input=json.dumps({'operation':'highlights.run',**fields}),capture_output=True,text=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'},timeout=60)
  if ok:self.assertEqual(r.returncode,0,r.stderr);return json.loads(r.stdout)['value']
  self.assertNotEqual(r.returncode,0);return r.stderr
 def test_energy_current_candidates_are_reused_by_cut(self):
  value=self.call({'mode':'energy','inputPath':'inputs/live.mp4','top':2,'clipLength':2,'minGap':3,'outputPath':'outputs/candidates.json'})
  candidates=json.loads((self.root/'outputs/candidates.json').read_text())['segments']
  self.assertEqual(len(candidates),2)
  for candidate,peak in zip(candidates,[2,7]):self.assertLessEqual(candidate['start'],peak);self.assertGreaterEqual(candidate['end'],peak)
  self.assertEqual(value['candidates'],candidates)
  cut=self.call({'mode':'cut','inputPath':'inputs/live.mp4','segmentsPath':'outputs/candidates.json','outputDir':'outputs/cuts','pad':0})
  self.assertEqual(len(cut['clips']),2);self.assertEqual(len(cut['artifacts']),3)
  manifest=json.loads((self.root/'outputs/cuts/highlights.json').read_text())
  for clip in manifest['clips']:self.assertTrue(Path(clip['file']).is_file());self.assertNotIn('.highlights-',clip['file'])
  self.assertEqual(cut['sources'][1]['sha256'],hashlib.sha256((self.root/'outputs/candidates.json').read_bytes()).hexdigest())
 def test_inline_padding_clamps_and_preserves_skipped_indices(self):
  value=self.call({'mode':'cut','inputPath':'inputs/live.mp4','segments':[{'start':-1,'end':1,'label':'开场'},{'start':4,'end':4.1},{'start':9,'end':15,'label':'结尾'}],'outputDir':'outputs/padded'})
  self.assertEqual([Path(c['file']).name for c in value['clips']],['highlight_01.mp4','highlight_02.mp4','highlight_03.mp4'])
  self.assertEqual(value['clips'][0]['start'],0);self.assertEqual(value['clips'][0]['end'],1.3)
  self.assertEqual(value['clips'][-1]['end'],10);self.assertEqual(value['clips'][-1]['label'],'结尾')
  skipped=self.call({'mode':'cut','inputPath':'inputs/live.mp4','segments':[{'start':4,'end':4.1},{'start':2,'end':3}],'pad':0,'outputDir':'outputs/skipped'})
  self.assertEqual(Path(skipped['clips'][0]['file']).name,'highlight_02.mp4')
 def test_invalid_sources_manifest_and_no_overwrite(self):
  base={'mode':'cut','inputPath':'inputs/live.mp4','segments':[{'start':0,'end':2}],'outputDir':'outputs/cuts'}
  (self.root/'inputs/bad.json').write_text('{');(self.root/'inputs/not-video.mp4').write_text('not media')
  outside=self.root.parent/(self.root.name+'-outside');outside.mkdir();(self.root/'inputs/link').symlink_to(outside,target_is_directory=True);(self.root/'outputs').mkdir();(self.root/'outputs/link').symlink_to(outside,target_is_directory=True)
  try:
   for fields in [{'workspacePath':'/tmp/other'},{'inputPath':'../outside.mp4'},{'inputPath':'inputs/not-video.mp4'},{'segments':[]},{'segments':None,'segmentsPath':'inputs/bad.json'},{'segments':None,'segmentsPath':'inputs/link/x.json'},{'outputDir':'inputs/cuts'},{'outputDir':'outputs/../inputs/cuts'},{'outputDir':'outputs/link'},{'pad':-1},{'reframeRatio':'2:1'},{'reframeMode':'track'},{'segments':[{'start':0,'end':float('nan')}]}]:
    with self.subTest(fields=fields):self.call({**base,**fields},False)
   self.call(base);self.call(base,False)
   self.assertFalse(any(p.name.startswith('.highlights-') for p in (self.root/'outputs').iterdir()))
  finally:outside.rmdir()
 def test_original_selftest_and_task_resources(self):
  r=self.call({'mode':'selftest'});self.assertIn('selftest 全部通过',r['originalReport']);self.assertEqual(r['artifacts'],[])
  r=subprocess.run([sys.executable,str(TRACE),str(BRIDGE),'--workspace',str(self.root)],input=json.dumps({'operation':'skills.prepare','name':'video-highlights','input':'真实高光切片','reference':'高光切片共享模块接线'}),capture_output=True,text=True,timeout=30)
  self.assertEqual(r.returncode,0,r.stderr);self.assertIn('easel_highlights',r.stdout);self.assertIn('highlight_cut.py',r.stdout)
 def test_all_original_modes_and_current_prior_reuse(self):
  source=runpy.run_path(str(Path(__file__).with_name('easel-highlights-fixtures.py')))['prepare'](self.root);rows=[]
  for case in source['cases']:
   with self.subTest(key=case['key']):rows.append({'key':case['key'],'envelope':{'value':self.call({k:v for k,v in case['request'].items() if k!='operation'})}})
  (self.root/'highlights-results.json').write_text(json.dumps({'results':rows},ensure_ascii=False))
  reused=[]
  for key,request in [('cut',{'operation':'video.run','mode':'cut','inputPath':'outputs/highlights/candidate-reuse/highlight_01.mp4','outputPath':'outputs/highlights-reuse/cut.mp4','parameters':{'start':.1,'end':.5,'reencode':True}}),('normalized',{'operation':'audio.run','mode':'normalize','inputPath':'outputs/highlights/prior-voiceover/highlight_01.mp4','outputPath':'outputs/highlights-reuse/normalized.wav'})]:
   reused.append({'key':key,'envelope':{'value':self.call(request)}})
  (self.root/'highlights-reuse.json').write_text(json.dumps({'results':reused},ensure_ascii=False))
  capture=os.environ.get('ORCA_EASEL_TEST_CAPTURE_WORKSPACE')
  if capture:shutil.copytree(self.root,Path(capture),dirs_exist_ok=True)
  subprocess.run([sys.executable,str(Path(__file__).with_name('verify-easel-highlights-outputs.py')),'--workspace',str(self.root),'--output',str(self.root/'independent-verification.json')],check=True)
 def test_prior_voiceover_case_contains_actual_audible_voice(self):
  import numpy as np
  source=runpy.run_path(str(Path(__file__).with_name('easel-highlights-fixtures.py')))['prepare'](self.root);case=next(c['request'] for c in source['cases'] if c['key']=='prior-voiceover');segment=case['segments'][0]
  samples=np.frombuffer(subprocess.check_output([HOST['ffmpeg'](),'-v','error','-ss',str(segment['start']),'-i',str(self.root/case['inputPath']),'-t',str(segment['end']-segment['start']),'-vn','-ac','1','-ar','8000','-f','f32le','-']),dtype='<f4')
  self.assertGreater(float(np.sqrt(np.mean(samples**2))),.01,'Voice reuse must contain audible source content, not the silent intro')
 def test_registered_replacement_failure_removal_and_restore(self):
  from types import ModuleType
  sys.path.insert(0,str(BRIDGE.parent))
  import content_highlights,media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);module=ModuleType('easel_test_highlights');calls=[]
  def adapter(paths,request):calls.append(request.copy());return content_highlights.execute(paths,request)
  module.execute=adapter;sys.modules[module.__name__]=module;media_backends.BACKENDS['easel-test-highlights']={**media_backends.BACKENDS['easel-highlights'],'module':module.__name__}
  request={'operation':'highlights.run','mode':'energy','inputPath':'inputs/live.mp4','top':1,'outputPath':'outputs/replaced.json'}
  try:
   media_backends.configure(paths,{'operation':'media.bind','capability':'highlights.run','backend':'easel-test-highlights'});value=media_backends.execute(paths,request);self.assertEqual(value['backend']['id'],'easel-test-highlights');self.assertEqual(len(calls),1)
   def failed(*args):raise ValueError('isolated selected highlights failure')
   module.execute=failed
   with self.assertRaisesRegex(ValueError,'selected highlights failure'):media_backends.execute(paths,request)
   media_backends.BACKENDS.pop('easel-test-highlights')
   with self.assertRaises(ValueError):media_backends.execute(paths,request)
   media_backends.configure(paths,{'operation':'media.unbind','capability':'highlights.run'});self.assertEqual(media_backends.execute(paths,{**request,'outputPath':'outputs/restored.json'})['backend']['id'],'easel-highlights')
  finally:media_backends.BACKENDS.pop('easel-test-highlights',None);sys.modules.pop(module.__name__,None)
 def test_silent_energy_and_actual_missing_library_publish_nothing(self):
  subprocess.run([HOST['ffmpeg'](),'-y','-i',str(self.root/'inputs/live.mp4'),'-af','volume=0','-c:v','copy',str(self.root/'inputs/muted.mp4')],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  self.call({'mode':'energy','inputPath':'inputs/muted.mp4'},False)
  r=subprocess.run(['/opt/homebrew/bin/python3.14',str(TRACE),str(BRIDGE),'--workspace',str(self.root)],input=json.dumps({'operation':'highlights.run','mode':'energy','inputPath':'inputs/live.mp4'}),capture_output=True,text=True,timeout=30)
  self.assertNotEqual(r.returncode,0);self.assertIn('librosa + numpy',r.stderr);self.assertFalse((self.root/'outputs/highlights/candidates.json').exists())
if __name__=='__main__':unittest.main()
