"""Real detected beat/build acceptance; generated fixture music is not natural business audio."""
import hashlib,json,os,subprocess,sys,tempfile,unittest,wave
from pathlib import Path
sys.dont_write_bytecode=True
import numpy as np
from PIL import Image

TRACE=Path(__file__).with_name('easel-beatsync-trace.py')
BRIDGE=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
class BeatSyncTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(prefix='easel-beatsync-');self.root=Path(self.tmp.name)
  inputs=self.root/'inputs';inputs.mkdir()
  sr=22050;t=np.arange(sr*8)/sr
  signal=.6*np.sin(2*np.pi*880*t)*np.exp(-16*np.mod(t,.5))
  with wave.open(str(inputs/'pulses.wav'),'wb') as wav:
   wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(sr);wav.writeframes((signal*32767).astype('<i2').tobytes())
  for name,color in [('red','red'),('blue','blue')]:Image.new('RGB',(320,240),color).save(inputs/(name+'.png'))
  self.before={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs.iterdir()}
 def tearDown(self):self.tmp.cleanup()
 def call(self,request,missing=False,ok=True):
  proc=subprocess.run([sys.executable,str(TRACE),str(BRIDGE),'--workspace',str(self.root)],input=json.dumps(request),capture_output=True,text=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1',**({'ORCA_EASEL_TEST_LIBROSA_FAIL':'1'} if missing else {})},timeout=180)
  if not ok:
   self.assertNotEqual(proc.returncode,0);return proc
  self.assertEqual(proc.returncode,0,proc.stderr)
  return json.loads(proc.stdout)['value']
 def test_real_detected_beats_are_not_uniform_fallback(self):
  value=self.call({'operation':'beatsync.run','mode':'beats','musicPath':'inputs/pulses.wav'})
  self.assertFalse(value['usedFallback']);self.assertGreater(len(value['beats']),8)
  self.assertAlmostEqual(value['tempo'],120,delta=3)
  self.assertEqual(value['artifacts'],[])
 def test_real_video_starts_at_zero_and_preserves_music_length(self):
  value=self.call({'operation':'beatsync.run','mode':'build','musicPath':'inputs/pulses.wav','inputPaths':['inputs/red.png','inputs/blue.png'],'parameters':{'size':'320x240','every':2,'effect':'none','maxDuration':4},'outputPath':'outputs/beat/show.mp4'})
  self.assertFalse(value['usedFallback']);self.assertEqual(value['segments'][0]['start'],0)
  self.assertAlmostEqual(value['outputInfo']['durationSeconds'],4,delta=.1)
  self.assertEqual(value['outputInfo']['width'],320);self.assertEqual(value['outputInfo']['height'],240)
  self.assertTrue(value['outputInfo']['hasAudio'])
  f=self.root/value['artifacts'][0]['path'];self.assertEqual(value['artifacts'][0]['sha256'],'sha256:'+hashlib.sha256(f.read_bytes()).hexdigest())
  self.assertEqual(self.before,{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (self.root/'inputs').iterdir()})

 def test_original_task_references_and_explicit_aspect_instructions(self):
  value=self.call({'operation':'skills.prepare','name':'beat-sync-video','input':'画幅320x240明确，执行卡点'})
  self.assertIn('节拍同步共享模块接线',value['prompt']);self.assertIn('beatsync.py',value['prompt'])
 def test_dependency_failure_reports_actual_uniform_fallback(self):
  value=self.call({'operation':'beatsync.run','mode':'beats','musicPath':'inputs/pulses.wav'},missing=True)
  self.assertTrue(value['usedFallback']);self.assertIn('explicit dependency-failure fixture',value['diagnostics'])
 def test_original_selftest_produces_no_delivery_artifact(self):
  value=self.call({'operation':'beatsync.run','mode':'selftest'})
  self.assertIn('selftest 全部通过',value['originalReport']);self.assertEqual(value['artifacts'],[])
 def test_directory_flash_short_video_and_silence_cases(self):
  from importlib.util import spec_from_file_location,module_from_spec
  spec=spec_from_file_location('beatfixtures',Path(__file__).with_name('easel-beatsync-fixtures.py'));fixtures=module_from_spec(spec);spec.loader.exec_module(fixtures)
  data=fixtures.prepare(self.root)
  spec=spec_from_file_location('beatverify',Path(__file__).with_name('verify-easel-beatsync-outputs.py'));verifier=module_from_spec(spec);spec.loader.exec_module(verifier)
  for case in data['cases']:
   with self.subTest(case=case['key']):
    value=self.call(case['request']);self.assertTrue(value['outputInfo']['hasAudio']);self.assertTrue(value['segments'])
    verifier.verify_one(self.root,case,value)
    self.assertAlmostEqual(value['outputInfo']['durationSeconds'],min(value['inputInfo']['durationSeconds'],case['request']['parameters']['maxDuration']),delta=.15)
    self.assertEqual(value['segments'][0]['start'],0)
    if case['key']=='fallback-silence':self.assertTrue(value['usedFallback'])
    elif case['key']!='prior-music-reuse':self.assertFalse(value['usedFallback'])
  for row in data['sources']:self.assertEqual(hashlib.sha256((self.root/row['path']).read_bytes()).hexdigest(),row['sha256'])
 def test_invalid_request_boundaries_and_failed_decode_publish_nothing(self):
  base={'operation':'beatsync.run','mode':'build','musicPath':'inputs/pulses.wav','inputPaths':['inputs/red.png'],'parameters':{'size':'320x240'},'outputPath':'outputs/bad.mp4'}
  bad=[{**base,'workspacePath':'/outside'},{**base,'mode':'other'},{**base,'parameters':[]},{**base,'parameters':{'size':'320x240','unknown':1}},{**base,'parameters':{}},{**base,'parameters':{'size':'wrong'}},{**base,'parameters':{'size':'321x240'}},{**base,'parameters':{'size':'320x240','every':True}},{**base,'parameters':{'size':'320x240','every':0}},{**base,'parameters':{'size':'320x240','effect':'other'}},{**base,'parameters':{'size':'320x240','maxDuration':-1}},{**base,'parameters':{'size':'320x240','fallbackInterval':0}},{**base,'inputPaths':[]},{**base,'inputPaths':['../outside.png']},{**base,'outputPath':'bad.mp4'},{**base,'outputPath':'outputs/bad.wav'},{**base,'imagesDir':'inputs/red.png'},{**base,'mode':'beats','parameters':{},'inputPaths':['inputs/red.png']},{'operation':'beatsync.run','mode':'selftest','musicPath':'inputs/pulses.wav'}]
  for request in bad:
   with self.subTest(request=request):self.call(request,ok=False)
  (self.root/'inputs/broken.wav').write_bytes(b'not audio')
  self.call({**base,'musicPath':'inputs/broken.wav'},ok=False)
  (self.root/'inputs/broken.png').write_bytes(b'not image')
  self.call({**base,'inputPaths':['inputs/broken.png']},ok=False)
  (self.root/'outputs').mkdir(exist_ok=True);out=self.root/'outputs/bad.mp4';out.write_bytes(b'owned')
  self.call(base,ok=False);self.assertEqual(out.read_bytes(),b'owned')
  self.assertFalse(any((self.root/'outputs').glob('.beatsync-*')))

 def test_registered_replacement_executes_and_failure_or_removal_never_falls_back(self):
  from types import ModuleType
  sys.path.insert(0,str(BRIDGE.parent))
  import content_beatsync,media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);module=ModuleType('easel_test_beatsync');calls=[]
  def adapter(paths,request):
   calls.append(request.copy());return content_beatsync.execute(paths,request)
  module.execute=adapter;sys.modules[module.__name__]=module
  descriptor={**media_backends.BACKENDS['easel-beatsync'],'module':module.__name__,'label':'isolated registered replacement'}
  media_backends.BACKENDS['easel-test-beatsync']=descriptor
  request={'operation':'beatsync.run','mode':'beats','musicPath':'inputs/pulses.wav'}
  try:
   media_backends.configure(paths,{'operation':'media.bind','capability':'beatsync.run','backend':'easel-test-beatsync'})
   value=media_backends.execute(paths,request)
   self.assertEqual(value['backend']['id'],'easel-test-beatsync');self.assertFalse(value['usedFallback']);self.assertEqual(len(calls),1)
   def failed(*args):raise ValueError('isolated selected backend failure')
   module.execute=failed
   with self.assertRaisesRegex(ValueError,'selected backend failure'):media_backends.execute(paths,request)
   media_backends.BACKENDS.pop('easel-test-beatsync')
   with self.assertRaises(ValueError):media_backends.execute(paths,request)
   media_backends.configure(paths,{'operation':'media.unbind','capability':'beatsync.run'})
   self.assertEqual(media_backends.execute(paths,request)['backend']['id'],'easel-beatsync')
  finally:
   media_backends.BACKENDS.pop('easel-test-beatsync',None);sys.modules.pop(module.__name__,None)

if __name__=='__main__':unittest.main()
