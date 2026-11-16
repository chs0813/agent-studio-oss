"""Original offline business commands and real protocol: no fake successful cloud cloning."""
import json,os,subprocess,sys,tempfile,unittest
from pathlib import Path
sys.dont_write_bytecode=True
BRIDGE=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
class VoiceClone(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);(self.root/'inputs').mkdir()
  self.env={k:v for k,v in os.environ.items() if not k.upper().endswith(('API_KEY','TOKEN','PASSWORD','SECRET')) and not k.startswith(('VOICE_','MINIMAX_','GEMINI_','DASHSCOPE_','FISH_'))}
  self.env.update(ORCA_EASEL_VOICE_PROVIDER_VAULT=str(self.root/'missing.env'),ORCA_EASEL_VOICE_ENV_FILE=str(self.root/'missing-host.env'),PYTHONDONTWRITEBYTECODE='1')
 def tearDown(self):self.tmp.cleanup()
 def call(self,fields,ok=True):
  p=subprocess.run([sys.executable,str(BRIDGE),'--workspace',str(self.root)],input=json.dumps({'operation':'voice.clone',**fields}),capture_output=True,text=True,env=self.env,cwd=self.root,timeout=180)
  if ok:self.assertEqual(p.returncode,0,p.stderr);return json.loads(p.stdout)['value']
  self.assertNotEqual(p.returncode,0);return p.stderr
 def test_original_preset_provider_defaults_remain_available(self):
  from unittest.mock import patch
  sys.path.insert(0,str(BRIDGE.parent));import content_voice_clone
  from content_paths import ContentPaths
  ff=self.env.get('ORCA_EASEL_TTS_FFMPEG','ffmpeg');sample=self.root/'inputs/default-preset.wav';subprocess.run([ff,'-v','error','-f','lavfi','-i','sine=frequency=880:sample_rate=24000:duration=1','-c:a','pcm_s16le',str(sample)],check=True)
  vault=self.root/'preset.env';vault.write_text('GEMINI_API_KEY=private-protocol-placeholder\nVOICE_API_KEY=private-protocol-placeholder\nVOICE_BASE_URL=https://example.invalid/v1\n')
  def fixture(ns,request,events):
   def clone(args):Path(args.output).write_bytes(sample.read_bytes());return 0
   ns['cmd_clone']=clone
  with patch.dict(os.environ,{**self.env,'ORCA_EASEL_VOICE_PROVIDER_VAULT':str(vault)},clear=True),patch.object(content_voice_clone,'bind',fixture):
   for provider,voice in [('gemini','Kore'),('openai-compatible','alloy')]:
    value=content_voice_clone.execute(ContentPaths(self.root),{'operation':'voice.clone','mode':'clone','provider':provider,'text':'原接口默认音色协议夹具。','outputPath':'outputs/'+provider+'.wav'})
    self.assertEqual(value['data']['voiceId'],voice);self.assertIsNone(value['data']['requestedVoiceId']);self.assertFalse(value['data']['sampleCloningVerified'])
 def test_original_selftest_and_configuration_checks_without_network(self):
  result=self.call({'mode':'selftest'});self.assertIn('selftest 通过',result['originalReport']);self.assertEqual(result['artifacts'],[])
  values=self.call({'mode':'providers'});self.assertEqual(len(values['data']['providers']),5);self.assertFalse(values['data']['accessVerified'])
  for provider in ['minimax','dashscope','fish-audio','openai-compatible','gemini']:
   value=self.call({'mode':'check','provider':provider});self.assertFalse(value['data']['configured']);self.assertTrue(value['data']['missingFields']);self.assertEqual(value['executedRequests'],[])
 def test_canonical_credentials_presence_without_leak_or_global_mutation(self):
  key='private-contract-placeholder-not-a-real-key';vault=self.root/'private.env';vault.write_text('MINIMAX_API_KEY='+key+'\n');self.env['ORCA_EASEL_VOICE_PROVIDER_VAULT']=str(vault)
  value=self.call({'mode':'check','provider':'minimax'});self.assertTrue(value['data']['configured']);self.assertNotIn('MINIMAX_GROUP_ID',value['data']['requiredFields']);self.assertNotIn(key,json.dumps(value));self.assertFalse(value['data']['accessVerified'])
 def test_invalid_requests_do_not_publish_or_contact_provider(self):
  for fields in [{'mode':'clone','provider':'minimax','voiceId':'voice','text':'测试','outputPath':'outputs/voice.mp3'}, {'mode':'enroll','provider':'minimax','samplePath':'../outside.wav','name':'StudioVoice001','outputPath':'outputs/enroll.json'}, {'mode':'check','provider':'minimax','apiKey':'forbidden'}, {'mode':'enroll','provider':'gemini','samplePath':'inputs/voice.wav','outputPath':'outputs/enroll.json'}]:
   self.call(fields,False)
  self.assertFalse((self.root/'outputs/voice.mp3').exists());self.assertFalse((self.root/'outputs/enroll.json').exists())
 def test_nested_dubbing_honors_selected_voice_backend_without_fallback(self):
  import types
  from unittest.mock import patch
  sys.path.insert(0,str(BRIDGE.parent));import media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);calls=[]
  cast={'cast':[{'name':'旁白','role':'narrator','engine':'clone','provider':'minimax','voice_id':'public-test-voice','voice':'zh-CN-YunyangNeural'}]};(self.root/'inputs/cast.json').write_text(json.dumps(cast));(self.root/'inputs/lines.json').write_text(json.dumps({'lines':[{'speaker':'旁白','text':'更换声音模块。'}]}))
  alternate=types.ModuleType('easel_test_voice_adapter')
  def fail(paths,request):calls.append(request);raise ValueError('selected voice failure')
  alternate.execute=fail
  with patch.dict(sys.modules,{'easel_test_voice_adapter':alternate}),patch.dict(media_backends.BACKENDS,{'test-voice':{'capability':'voice.clone','label':'Contract replacement','module':'easel_test_voice_adapter','entry':'execute','sources':['shared/scripts/voice_clone.py']}}):
   media_backends.configure(paths,{'operation':'media.bind','capability':'voice.clone','backend':'test-voice'})
   with self.assertRaisesRegex(ValueError,'selected voice failure'):media_backends.execute(paths,{'operation':'dubbing.run','mode':'dub','castPath':'inputs/cast.json','linesPath':'inputs/lines.json','outputPath':'outputs/voice.mp3','allowEdge':True})
   self.assertEqual(len(calls),1);self.assertFalse((self.root/'outputs/voice.mp3').exists())
 def test_actual_sample_enrollment_review_and_rejection_before_upload(self):
  import hashlib
  ff=self.env.get('ORCA_EASEL_TTS_FFMPEG','ffmpeg');sample=self.root/'inputs/sample.wav'
  subprocess.run([ff,'-v','error','-f','lavfi','-i','anullsrc=r=24000:cl=mono','-t','10','-c:a','pcm_s16le',str(sample)],check=True)
  before=hashlib.sha256(sample.read_bytes()).hexdigest();fields={'mode':'enroll-plan','provider':'minimax','samplePath':'inputs/sample.wav','name':'StudioVoice001','outputPath':'outputs/enroll-plan.json'}
  value=self.call(fields);self.assertFalse(value['data']['externalExecuted']);self.assertEqual(value['data']['sample']['sha256'],before);self.assertEqual(value['data']['sample']['durationSec'],10);self.assertEqual(len(value['artifacts']),1);self.assertEqual(value['executedRequests'],[])
  self.assertEqual(json.loads((self.root/'outputs/enroll-plan.json').read_text()),value['data'])
  self.call({**fields,'mode':'enroll','outputPath':'outputs/enroll.json'},False)
  self.call({**fields,'name':'bad','outputPath':'outputs/bad.json'},False)
  self.assertFalse((self.root/'outputs/enroll.json').exists());self.assertFalse((self.root/'outputs/bad.json').exists());self.assertEqual(hashlib.sha256(sample.read_bytes()).hexdigest(),before)
 def test_nested_closed_tts_honors_selected_voice_backend(self):
  import types
  from unittest.mock import patch
  sys.path.insert(0,str(BRIDGE.parent));import media_backends
  from content_paths import ContentPaths
  paths=ContentPaths(self.root);calls=[];module=types.ModuleType('easel_test_closed_voice_adapter')
  def fail(paths,request):calls.append(request);raise ValueError('selected closed voice failure')
  module.execute=fail
  with patch.dict(os.environ,{'VOICE_PROVIDER':'minimax'}),patch.dict(sys.modules,{'easel_test_closed_voice_adapter':module}),patch.dict(media_backends.BACKENDS,{'test-closed-voice':{'capability':'voice.clone','label':'Contract replacement','module':'easel_test_closed_voice_adapter','entry':'execute','sources':['shared/scripts/voice_clone.py']}}):
   media_backends.configure(paths,{'operation':'media.bind','capability':'voice.clone','backend':'test-closed-voice'})
   with self.assertRaisesRegex(ValueError,'selected closed voice failure'):media_backends.execute(paths,{'operation':'tts.run','mode':'speak','text':'模块选择应保持。','parameters':{'engine':'closed','voice':'male-qn-qingse'},'outputPath':'outputs/closed.mp3'})
   self.assertEqual(len(calls),1);self.assertEqual(calls[0].get('voiceId'),'male-qn-qingse');self.assertFalse((self.root/'outputs/closed.mp3').exists())
 def test_selected_closed_voice_fixture_preserves_single_clip_and_subtitle(self):
  import types
  from unittest.mock import patch
  sys.path.insert(0,str(BRIDGE.parent));import media_backends
  from content_paths import ContentPaths
  ff=self.env.get('ORCA_EASEL_TTS_FFMPEG','ffmpeg');sample=self.root/'inputs/protocol-single.mp3';subprocess.run([ff,'-v','error','-f','lavfi','-i','sine=frequency=880:sample_rate=24000:duration=1','-c:a','libmp3lame',str(sample)],check=True)
  calls=[];module=types.ModuleType('easel_test_single_clip_voice')
  def fixture(paths,request):
   calls.append(request);output=paths.workspace/request['outputPath'];output.parent.mkdir(parents=True,exist_ok=True);output.write_bytes(sample.read_bytes());return {'kind':'voice','status':'passed','data':{'voiceId':request['voiceId'],'protocolFixtureOnly':True},'executedRequests':[],'executedCommands':[],'artifacts':[]}
  module.execute=fixture;paths=ContentPaths(self.root)
  with patch.dict(os.environ,{**self.env,'VOICE_PROVIDER':'minimax'},clear=True),patch.dict(sys.modules,{'easel_test_single_clip_voice':module}),patch.dict(media_backends.BACKENDS,{'test-single-voice':{'capability':'voice.clone','label':'Private local audio fixture, no cloud call','module':'easel_test_single_clip_voice','entry':'execute','sources':['shared/scripts/voice_clone.py']}}):
   media_backends.configure(paths,{'operation':'media.bind','capability':'voice.clone','backend':'test-single-voice'})
   value=media_backends.execute(paths,{'operation':'tts.run','mode':'speak','text':'单句本地协议夹具。','parameters':{'engine':'closed','voice':'ProtocolPreset'},'outputPath':'outputs/single.mp3','subtitlePath':'outputs/single.srt'})
  self.assertEqual(len(calls),1);self.assertEqual(calls[0]['voiceId'],'ProtocolPreset');self.assertEqual((self.root/'outputs/single.mp3').read_bytes(),sample.read_bytes());self.assertIn('单句本地协议夹具',(self.root/'outputs/single.srt').read_text());self.assertGreater(value['outputInfo']['duration_sec'],0);self.assertEqual(value['voiceCalls'][0]['backend']['id'],'test-single-voice');self.assertEqual(value['voiceCalls'][0]['executedRequests'],[])
 def test_protocol_fixture_minimax_has_current_model_emotion_and_no_group_id(self):
  from types import SimpleNamespace
  sys.path.insert(0,str(BRIDGE.parent));from voice_runtime import bind
  calls=[]
  def http(url,headers,payload,*args,**kwargs):calls.append((url,headers,payload));return {'base_resp':{'status_code':0},'data':{'audio':'00ff'}}
  ns={'http_json':http,'http_multipart':http,'require_env':lambda n:'private-protocol-placeholder','os':SimpleNamespace(environ={'MINIMAX_MODEL':'MiniMax-GeneralChatSelector'}), 'minimax_emotion':lambda n:'angry','_save_bytes':lambda data,out:data};events=[];bind(ns,{'region':'cn'},events)
  result=ns['clone_minimax'](SimpleNamespace(model=None,voice_id='SystemPreset',speed=1.2,emotion='愤怒',text='协议测试'),Path('protocol.wav'));self.assertEqual(result,b'\x00\xff');url,headers,payload=calls[0];self.assertEqual(url,'https://api.minimax.cn/v1/t2a_v2');self.assertEqual(payload['model'],'speech-2.8-hd');self.assertEqual(payload['voice_setting'],{'voice_id':'SystemPreset','speed':1.2,'emotion':'angry'});self.assertNotIn('GroupId',url);self.assertNotIn(headers['Authorization'],json.dumps(events))
 def test_protocol_fixture_provider_error_and_query_secret_are_not_exposed(self):
  sys.path.insert(0,str(BRIDGE.parent));from voice_runtime import bind
  ns={'http_json':lambda *a,**kw:{'base_resp':{'status_code':2038}},'http_multipart':lambda *a,**kw:{}};events=[];bind(ns,{},events)
  with self.assertRaisesRegex(ValueError,'2038'):ns['http_json']('https://example.org/generate?key=private-protocol-key',{}, {})
  self.assertNotIn('private-protocol-key',json.dumps(events));self.assertEqual(events[0]['queryFields'],['key']);self.assertEqual(events[0]['providerCode'],2038)
 def test_protocol_fixture_enrollment_phases_and_codec_publication(self):
  from unittest.mock import patch
  sys.path.insert(0,str(BRIDGE.parent));import content_voice_clone
  from content_paths import ContentPaths
  from voice_runtime import bind
  ff=self.env.get('ORCA_EASEL_TTS_FFMPEG','ffmpeg');sample=self.root/'inputs/protocol-tone.wav';subprocess.run([ff,'-v','error','-f','lavfi','-i','sine=frequency=880:sample_rate=24000:duration=10','-c:a','pcm_s16le',str(sample)],check=True)
  vault=self.root/'protocol.env';vault.write_text('MINIMAX_API_KEY=private-protocol-placeholder\n');calls=[];failure=False
  def fixture(ns,request,events):
   def json_response(url,headers,payload,*args,**kwargs):
    calls.append((url,payload))
    if url.endswith('/voice_clone'):return {'base_resp':{'status_code':2038 if failure else 0}}
    return {'base_resp':{'status_code':0},'data':{'audio':sample.read_bytes().hex()}}
   ns['http_json']=json_response;ns['http_multipart']=lambda *a,**kw:{'base_resp':{'status_code':0},'file':{'file_id':123}};bind(ns,request,events)
  fields={'operation':'voice.clone','mode':'enroll','provider':'minimax','samplePath':'inputs/protocol-tone.wav','name':'ProtocolVoice001','outputPath':'outputs/protocol-enroll.json'};paths=ContentPaths(self.root)
  with patch.dict(os.environ,{**self.env,'ORCA_EASEL_VOICE_PROVIDER_VAULT':str(vault)},clear=True),patch.object(content_voice_clone,'bind',fixture):
   value=content_voice_clone.execute(paths,fields);self.assertTrue(value['data']['enrollmentConfirmed']);self.assertEqual(value['data']['voiceId'],'ProtocolVoice001');self.assertEqual(value['executedRequests'][0]['uploadedFileId'],'123');self.assertEqual(json.loads((self.root/'outputs/protocol-enroll.json').read_text()),value['data'])
   failure=True
   with self.assertRaisesRegex(ValueError,'uploaded file ID=123'):content_voice_clone.execute(paths,{**fields,'outputPath':'outputs/protocol-failed.json'})
   self.assertFalse((self.root/'outputs/protocol-failed.json').exists())
   clone=content_voice_clone.execute(paths,{'operation':'voice.clone','mode':'clone','provider':'minimax','voiceId':'ProtocolVoice001','text':'协议夹具不是云端实际克隆。','outputPath':'outputs/protocol.wav'});self.assertEqual(clone['data']['outputInfo']['codec'],'pcm_s16le');self.assertFalse(clone['data']['sampleCloningVerified']);self.assertEqual((self.root/'outputs/protocol.wav').read_bytes(),sample.read_bytes())
   count=len(calls)
   with self.assertRaises(ValueError):content_voice_clone.execute(paths,fields)
   self.assertEqual(len(calls),count)
  self.assertNotIn('private-protocol-placeholder',json.dumps(value));self.assertFalse(any(p.name.startswith('.voice-') for p in (self.root/'outputs').iterdir()))
if __name__=='__main__':unittest.main()
