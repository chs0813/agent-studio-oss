"""Original video behavior with actual exported pixels/audio and preserved input authority."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[2]
BRIDGE=ROOT/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
FIXTURE=runpy.run_path(str(Path(__file__).with_name('easel-video-fixtures.py')))


class VideoEditingSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary=tempfile.TemporaryDirectory(prefix='easel-video-editing-')
        self.workspace=Path(self.temporary.name);self.source=FIXTURE['fixtures'](self.workspace)

    def tearDown(self):self.temporary.cleanup()

    def call(self,request,code=0):
        result=subprocess.run([sys.executable,str(BRIDGE),'--workspace',str(self.workspace)],
                              input=json.dumps(request),text=True,capture_output=True)
        self.assertEqual(result.returncode,code,result.stderr)
        return json.loads(result.stdout) if code==0 else result.stderr

    def test_original_task_and_info(self):
        task=self.call({'operation':'skills.prepare','name':'video-editing','input':'按用户输入剪辑并输出视频，保留原素材'})['value']
        self.assertIsNone(task['profile']);self.assertIn('视频共享模块接线',task['prompt'])
        self.assertIn('video.run',task['prompt']);self.assertIn('video_ops.py',task['prompt'])
        info=self.call({'operation':'video.run','mode':'info','inputPath':'inputs/timeline.mp4'})['value']
        self.assertEqual(info['inputInfo'][0]['video']['width'],320);self.assertEqual(info['artifacts'],[])

    def test_all_original_operations_and_real_output_behavior(self):
        results=[{'key':case['key'],'envelope':self.call(case['request'])} for case in self.source['cases']]
        (self.workspace/'video-results.json').write_text(json.dumps({'results':results}))
        verified=runpy.run_path(str(Path(__file__).with_name('verify-easel-video-outputs.py')))['verify'](self.workspace)
        self.assertEqual(verified['operations'],42);self.assertTrue(verified['sourcesUnchanged'])

    def test_invalid_inputs_parameters_and_no_overwrite(self):
        request=self.source['cases'][0]['request'];self.call(request)
        file=self.workspace/request['outputPath'];before=file.read_bytes();self.call(request,2);self.assertEqual(file.read_bytes(),before)
        for changes in [{'inputPath':'../private.mp4'},{'outputPath':'outputs/../inputs/changed.mp4'},
                        {'outputPath':'inputs/changed.mp4'},{'mode':'unrecognized'},{'parameters':{'unsupported':1}},
                        {'mode':'speed','parameters':{'factor':float('inf')}},{'mode':'speed','parameters':{'factor':0}},
                        {'parameters':{'start':3,'end':1}},{'parameters':{'duration':1,'end':2}},
                        {'mode':'watermark','parameters':{'logo':'../private.png'}},
                        {'mode':'text','parameters':{'text':'ok','font':'../private.ttf'}},
                        {'mode':'aspect','parameters':{'ratio':'0:0'}}]:
            self.call({**request,'outputPath':'outputs/video/rejected.mp4',**changes},2)
        self.call({'operation':'video.run','mode':'silence-cut','inputPath':'inputs/silent.mp4',
                   'outputPath':'outputs/video/rejected.mp4'},2)
        self.assertFalse((self.workspace/'outputs/video/rejected.mp4').exists())

    def test_existing_outside_symlinks_and_missing_runtime(self):
        request=self.source['cases'][0]['request']
        with tempfile.TemporaryDirectory(prefix='easel-video-outside-') as temporary:
            outside=Path(temporary);(outside/'video.mp4').write_bytes((self.workspace/'inputs/timeline.mp4').read_bytes())
            (self.workspace/'inputs/link.mp4').symlink_to(outside/'video.mp4')
            self.call({**request,'inputPath':'inputs/link.mp4'},2)
            (self.workspace/'outputs').mkdir(exist_ok=True)
            (self.workspace/'outputs/link').symlink_to(outside,target_is_directory=True)
            self.call({**request,'outputPath':'outputs/link/changed.mp4'},2)
            self.assertFalse((outside/'changed.mp4').exists())
        result=subprocess.run([sys.executable,str(BRIDGE),'--workspace',str(self.workspace)],
            input=json.dumps(request),text=True,capture_output=True,
            env={**os.environ,'ORCA_EASEL_VIDEO_FFMPEG':str(self.workspace/'missing-ffmpeg')})
        self.assertEqual(result.returncode,2);self.assertIn('ORCA_EASEL_VIDEO_FFMPEG',result.stderr)


if __name__=='__main__':unittest.main()
