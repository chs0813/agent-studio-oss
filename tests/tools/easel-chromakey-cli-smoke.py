"""Real chromakey media; synthetic subjects do not certify natural camera footage quality."""
import hashlib,json,os,signal,subprocess,sys,tempfile,unittest
from pathlib import Path
sys.dont_write_bytecode=True
TRACE=Path(__file__).with_name('easel-chromakey-trace.py')
BRIDGE=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
FFMPEG=os.environ.get('ORCA_EASEL_VIDEO_FFMPEG','ffmpeg')
class ChromaKeyTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(prefix='easel-chromakey-');self.root=Path(self.tmp.name);inputs=self.root/'inputs';inputs.mkdir()
  subprocess.run([FFMPEG,'-v','error','-y','-f','lavfi','-i','color=c=0x00ff00:s=320x240:r=30:d=1.2','-f','lavfi','-i','sine=frequency=440:sample_rate=44100:duration=1.2','-vf','drawbox=x=100:y=70:w=120:h=100:color=red:t=fill','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',str(inputs/'green.mp4')],check=True,timeout=30)
  self.before=hashlib.sha256((inputs/'green.mp4').read_bytes()).hexdigest()
 def tearDown(self):self.tmp.cleanup()
 def call(self,request,ok=True):
  p=subprocess.Popen([sys.executable,str(TRACE),str(BRIDGE),'--workspace',str(self.root)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'},start_new_session=True)
  try:stdout,stderr=p.communicate(json.dumps(request),timeout=30)
  except subprocess.TimeoutExpired:
   os.killpg(p.pid,signal.SIGTERM);stdout,stderr=p.communicate(timeout=5)
   self.fail('Owned chromakey test group timed out30s and exited '+str(p.returncode)+'; '+stderr[-300:])
  p.stdout=stdout;p.stderr=stderr
  if not ok:
   self.assertNotEqual(p.returncode,0);return p
  self.assertEqual(p.returncode,0,p.stderr);return json.loads(p.stdout)['value']
 def test_real_green_to_blue_preserves_subject_audio_and_source(self):
  value=self.call({'operation':'chromakey.run','mode':'key','inputPath':'inputs/green.mp4','background':{'kind':'color','color':'blue'},'outputPath':'outputs/key/result.mp4'})
  self.assertEqual(value['sourceAuthority'],'shared/scripts/chromakey.py');self.assertEqual(value['outputInfo']['width'],320);self.assertTrue(value['outputInfo']['hasAudio'])
  self.assertAlmostEqual(value['outputInfo']['durationSeconds'],1.2,delta=.12)
  path=self.root/value['artifacts'][0]['path'];self.assertEqual(value['artifacts'][0]['sha256'],'sha256:'+hashlib.sha256(path.read_bytes()).hexdigest())
  raw=subprocess.check_output([FFMPEG,'-v','error','-i',str(path),'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-']);center=raw[(120*320+160)*3:(120*320+160)*3+3];corner=raw[(20*320+20)*3:(20*320+20)*3+3]
  self.assertGreater(center[0],220);self.assertGreater(corner[2],220);self.assertLess(corner[1],20)
  self.assertEqual(hashlib.sha256((self.root/'inputs/green.mp4').read_bytes()).hexdigest(),self.before)
 def test_background_is_required_without_creating_delivery(self):
  p=self.call({'operation':'chromakey.run','mode':'key','inputPath':'inputs/green.mp4'},ok=False)
  self.assertIn('background',p.stderr);self.assertFalse((self.root/'outputs').exists())
 def test_blue_and_red_screens_preserve_legitimate_green_subject(self):
  for screen in ['0x0000ff','0xff0000']:
   with self.subTest(screen=screen):
    fg=self.root/'inputs'/('foreground-'+screen+'.mp4')
    subprocess.run([FFMPEG,'-v','error','-y','-f','lavfi','-i','color=c='+screen+':s=320x240:r=30:d=1.2','-vf','drawbox=x=100:y=70:w=120:h=100:color=0x00ff00:t=fill','-c:v','libx264','-pix_fmt','yuv420p',str(fg)],check=True,timeout=30)
    before=subprocess.check_output([FFMPEG,'-v','error','-i',str(fg),'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-']);index=(120*320+160)*3;self.assertGreater(before[index+1],220)
    value=self.call({'operation':'chromakey.run','mode':'key','inputPath':str(fg.relative_to(self.root)),'background':{'kind':'color','color':'white'},'parameters':{'color':screen},'outputPath':'outputs/'+screen+'.mp4'})
    after=subprocess.check_output([FFMPEG,'-v','error','-i',str(self.root/value['artifacts'][0]['path']),'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'])
    self.assertGreater(after[index+1],220)
 def test_all_declared_background_formats_and_actual_producer_inputs(self):
  full=self.root/'full';subprocess.run([sys.executable,str(Path(__file__).with_name('easel-chromakey-fixtures.py')),'--workspace',str(full)],check=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
  original=self.root;self.root=full;rows=[]
  try:
   source=json.loads((full/'chromakey-source.json').read_text())
   for case in source['cases']:
    with self.subTest(case=case['key']):rows.append({'key':case['key'],'envelope':{'value':self.call(case['request'])}})
   (full/'chromakey-results.json').write_text(json.dumps({'results':rows}))
   if os.environ.get('ORCA_EASEL_TEST_CAPTURE_WORKSPACE'):
    import shutil
    shutil.copytree(full,os.environ['ORCA_EASEL_TEST_CAPTURE_WORKSPACE'],dirs_exist_ok=True)
   subprocess.run([sys.executable,str(Path(__file__).with_name('verify-easel-chromakey-outputs.py')),'--workspace',str(full)],check=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
  finally:self.root=original
 def test_original_selftest_is_not_business_delivery(self):
  value=self.call({'operation':'chromakey.run','mode':'selftest'})
  self.assertIn('selftest 全部通过',value['originalReport']);self.assertEqual(value['artifacts'],[])
 def test_skill_prepare_uses_original_resource_and_current_registry_instruction(self):
  value=self.call({'operation':'skills.prepare','name':'green-screen','input':'前景和蓝色纯色背景合成'})
  self.assertIn('绿幕抠像共享模块接线',value['prompt']);self.assertIn('chromakey.py',value['prompt'])
 def test_invalid_inputs_no_overwrite_and_failed_publication_cleanup(self):
  (self.root/'inputs/bad.mp4').write_bytes(b'not video');(self.root/'inputs/bad.png').write_bytes(b'not PNG')
  base={'operation':'chromakey.run','mode':'key','inputPath':'inputs/green.mp4','background':{'kind':'color','color':'blue'},'outputPath':'outputs/key/result.mp4'}
  cases=[{**base,'background':{}},{**base,'background':{'kind':'blur','path':'bg.png'}},{**base,'background':{'kind':'color','color':'blue;null[out]'}},{**base,'background':{'kind':'image','path':'inputs/bad.png'}},{**base,'background':{'kind':'video','path':'inputs/bad.mp4'}},{**base,'background':{'kind':'image','path':'inputs/green.mp4'}},{**base,'inputPath':'inputs/bad.mp4'},{**base,'inputPath':'../outside.mp4'},{**base,'outputPath':'inputs/out.mp4'},{**base,'outputPath':'outputs/out.wav'},{**base,'workspacePath':'/other'},{**base,'sourceAuthority':'fake'},{'operation':'chromakey.run','mode':'selftest','inputPath':'inputs/green.mp4'}]
  for params in [{'color':'unknownFFmpegColor'},{'color':'red;movie=http'},{'similarity':0},{'similarity':2},{'similarity':True},{'blend':-1},{'blend':2},{'blurSigma':1025},{'blurSigma':1.5},{'blurSigma':True},{'unknown':1}]:cases.append({**base,'parameters':params})
  for request in cases:
   with self.subTest(request=request):self.call(request,ok=False)
  value=self.call(base);out=self.root/value['artifacts'][0]['path'];before=out.read_bytes();self.call(base,ok=False);self.assertEqual(out.read_bytes(),before)
  self.assertFalse(any(p.name.startswith('.chromakey-') for p in (self.root/'outputs').rglob('*')))
 def test_registered_replacement_executes_and_failure_or_removal_never_falls_back(self):
  from types import ModuleType
  sys.path.insert(0,str(BRIDGE.parent))
  import content_chromakey,media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);module=ModuleType('easel_test_chromakey');calls=[]
  def adapter(paths,request):
   calls.append(request.copy());return content_chromakey.execute(paths,request)
  module.execute=adapter;sys.modules[module.__name__]=module
  descriptor={**media_backends.BACKENDS['easel-chromakey'],'module':module.__name__,'label':'isolated registered replacement'}
  media_backends.BACKENDS['easel-test-chromakey']=descriptor
  request={'operation':'chromakey.run','mode':'key','inputPath':'inputs/green.mp4','background':{'kind':'color','color':'blue'},'outputPath':'outputs/replacement.mp4'}
  try:
   media_backends.configure(paths,{'operation':'media.bind','capability':'chromakey.run','backend':'easel-test-chromakey'})
   value=media_backends.execute(paths,request)
   self.assertEqual(value['backend']['id'],'easel-test-chromakey');self.assertTrue(value['outputInfo']['hasAudio']);self.assertEqual(len(calls),1)
   def failed(*args):raise ValueError('isolated selected backend failure')
   module.execute=failed
   with self.assertRaisesRegex(ValueError,'selected backend failure'):media_backends.execute(paths,request)
   media_backends.BACKENDS.pop('easel-test-chromakey')
   with self.assertRaises(ValueError):media_backends.execute(paths,request)
   media_backends.configure(paths,{'operation':'media.unbind','capability':'chromakey.run'})
   self.assertEqual(media_backends.execute(paths,{**request,'outputPath':'outputs/restored.mp4'})['backend']['id'],'easel-chromakey')
  finally:
   media_backends.BACKENDS.pop('easel-test-chromakey',None);sys.modules.pop(module.__name__,None)
if __name__=='__main__':unittest.main()
