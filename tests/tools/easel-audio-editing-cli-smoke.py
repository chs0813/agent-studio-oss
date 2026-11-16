"""Original media behavior and workspace/no-overwrite contracts through one CLI."""
import hashlib
import json
import runpy
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
PROJECT = Path(__file__).resolve().parents[2]
MODULES = PROJECT/'resources/plugins/launch/agent-studio.easel/modules'
FIXTURES = runpy.run_path(str(Path(__file__).with_name('easel-audio-fixtures.py')))


class AudioEditingSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='easel-audio-editing-')
        self.workspace = Path(self.temporary.name)/'workspace'
        self.workspace.mkdir()
        self.source = FIXTURES['fixtures'](self.workspace)

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, request, code=0):
        result = subprocess.run([sys.executable, str(MODULES/'content_bridge.py'),
                                 '--workspace', str(self.workspace)], input=json.dumps(request),
                                text=True,capture_output=True)
        self.assertEqual(result.returncode,code,result.stderr)
        return json.loads(result.stdout) if code==0 else result.stderr

    def test_complete_original_task_without_profile(self):
        task = self.call({'operation':'skills.prepare','name':'audio-editing',
                          'input':'剪辑并转码工作区提供的音频，保留原文件'})['value']
        self.assertIsNone(task['profile'])
        self.assertEqual(len(task['references']),2)
        for name in ['audio.run','trim','convert','normalize','extract','concat','fade','speed','denoise','info']:
            self.assertIn(name,task['prompt'])
        self.assertIn('绝不删除原始文件',task['prompt'])
        self.assertIn('RNNoise',task['prompt'])

    def test_real_complete_media_outputs(self):
        info = self.call({'operation':'audio.run','mode':'info','inputPath':'inputs/tone.wav'})
        self.assertEqual(info['value']['inputInfo'][0]['sample_rate'],'48000')
        results = []
        for case in self.source['cases']:
            envelope = self.call(case['request'])
            self.assertEqual(envelope['sourceHashes']['shared/scripts/audio_ops.py'],
                             hashlib.sha256((MODULES/'vendor/shared/scripts/audio_ops.py').read_bytes()).hexdigest())
            self.assertTrue(envelope['value']['executedCommands'])
            results.append({'key':case['key'],'envelope':envelope})
        (self.workspace/'audio-results.json').write_text(json.dumps({'results':results}))
        verifier = runpy.run_path(str(Path(__file__).with_name('verify-easel-audio-outputs.py')))
        result = verifier['verify'](self.workspace)
        self.assertEqual(result['operations'],18)
        self.assertTrue(result['sourcesUnchanged'])

    def test_invalid_parameters_and_owned_file_boundaries(self):
        request = self.source['cases'][0]['request']
        self.call(request)
        owned = self.workspace/request['outputPath']
        before = owned.read_bytes()
        self.call(request,2)
        self.assertEqual(owned.read_bytes(),before)
        invalid = [dict(request, outputPath='../outside.wav'),
                   dict(request, inputPath='../outside.wav'),
                   dict(request, outputPath='inputs/replacement.wav'),
                   dict(request, outputPath='outputs/../inputs/replacement.wav'),
                   dict(request, mode='unknown'),
                   dict(request, parameters={'start':1,'end':2,'duration':1}),
                   dict(request, mode='speed',parameters={'factor':0}),
                   dict(request, mode='speed',parameters={'factor':float('inf')}),
                   dict(request, mode='speed',parameters={'unknown':2}),
                   dict(request, mode='denoise',parameters={'tier':4}),
                   dict(request, mode='denoise',parameters={'tier':3,'model':'../private.rnnn'})]
        for value in invalid:
            self.call(dict(value,outputPath=value.get('outputPath') if value.get('outputPath')!=request['outputPath']
                           else 'outputs/audio/rejected.wav'),2)
        outside = Path(self.temporary.name)/'outside.wav'
        outside.write_bytes((self.workspace/'inputs/tone.wav').read_bytes())
        (self.workspace/'inputs/link.wav').symlink_to(outside)
        self.call(dict(request,inputPath='inputs/link.wav',outputPath='outputs/audio/link.wav'),2)
        self.assertFalse((self.workspace/'outputs/audio/rejected.wav').exists())

    def test_default_output_and_transparent_tier3_fallback(self):
        result = self.call({'operation':'audio.run','mode':'denoise','inputPath':'inputs/tone.wav',
                            'parameters':{'tier':3}})['value']
        self.assertEqual(result['artifacts'][0]['path'],'outputs/tone/tone-denoise.wav')
        self.assertEqual(result['effectiveTier'],2)
        self.assertIn('Tier3 降级为 Tier2',result['diagnostics'])
        self.assertTrue((self.workspace/'inputs/tone.wav').exists())

    def test_aac_partial_final_frames_keep_original_rate_and_duration(self):
        for seconds in [2.7,3.0,4.1]:
            name=f'inputs/aac-{seconds}.m4a'
            subprocess.run(['ffmpeg','-y','-v','error','-i',str(self.workspace/'inputs/tone.wav'),
                            '-t',str(seconds),str(self.workspace/name)],check=True)
            for tier in [2,3]:
                parameters={'tier':tier}
                if tier==3:parameters['model']='inputs/missing.rnnn'
                result=self.call({'operation':'audio.run','mode':'denoise','inputPath':name,
                                  'outputPath':f'outputs/partial/{seconds}-{tier}.wav',
                                  'parameters':parameters})['value']
                self.assertEqual(result['outputInfo']['sample_rate'],'48000')
                self.assertAlmostEqual(result['outputInfo']['duration_sec'],seconds,places=2)
                self.assertIn('apad,',result['executedCommands'][0])
                self.assertIn('atrim=duration=',result['executedCommands'][0])


if __name__=='__main__':
    unittest.main()
