"""Real original mixing and workspace boundaries through the existing content CLI."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode=True
PROJECT=Path(__file__).resolve().parents[2]
MODULES=PROJECT/'resources/plugins/launch/agent-studio.easel/modules'
FIXTURES=runpy.run_path(str(Path(__file__).with_name('easel-audio-mix-fixtures.py')))


class AudioMixSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary=tempfile.TemporaryDirectory(prefix='easel-audio-mix-')
        self.workspace=Path(self.temporary.name)/'workspace';self.workspace.mkdir()
        self.source=FIXTURES['fixtures'](self.workspace)

    def tearDown(self):self.temporary.cleanup()

    def call(self,request,code=0):
        result=subprocess.run([sys.executable,str(MODULES/'content_bridge.py'),'--workspace',
                               str(self.workspace)],input=json.dumps(request),text=True,capture_output=True)
        self.assertEqual(result.returncode,code,result.stderr)
        return json.loads(result.stdout) if code==0 else result.stderr

    def test_original_task_without_profile(self):
        task=self.call({'operation':'skills.prepare','name':'audio-mix','input':'旁白加背景音乐与定时音效'})['value']
        self.assertIsNone(task['profile']);self.assertEqual(len(task['references']),1)
        for text in ['audio_mix.py','audio.mix','voicePath','bgmPath','sfx','noDuck','bgmLoopOff']:
            self.assertIn(text,task['prompt'])

    def test_real_all_mixing_behaviors(self):
        results=[]
        for case in self.source['cases']:
            results.append({'key':case['key'],'envelope':self.call(case['request'])})
        (self.workspace/'mix-results.json').write_text(json.dumps({'results':results}))
        result=runpy.run_path(str(Path(__file__).with_name('verify-easel-audio-mix-outputs.py')))['verify'](self.workspace)
        self.assertEqual(result['operations'],15);self.assertTrue(result['sourcesUnchanged'])

    def test_invalid_requests_and_no_overwrite(self):
        request=self.source['cases'][0]['request'];self.call(request)
        original=(self.workspace/request['outputPath']).read_bytes();self.call(request,2)
        self.assertEqual((self.workspace/request['outputPath']).read_bytes(),original)
        invalid=[{'operation':'audio.mix'},dict(request,voicePath='../outside.wav'),
                 dict(request,outputPath='outputs/../inputs/changed.wav'),
                 dict(request,outputPath='inputs/changed.wav'),dict(request,outputPath='/tmp/changed.wav'),
                 dict(request,outputPath='outputs/mix/file.flac'),dict(request,sfx='bad'),
                 dict(request,sfx=[{'path':'inputs/effect.wav','at':-1}]),
                 dict(request,parameters={'duration':0}),dict(request,parameters={'bgmVolume':float('inf')}),
                 dict(request,parameters={'noDuck':'false'}),dict(request,parameters={'unsupported':1})]
        for value in invalid:self.call(value,2)
        outside=Path(self.temporary.name)/'outside.wav';outside.write_bytes((self.workspace/'inputs/voice.wav').read_bytes())
        (self.workspace/'inputs/link.wav').symlink_to(outside)
        self.call(dict(request,voicePath='inputs/link.wav',outputPath='outputs/mix/rejected.wav'),2)
        self.assertFalse((self.workspace/'outputs/mix/rejected.wav').exists())

    def test_default_output_and_missing_tools(self):
        result=self.call({'operation':'audio.mix','voicePath':'inputs/voice.wav','topic':'default'})['value']
        self.assertEqual(result['artifacts'][0]['path'],'outputs/default/voice-mix.wav')
        result=subprocess.run([sys.executable,str(MODULES/'content_bridge.py'),'--workspace',str(self.workspace)],
                input=json.dumps({'operation':'audio.mix','voicePath':'inputs/voice.wav'}),text=True,
                capture_output=True,env={**os.environ,'PATH':self.temporary.name})
        self.assertEqual(result.returncode,2);self.assertIn('未找到 ffmpeg',result.stderr)


if __name__=='__main__':unittest.main()
