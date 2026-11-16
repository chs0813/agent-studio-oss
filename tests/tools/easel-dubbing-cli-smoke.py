"""Actual original cast and real Edge multi-voice synthesis; no paid/cloud quality assertion."""
import hashlib,json,os,subprocess,sys,tempfile,unittest
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
sys.dont_write_bytecode=True
BRIDGE=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
class Dubbing(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);(self.root/'inputs').mkdir()
  self.cast={'title':'公开合成测试','cast':[{'name':'旁白','role':'narrator','engine':'edge','voice':'zh-CN-YunyangNeural'},{'name':'林策','role':'male_lead','engine':'edge','voice':'zh-CN-YunxiNeural','archetype':'沉稳男声'},{'name':'苏晚','role':'female_lead','engine':'edge','voice':'zh-CN-XiaoxiaoNeural','archetype':'温柔女声'}]}
  self.lines={'lines':[{'speaker':'林策','text':'模块可以更换吗？','emotion':'惊讶','shot':1,'at':0.5},{'speaker':'苏晚','text':'可以，字幕时间需要保持。','emotion':'温柔','shot':2,'at':1}]}
  (self.root/'inputs/cast.json').write_text(json.dumps(self.cast,ensure_ascii=False));self.save_lines()
 def save_lines(self):(self.root/'inputs/lines.json').write_text(json.dumps(self.lines,ensure_ascii=False))
 def tearDown(self):self.tmp.cleanup()
 def call(self,fields,ok=True):
  request={'operation':'dubbing.run',**fields};p=subprocess.run([sys.executable,str(BRIDGE),'--workspace',str(self.root)],input=json.dumps(request),capture_output=True,text=True,env={**getattr(self,'transport_env',os.environ),'PYTHONDONTWRITEBYTECODE':'1'},cwd=self.root,timeout=180)
  if ok:self.assertEqual(p.returncode,0,p.stderr);return json.loads(p.stdout)['value']
  self.assertNotEqual(p.returncode,0);return p.stderr
 def source(self,mode,**fields):return {'mode':mode,'castPath':'inputs/cast.json','linesPath':'inputs/lines.json',**fields}
 def test_original_cast_versions_validation_plan_and_estimates(self):
  init=self.call({'mode':'cast-init','outputPath':'outputs/cast0.json','title':'公开测试'});self.assertEqual(json.loads((self.root/'outputs/cast0.json').read_text())['cast'][0]['name'],'旁白')
  before=hashlib.sha256((self.root/'outputs/cast0.json').read_bytes()).hexdigest();again=self.call({'mode':'cast-init','outputPath':'outputs/cast0.json'});self.assertFalse(again['data']['created']);self.assertEqual(again['artifacts'],[]);self.assertEqual(before,hashlib.sha256((self.root/'outputs/cast0.json').read_bytes()).hexdigest())
  self.call({'mode':'cast-add','castPath':'outputs/cast0.json','entry':self.cast['cast'][1],'outputPath':'outputs/cast1.json'});self.assertEqual(len(json.loads((self.root/'outputs/cast0.json').read_text())['cast']),1);self.assertEqual(len(json.loads((self.root/'outputs/cast1.json').read_text())['cast']),2)
  for mode in ['cast-list','cast-check']:self.call({'mode':mode,'castPath':'inputs/cast.json'})
  self.call(self.source('validate',groupOrder=[1,2]));plan=self.call(self.source('plan'));self.assertEqual([p['speaker'] for p in plan['data']['plan']],['林策','苏晚']);self.assertNotEqual(plan['data']['plan'][0]['rate'],plan['data']['plan'][1]['rate'])
  estimated=self.call({'mode':'shot-durations','linesPath':'inputs/lines.json','groupOrder':[1,2,3],'actionDurations':{'3':3}});self.assertEqual(estimated['durationAuthority'],'estimated')
  layout=self.call(self.source('layout',groupOrder=[1,2,3],lineDurations={'0':2,'1':2.5},clipDurations={'1':8,'2':8,'3':3}));self.assertEqual(layout['durationAuthority'],'provided');self.assertEqual(layout['data']['total'],19)
 def test_real_two_voices_measured_srt_and_grouped_action_track(self):
  value=self.call(self.source('dub',outputPath='outputs/voice.mp3',gap=.4));self.assertEqual(value['durationAuthority'],'measured');self.assertEqual(len(value['resolvedVoices']),2);self.assertEqual(len(value['lineReports']),2)
  for report in value['lineReports']:self.assertGreater(report['durationSec'],0);self.assertEqual(report['resolvedEngine'],'edge')
  srt=(self.root/'outputs/voice.srt').read_text();self.assertIn('林策：模块可以更换吗？',srt);self.assertIn('苏晚：可以，字幕时间需要保持。',srt)
  grouped=self.call(self.source('grouped',groupOrder=[1,2,3],clipDurations={'1':8,'2':8,'3':3},outputPath='outputs/grouped.mp3'));self.assertEqual(grouped['data']['duration'],19);self.assertEqual(len(grouped['artifacts']),3)
  timing=json.loads((self.root/'outputs/grouped.timing.json').read_text());self.assertEqual(timing['total'],19);self.assertAlmostEqual(timing['lines'][0]['start'],.5);self.assertAlmostEqual(timing['lines'][1]['start'],9)
  ff=HOST['speech_ffmpeg']();samples=subprocess.check_output([ff,'-v','error','-i',str(self.root/'outputs/grouped.mp3'),'-ss','16.2','-t','2','-f','f32le','-ac','1','-ar','8000','-']);self.assertEqual(samples,b'\0'*len(samples));self.assertGreater(len(samples),0)
 def test_invalid_cast_timeline_and_owner_do_not_publish(self):
  self.lines['lines'][0]['speaker']='未知角色';self.save_lines();self.call(self.source('validate'),False)
  for fields in [self.source('dub',agentId='other'),self.source('dub',castPath='../outside.json'),self.source('dub',gap=-1),{'mode':'cast-add','castPath':'inputs/cast.json','entry':{'name':'A','apiKey':'forbidden'}}]:self.call(fields,False)
  self.lines['lines'][0]['speaker']='林策';self.lines['lines'][0]['at']=-.5;self.save_lines();self.call(self.source('grouped',groupOrder=[1,2],clipDurations={'1':8,'2':8},outputPath='outputs/invalid.mp3'),False);self.assertFalse((self.root/'outputs/invalid.mp3').exists());self.assertFalse((self.root/'outputs/invalid.srt').exists())
 def test_original_selftest_and_empty_action_timeline(self):
  value=self.call({'mode':'selftest'});self.assertIn('selftest 通过',value['originalReport'])
  self.lines={'lines':[]};self.save_lines();empty=self.call(self.source('grouped',groupOrder=[1],clipDurations={'1':3},allowEmpty=True,outputPath='outputs/empty.mp3'));self.assertEqual(empty['resolvedVoices'],[]);self.assertEqual(len(empty['artifacts']),2);self.assertEqual(empty['emptySubtitle']['bytes'],0);self.assertEqual((self.root/'outputs/empty.srt').read_bytes(),b'')
 def test_real_missing_key_fallback_reports_actual_voice_and_closed_preflight(self):
  clean={k:v for k,v in os.environ.items() if not k.upper().endswith(('API_KEY','TOKEN','PASSWORD','SECRET')) and k!='VOICE_PROVIDER'};clean.update(ORCA_EASEL_VOICE_PROVIDER_VAULT=str(self.root/'missing-voice-vault.env'),ORCA_EASEL_VOICE_ENV_FILE=str(self.root/'missing-voice-host.env'));self.transport_env={**clean,'VOICE_PROVIDER':'minimax'}
  self.call(self.source('dub',outputPath='outputs/closed-denied.mp3'),False);self.assertFalse((self.root/'outputs/closed-denied.mp3').exists())
  self.transport_env=clean;self.cast['cast'][1].update(engine='clone',provider='minimax',voice=None,voice_id='unconfigured-test-voice');(self.root/'inputs/cast.json').write_text(json.dumps(self.cast,ensure_ascii=False))
  value=self.call(self.source('dub',outputPath='outputs/fallback.mp3'));report=value['lineReports'][0];self.assertEqual(report['requestedEngine'],'clone');self.assertEqual(report['resolvedEngine'],'edge');self.assertEqual(report['voice'],'zh-CN-YunyangNeural');self.assertNotIn('clone:unconfigured-test-voice',value['data']['voices']);self.assertIn('clone 失败回退 edge',value['diagnostics'])
 def test_registered_replacement_selected_failure_removal_and_restore(self):
  from types import ModuleType
  sys.path.insert(0,str(BRIDGE.parent))
  import content_dubbing,media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);module=ModuleType('easel_test_dubbing');calls=[]
  def adapter(paths,request):calls.append(request.copy());return content_dubbing.execute(paths,request)
  module.execute=adapter;sys.modules[module.__name__]=module;media_backends.BACKENDS['easel-test-dubbing']={**media_backends.BACKENDS['easel-multivoice'],'module':module.__name__}
  request={'operation':'dubbing.run','mode':'cast-init','title':'替换测试','outputPath':'outputs/replaced.json'}
  try:
   media_backends.configure(paths,{'operation':'media.bind','capability':'dubbing.run','backend':'easel-test-dubbing'});value=media_backends.execute(paths,request);self.assertEqual(value['backend']['id'],'easel-test-dubbing');self.assertEqual(len(calls),1);self.assertEqual(len(value['artifacts']),1)
   def failed(*args):raise ValueError('isolated selected dubbing failure')
   module.execute=failed
   with self.assertRaisesRegex(ValueError,'selected dubbing failure'):media_backends.execute(paths,request)
   media_backends.BACKENDS.pop('easel-test-dubbing')
   with self.assertRaises(ValueError):media_backends.execute(paths,request)
   media_backends.configure(paths,{'operation':'media.unbind','capability':'dubbing.run'});restored=media_backends.execute(paths,{**request,'outputPath':'outputs/restored.json'});self.assertEqual(restored['backend']['id'],'easel-multivoice');self.assertEqual(json.loads((self.root/'outputs/replaced.json').read_text()),json.loads((self.root/'outputs/restored.json').read_text()))
  finally:media_backends.BACKENDS.pop('easel-test-dubbing',None);sys.modules.pop(module.__name__,None)
 def test_nested_dubbing_respects_selected_tts_owner(self):
  from types import ModuleType
  sys.path.insert(0,str(BRIDGE.parent))
  import content_tts,media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);module=ModuleType('easel_test_nested_tts');calls=[]
  def adapter(paths,request):calls.append(request.copy());return content_tts.execute(paths,request)
  module.execute=adapter;sys.modules[module.__name__]=module;media_backends.BACKENDS['easel-test-nested-tts']={**media_backends.BACKENDS['easel-tts'],'module':module.__name__}
  try:
   media_backends.configure(paths,{'operation':'media.bind','capability':'tts.run','backend':'easel-test-nested-tts'});value=media_backends.execute(paths,{'operation':'dubbing.run',**self.source('dub',outputPath='outputs/nested.mp3')});self.assertEqual(len(calls),2);self.assertTrue(all(r['speechBackend']['id']=='easel-test-nested-tts' for r in value['lineReports']))
   def failed(*args):raise ValueError('isolated selected nested TTS failure')
   module.execute=failed
   with self.assertRaisesRegex(ValueError,'selected nested TTS failure'):media_backends.execute(paths,{'operation':'dubbing.run',**self.source('dub',outputPath='outputs/nested-failed.mp3')})
   self.assertFalse((self.root/'outputs/nested-failed.mp3').exists())
  finally:media_backends.configure(paths,{'operation':'media.unbind','capability':'tts.run'});media_backends.BACKENDS.pop('easel-test-nested-tts',None);sys.modules.pop(module.__name__,None)
 def test_actual_strict_overflow_and_overlap_cleanup(self):
  self.lines['lines'][0]['at']=7.9;self.save_lines();self.call(self.source('grouped',groupOrder=[1,2],clipDurations={'1':8,'2':8},outputPath='outputs/overflow.mp3'),False)
  self.assertFalse((self.root/'outputs/overflow.mp3').exists());self.assertFalse((self.root/'outputs/overflow.srt').exists());self.assertFalse((self.root/'outputs/overflow.timing.json').exists())
  self.lines['lines'][0]['at']=0;self.lines['lines'][1]['shot']=1;self.lines['lines'][1]['at']=.1;self.save_lines();self.call(self.source('grouped',groupOrder=[1],clipDurations={'1':8},outputPath='outputs/overlap.mp3'),False);self.assertFalse((self.root/'outputs/overlap.mp3').exists());self.assertFalse(list((self.root/'outputs').glob('.dubbing-*')))
 def test_explicit_no_speaker_caption_option_keeps_real_text(self):
  self.call(self.source('dub',withSpeaker=False,outputPath='outputs/plain.mp3'));srt=(self.root/'outputs/plain.srt').read_text();self.assertIn('模块可以更换吗？',srt);self.assertNotIn('林策：',srt)
if __name__=='__main__':unittest.main()
