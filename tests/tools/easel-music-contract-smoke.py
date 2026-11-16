"""Protocol fixtures only: these tests do not certify real provider music access."""
import hashlib,io,json,math,os,struct,sys,tempfile,unittest,wave,urllib.error
from pathlib import Path
from unittest.mock import patch
sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT/'resources/plugins/launch/agent-studio.easel/modules'))
import content_bridge,minimax_music_client as client,content_music,media_backends
class Music(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.w=Path(self.temp.name);self.base={'operation':'music.run','mode':'generate','provider':'minimax','prompt':'Synthetic protocol fixture','parameters':{'instrumental':True,'format':'wav'},'outputPath':'outputs/music.wav'}
 def tearDown(self):self.temp.cleanup()
 def fake(self):
  b=io.BytesIO()
  with wave.open(b,'wb') as f:f.setparams((1,2,44100,0,'NONE','not compressed'));f.writeframes(b''.join(struct.pack('<h',int(5000*math.sin(2*math.pi*440*i/44100))) for i in range(2*44100)))
  return b.getvalue(),{'httpStatus':200,'providerStatus':0,'endpoint':client.ENDPOINTS['cn'],'model':'music-3.0-free','requestedInstrumental':True,'outputTransport':'hex'}
 def test_fixture_publication_hash_overwrite_and_registry(self):
  with patch.object(client,'generate',return_value=self.fake()) as call:
   v=content_bridge.execute(self.w,self.base)['value'];self.assertEqual(v['backend']['id'],'minimax-music');self.assertEqual(v['artifacts'][0]['sha256'],'sha256:'+hashlib.sha256((self.w/'outputs/music.wav').read_bytes()).hexdigest());self.assertEqual(v['outputInfo']['durationSeconds'],2)
   with self.assertRaisesRegex(ValueError,'already exists'):content_bridge.execute(self.w,self.base)
   call.assert_called_once();payload,region=call.call_args.args;self.assertTrue(payload['is_instrumental']);self.assertEqual(region,'cn');self.assertEqual(payload['output_format'],'hex')
 def test_validations_and_corrupt_response_publish_nothing(self):
  cases=[self.base|{'provider':'dashscope'},self.base|{'outputPath':'../outside.wav'},self.base|{'outputPath':'outputs/music.mp3'},self.base|{'apiKey':'never-accepted'},self.base|{'parameters':{'instrumental':False}},self.base|{'parameters':{'instrumental':True,'model':[]}},self.base|{'lyrics':'lyrics'}]
  with patch.object(client,'generate') as call:
   for request in cases:
    with self.assertRaises(ValueError):content_bridge.execute(self.w,request)
   call.assert_not_called()
  with patch.object(client,'generate',return_value=(b'not audio',{})):
   with self.assertRaisesRegex(ValueError,'decodable'):content_bridge.execute(self.w,self.base)
  self.assertFalse((self.w/'outputs/music.wav').exists());self.assertFalse(list((self.w/'outputs').glob('.music-*')))
 def test_provider_closed_has_no_artifact(self):
  with patch.object(client,'generate',side_effect=ValueError('MiniMax music unavailable (HTTP 410, provider 2153)')):
   with self.assertRaisesRegex(ValueError,'410'):content_bridge.execute(self.w,self.base)
  self.assertFalse((self.w/'outputs/music.wav').exists())
 def test_key_check_is_not_access_proof(self):
  with patch.object(client,'key',return_value='fixture-only-key'):
   v=content_bridge.execute(self.w,{'operation':'music.run','mode':'check','provider':'minimax'})['value'];self.assertTrue(v['keyConfigured']);self.assertFalse(v['accessVerified']);self.assertEqual(v['artifacts'],[]);self.assertNotIn('fixture-only-key',json.dumps(v))
 def test_canonical_reader_only_returns_scoped_key(self):
  p=self.w/'.config/agent-secrets';p.mkdir(parents=True);(p/'providers.env').write_text('OTHER_SECRET=unrelated\nexport MINIMAX_API_KEY="fixture-only-key" # note\n')
  with patch.dict(os.environ,{},clear=True),patch.object(Path,'home',return_value=self.w):self.assertEqual(client.key(),'fixture-only-key')
 def test_actual_http_error_is_redacted_and_never_redirected(self):
  class Opener:
   def open(self,request,timeout):raise urllib.error.HTTPError(request.full_url,410,'closed',{},io.BytesIO(json.dumps({'base_resp':{'status_code':2153,'status_msg':'denied fixture-only-key'}}).encode()))
  with patch.object(client,'key',return_value='fixture-only-key'),patch.object(client.urllib.request,'build_opener',return_value=Opener()):
   with self.assertRaisesRegex(ValueError,r'HTTP 410.*2153.*\[redacted\]'):client.generate({'model':'music-3.0-free','is_instrumental':True},'cn')
  self.assertIsNone(client.NoRedirect().redirect_request(None,None,302,'redirect',{},'https://elsewhere.invalid'))
 def test_source_resources_and_registered_swap_fail_closed(self):
  task=content_bridge.execute(self.w,{'operation':'skills.prepare','name':'ai-music','input':'按已确认provider生成背景音乐'})['value'];self.assertEqual(len(task['references']),5);self.assertIn('音乐生成共享模块接线',task['prompt'])
  contract={'capability':'music.run','label':'Isolated music contract fixture','module':'content_music','entry':'execute','sources':[]}
  with patch.dict(media_backends.BACKENDS,{'test-music':contract}),patch.object(client,'generate',return_value=self.fake()):
   content_bridge.execute(self.w,{'operation':'media.bind','capability':'music.run','backend':'test-music'});v=content_bridge.execute(self.w,self.base)['value'];self.assertEqual(v['backend']['id'],'test-music')
  with self.assertRaisesRegex(ValueError,'not installed'):content_bridge.execute(self.w,self.base|{'outputPath':'outputs/removed.wav'})
  content_bridge.execute(self.w,{'operation':'media.unbind','capability':'music.run'})
  self.assertEqual(content_bridge.execute(self.w,{'operation':'media.backends'})['value']['bindings']['music.run'],'minimax-music')
if __name__=='__main__':unittest.main()
