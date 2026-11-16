"""Real original slideshow media; synthetic fixtures do not prove natural business quality."""
import hashlib,json,os,subprocess,sys,tempfile,unittest
from pathlib import Path
from PIL import Image
sys.dont_write_bytecode=True
TRACE=Path(__file__).with_name('easel-slideshow-trace.py')
BRIDGE=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
class SlideshowTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(prefix='easel-slideshow-');self.root=Path(self.tmp.name)
  inputs=self.root/'inputs';inputs.mkdir()
  for name,color in [('red','red'),('blue','blue')]:Image.new('RGB',(320,240),color).save(inputs/(name+'.png'))
  self.hashes={p:hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs.iterdir()}
 def tearDown(self):self.tmp.cleanup()
 def call(self,request,ok=True):
  p=subprocess.run([sys.executable,str(TRACE),str(BRIDGE),'--workspace',str(self.root)],input=json.dumps(request),capture_output=True,text=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'},timeout=180)
  if not ok:
   self.assertNotEqual(p.returncode,0);return p
  self.assertEqual(p.returncode,0,p.stderr);return json.loads(p.stdout)['value']
 def test_original_real_hard_cut_and_silent_audio(self):
  value=self.call({'operation':'slideshow.run','mode':'build','inputPaths':['inputs/red.png','inputs/blue.png'],'parameters':{'size':'320x240','per':1,'transition':'none','noKenburns':True},'outputPath':'outputs/show/video.mp4'})
  self.assertEqual(value['sourceAuthority'],'shared/scripts/slideshow.py');self.assertEqual(value['imageCount'],2)
  self.assertAlmostEqual(value['outputInfo']['durationSeconds'],2,delta=.12)
  self.assertEqual(value['outputInfo']['width'],320);self.assertTrue(value['outputInfo']['hasAudio'])
  out=self.root/value['artifacts'][0]['path'];self.assertEqual(value['artifacts'][0]['sha256'],'sha256:'+hashlib.sha256(out.read_bytes()).hexdigest())
  for p,h in self.hashes.items():self.assertEqual(hashlib.sha256(p.read_bytes()).hexdigest(),h)
 def test_missing_aspect_is_a_specific_failure_without_delivery(self):
  failure=self.call({'operation':'slideshow.run','mode':'build','inputPaths':['inputs/red.png']},ok=False)
  self.assertIn('explicit size',failure.stderr)
  self.assertFalse((self.root/'outputs').exists())
 def test_declared_formats_transitions_and_real_prior_audio(self):
  fixture=Path(__file__).with_name('easel-slideshow-fixtures.py')
  subprocess.run([sys.executable,str(fixture),'--workspace',str(self.root/'full')],check=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
  original_root=self.root;self.root=self.root/'full';rows=[]
  try:
   source=json.loads((self.root/'slideshow-source.json').read_text())
   for case in source['cases']:
    with self.subTest(case=case['key']):rows.append({'key':case['key'],'envelope':{'value':self.call(case['request'])}})
   (self.root/'slideshow-results.json').write_text(json.dumps({'results':rows}))
   subprocess.run([sys.executable,str(Path(__file__).with_name('verify-easel-slideshow-outputs.py')),'--workspace',str(self.root)],check=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
  finally:self.root=original_root
 def test_original_selftest_is_internal_not_business_delivery(self):
  value=self.call({'operation':'slideshow.run','mode':'selftest'})
  self.assertIn('selftest 全部通过',value['originalReport']);self.assertEqual(value['artifacts'],[])
  self.assertFalse((self.root/'outputs').exists())
 def test_invalid_inputs_no_overwrite_and_no_temporary_delivery(self):
  (self.root/'inputs/bad.png').write_bytes(b'not PNG');(self.root/'inputs/bad.wav').write_bytes(b'not WAV')
  base={'operation':'slideshow.run','mode':'build','inputPaths':['inputs/red.png'],'parameters':{'size':'320x240'},'outputPath':'outputs/show/video.mp4'}
  cases=[{**base,'parameters':{}},{**base,'parameters':{'size':'321x240'}},{**base,'inputPaths':[]},{**base,'inputPaths':['inputs/bad.png']},{**base,'bgmPath':'inputs/bad.wav'},{**base,'fontPath':'inputs/missing.ttf'},{**base,'captionsFile':'inputs/missing.txt'},{**base,'inputPaths':['../outside.png']},{**base,'outputPath':'inputs/out.mp4'},{**base,'outputPath':'outputs/show/a.wav'},{**base,'workspacePath':'/other'},{**base,'sourceAuthority':'fake'},{'operation':'slideshow.run','mode':'selftest','parameters':{}}]
  for parameters in [{'size':'320x240','per':True},{'size':'320x240','per':0},{'size':'320x240','transDuration':-1},{'size':'320x240','bgmVolume':-1},{'size':'320x240','transition':'fake'},{'size':'320x240','fit':'fake'},{'size':'320x240','captions':[]},{'size':'320x240','noKenburns':1},{'size':'320x240','unknown':1}]:cases.append({**base,'parameters':parameters})
  for request in cases:
   with self.subTest(request=request):self.call(request,ok=False)
  value=self.call({**base,'parameters':{'size':'320x240','per':.8,'transition':'none','noKenburns':True}});out=self.root/value['artifacts'][0]['path'];before=out.read_bytes();self.call(base,ok=False);self.assertEqual(out.read_bytes(),before)
  self.assertFalse(any(p.name.startswith('.slideshow-') for p in (self.root/'outputs').rglob('*')))
 def test_skill_prepare_retains_original_resource_and_registered_instruction(self):
  value=self.call({'operation':'skills.prepare','name':'slideshow-video','input':'明确320x240相册'})
  self.assertIn('图片相册共享模块接线',value['prompt']);self.assertIn('slideshow.py',value['prompt'])
 def test_registered_replacement_executes_and_failure_or_removal_never_falls_back(self):
  from types import ModuleType
  sys.path.insert(0,str(BRIDGE.parent))
  import content_slideshow,media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);module=ModuleType('easel_test_slideshow');calls=[]
  def adapter(paths,request):
   calls.append(request.copy());return content_slideshow.execute(paths,request)
  module.execute=adapter;sys.modules[module.__name__]=module
  descriptor={**media_backends.BACKENDS['easel-slideshow'],'module':module.__name__,'label':'isolated registered replacement'}
  media_backends.BACKENDS['easel-test-slideshow']=descriptor
  request={'operation':'slideshow.run','mode':'build','inputPaths':['inputs/red.png'],'parameters':{'size':'320x240','per':.8,'transition':'none','noKenburns':True},'outputPath':'outputs/replacement.mp4'}
  try:
   media_backends.configure(paths,{'operation':'media.bind','capability':'slideshow.run','backend':'easel-test-slideshow'})
   value=media_backends.execute(paths,request)
   self.assertEqual(value['backend']['id'],'easel-test-slideshow');self.assertEqual(value['imageCount'],1);self.assertEqual(len(calls),1)
   def failed(*args):raise ValueError('isolated selected backend failure')
   module.execute=failed
   with self.assertRaisesRegex(ValueError,'selected backend failure'):media_backends.execute(paths,request)
   media_backends.BACKENDS.pop('easel-test-slideshow')
   with self.assertRaises(ValueError):media_backends.execute(paths,request)
   media_backends.configure(paths,{'operation':'media.unbind','capability':'slideshow.run'})
   self.assertEqual(media_backends.execute(paths,{**request,'outputPath':'outputs/restored.mp4'})['backend']['id'],'easel-slideshow')
  finally:
   media_backends.BACKENDS.pop('easel-test-slideshow',None);sys.modules.pop(module.__name__,None)
 def test_literal_caption_punctuation_is_rendered_without_filter_errors(self):
  value=self.call({'operation':'slideshow.run','mode':'build','inputPaths':['inputs/red.png'],'parameters':{'size':'320x240','per':.8,'transition':'none','noKenburns':True,'captions':"第一张: 50% '原样', [字幕]"},'outputPath':'outputs/literal.mp4'})
  self.assertNotIn('Stray %',value['diagnostics']);self.assertNotIn('Error',value['diagnostics'])
 def test_explicit_workspace_font_with_filter_punctuation(self):
  import shutil
  font=self.root/"inputs/font:[本机], '原样'.ttc"
  shutil.copyfile('/System/Library/Fonts/Hiragino Sans GB.ttc',font)
  value=self.call({'operation':'slideshow.run','mode':'build','inputPaths':['inputs/red.png'],'fontPath':str(font.relative_to(self.root)),'parameters':{'size':'320x240','per':.8,'noKenburns':True,'captions':'中文: 50% 原样'},'outputPath':'outputs/font.mp4'})
  self.assertEqual(value['fontInfo']['sha256'],hashlib.sha256(font.read_bytes()).hexdigest())
if __name__=='__main__':unittest.main()
