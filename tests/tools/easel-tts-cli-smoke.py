"""Original speech requests, real media/subtitles and existing artifact boundaries."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[2]
BRIDGE=ROOT/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'


class SpeechSmoke(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='easel-tts-')
        self.workspace=Path(self.temp.name)
        (self.workspace/'text.txt').write_text('这是合成测试旁白。让每个模块都能自由更换。')

    def tearDown(self):self.temp.cleanup()

    def call(self,request,code=0,environment=None):
        env=dict(os.environ);env['VOICE_PROVIDER']=''
        env.update(environment or {})
        result=subprocess.run([sys.executable,str(BRIDGE),'--workspace',str(self.workspace)],
            input=json.dumps(request),text=True,capture_output=True,env=env)
        self.assertEqual(result.returncode,code,result.stderr)
        return json.loads(result.stdout) if not code else result.stderr

    def test_original_task_and_static_voices(self):
        t=self.call({'operation':'skills.prepare','name':'tts-voiceover','input':'合成配音与字幕'})['value']
        self.assertIn('语音共享模块接线',t['prompt']);self.assertNotIn('## 创作者画像：',t['prompt'])
        self.assertEqual(len(t['references']),6)
        v=self.call({'operation':'tts.run','mode':'voices'})['value']
        self.assertEqual(v['artifacts'],[]);self.assertIn('zh-CN-XiaoxiaoNeural',v['originalReport'])
        self.assertEqual(v['backend']['capability'],'tts.run')

    def test_actual_file_speech_and_subtitle(self):
        v=self.call({'operation':'tts.run','mode':'speak','textPath':'text.txt',
            'outputPath':'outputs/voice/test.wav','subtitlePath':'outputs/voice/test.srt',
            'parameters':{'engine':'edge','voice':'zh-CN-XiaoxiaoNeural','format':'wav'}})['value']
        self.assertEqual(len(v['artifacts']),2);self.assertGreater(v['outputInfo']['duration_sec'],1)
        self.assertEqual(v['outputInfo']['codec'],'pcm_s16le')
        self.assertEqual(v['artifacts'][1]['mediaType'],'application/x-subrip')
        self.assertIn('--write-subtitles',str(v['executedCommands']))
        self.assertEqual((self.workspace/'text.txt').read_text(),'这是合成测试旁白。让每个模块都能自由更换。')
        self.call({'operation':'tts.run','mode':'speak','text':'不应覆盖','outputPath':'outputs/voice/test.wav'},2)

    def test_invalid_requests_and_closed_dependency(self):
        base={'operation':'tts.run','mode':'speak','text':'测试','parameters':{'engine':'edge'}}
        for patch in [{'text':' '},{'text':None,'textPath':'../outside.txt'},{'textPath':'text.txt'},
                      {'outputPath':'../outside.mp3'},{'subtitlePath':'../outside.srt'},
                      {'parameters':{'engine':'edge','rate':'fast'}},
                      {'parameters':{'engine':'edge','proxy':'file:///secret'}},
                      {'parameters':{'format':'wav'},'outputPath':'outputs/wrong.mp3'}]:
            self.call(base|patch,2)
        self.call(base|{'parameters':{'engine':'closed'}},2)
        error=self.call(base|{'parameters':{'engine':'closed'}},2,{'VOICE_PROVIDER':'unsupported-test-provider'})
        self.assertIn('Closed speech provider failed',error)
        self.assertFalse(list((BRIDGE.parent/'vendor').rglob('*.pyc')))
        self.assertFalse((self.workspace/'outputs/voiceover/voiceover.mp3').exists())

    def test_secret_diagnostics_are_redacted(self):
        sys.path.insert(0,str(BRIDGE.parent))
        from tts_runtime import redact
        with patch.dict(os.environ,{'VOICE_API_KEY':'test-only-secret-value-tts'}):
            text=redact('key test-only-secret-value-tts proxy https://user:password@localhost:9999')
            self.assertNotIn('test-only-secret-value-tts',text)
            self.assertNotIn('user:password',text);self.assertIn('localhost:9999',text)

    def test_literal_text_is_not_an_option(self):
        import runpy
        sys.path.insert(0,str(BRIDGE.parent))
        from content_paths import ContentPaths
        from speech_operation_request import prepare
        original=runpy.run_path(str(BRIDGE.parent/'vendor/shared/scripts/tts.py'))
        args,file,_,_=prepare(ContentPaths(self.workspace),{'mode':'speak','text':'--这是字面旁白','parameters':{'engine':'edge'}},original)
        parsed=original['build_parser']().parse_args([*args,'--output',str(file)])
        self.assertEqual(parsed.text,'--这是字面旁白')


if __name__=='__main__':unittest.main()
