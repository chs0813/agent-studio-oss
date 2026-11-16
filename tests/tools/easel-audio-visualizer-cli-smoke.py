"""Actual original visualizer behavior behind the replaceable workspace capability."""
import hashlib,json,math,os,struct,subprocess,sys,tempfile,unittest,wave
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];PLUGIN=ROOT/'resources/plugins/launch/agent-studio.easel';BRIDGE=PLUGIN/'modules/content_bridge.py'
class Visualizer(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.workspace=Path(self.temp.name);(self.workspace/'inputs').mkdir()
  self.audio=self.workspace/'inputs/clip.wav'
  with wave.open(str(self.audio),'wb') as f:
   f.setparams((2,2,48000,0,'NONE','not compressed'))
   f.writeframes(b''.join(struct.pack('<hh',int(10000*math.sin(2*math.pi*440*i/48000)),int(7000*math.sin(2*math.pi*880*i/48000))) for i in range(48000)))
 def tearDown(self):self.temp.cleanup()
 def call(self,request,code=0,environment=None):
  r=subprocess.run([sys.executable,str(BRIDGE),'--workspace',str(self.workspace)],input=json.dumps(request),text=True,capture_output=True,env=dict(os.environ)|dict(environment or {}))
  self.assertEqual(r.returncode,code,r.stderr)
  return json.loads(r.stdout) if code==0 else r.stderr
 def test_task_preserves_confirmation_and_original_reference(self):
  v=self.call({'operation':'skills.prepare','name':'audio-visualizer','input':'指定横版640x360可视化录音'})['value']
  self.assertIn('音频可视化共享模块接线',v['prompt']);self.assertIn('未明确画幅须追问',v['prompt']);self.assertEqual(len(v['references']),1)
  self.assertNotIn('## 创作者画像：',v['prompt'])
 def test_original_modes_keep_audio_and_real_artifacts(self):
  original=hashlib.sha256(self.audio.read_bytes()).hexdigest()
  for mode in ['waves','bars','spectrum','cqt']:
   request={'operation':'audio.visualize','mode':'render','visualization':mode,'size':'320x180','inputPath':'inputs/clip.wav','outputPath':f'outputs/{mode}.mp4'}
   v=self.call(request)['value'];file=self.workspace/request['outputPath']
   self.assertEqual(v['backend']['capability'],'audio.visualize');self.assertEqual(v['visualization'],mode)
   self.assertEqual(v['inputSha256'],original);self.assertEqual(v['outputInfo']['video']['width'],320);self.assertEqual(v['outputInfo']['video']['height'],180)
   self.assertEqual(v['outputInfo']['audio']['sample_rate'],48000);self.assertEqual(v['outputInfo']['audio']['channels'],2)
   self.assertEqual(v['artifacts'][0]['sha256'],'sha256:'+hashlib.sha256(file.read_bytes()).hexdigest());self.assertIn('audio_viz.py',v['sourceAuthority'])
   self.assertIn('already exists',self.call(request,2).lower())
  self.assertEqual(hashlib.sha256(self.audio.read_bytes()).hexdigest(),original)
 def test_missing_size_invalid_input_and_filter_parameters_fail_before_publication(self):
  base={'operation':'audio.visualize','mode':'render','inputPath':'inputs/clip.wav','outputPath':'outputs/rejected.mp4'}
  for extra in [{},{'size':'321x180'},{'size':'320x180','inputPath':'../outside.wav'},{'size':'320x180','parameters':{'color':'red;movie=/etc/passwd'}},{'size':'320x180','visualization':'bad'}]:self.call(base|extra,2)
  self.assertFalse((self.workspace/'outputs/rejected.mp4').exists())
 def test_literal_title_and_quoted_workspace_do_not_change_the_graph(self):
  import shutil
  old=self.workspace;new=old/"quoted ' workspace";new.mkdir();shutil.copytree(old/'inputs',new/'inputs');self.workspace=new
  v=self.call({'operation':'audio.visualize','mode':'render','inputPath':'inputs/clip.wav','size':'320x180','parameters':{'title':"Easel: VIZ '50%', [safe]; literal"}})['value']
  self.assertEqual(v['compatibility']['titleTransport'],'utf8-textfile');self.assertEqual(len(v['artifacts']),1)
  self.assertEqual(list((new/'.easel-studio').glob('.visualizer-title-*')),[])
 def test_missing_selected_tool_is_explained(self):
  error=self.call({'operation':'audio.visualize','mode':'render','inputPath':'inputs/clip.wav','size':'320x180'},2,{'ORCA_EASEL_VIDEO_FFMPEG':str(self.workspace/'missing-ffmpeg')})
  self.assertIn('ffmpeg',error)
if __name__=='__main__':unittest.main()
