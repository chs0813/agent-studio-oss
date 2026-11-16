"""Actual Remotion selection, original FX fonts, source boundaries and cold records."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'


def fixture(root):
    project = root / 'react'
    (project / 'src/fx').mkdir(parents=True)
    (project / 'public/assets').mkdir(parents=True)
    sdk = MODULES / 'vendor/skills/video-production/vendor/video-pipeline-sdk'
    for name in ['FxCardA.tsx', 'common.tsx']:
        shutil.copyfile(sdk / 'assets/fx' / name, project / 'src/fx' / name)
    sys.path.insert(0, str(MODULES))
    from video_runtime import tools
    ffmpeg = tools('MOTION')['ffmpeg']['path']
    subprocess.run([ffmpeg, '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=96x96:r=15:d=1',
                    '-f', 'lavfi', '-i', 'color=c=blue:s=96x96:r=15:d=1', '-filter_complex',
                    '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-pix_fmt',
                    'yuv420p', str(project / 'public/assets/proxy.mp4')], check=True, capture_output=True, timeout=30)
    subprocess.run([ffmpeg, '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
                    str(project / 'public/assets/tone.wav')], check=True, capture_output=True, timeout=30)
    (project / 'src/index.tsx').write_text('''import React from 'react';
    import {registerRoot,Composition,AbsoluteFill,OffthreadVideo,Audio,staticFile} from 'remotion';
    import {FxCardA} from './fx/FxCardA';
    const Test=()=> <AbsoluteFill style={{background:'#111'}}><div style={{position:'absolute',left:220,top:30,width:80,height:80,borderRadius:'50%',overflow:'hidden'}}>
    <OffthreadVideo src={staticFile('assets/proxy.mp4')} style={{width:80,height:80}} muted/></div>
    <Audio src={staticFile('assets/tone.wav')} volume={0.5}/></AbsoluteFill>;
    registerRoot(()=> <><Composition id="Media" component={Test} width={320} height={180} fps={15} durationInFrames={30}/>
    <Composition id="CardA" component={FxCardA} width={1920} height={1080} fps={30} durationInFrames={45}/></>);''', encoding='utf-8')
    (project / 'remotion.config.ts').write_text('import fs from "node:fs";fs.writeFileSync("' +
                    (root / 'config-executed').as_posix() + '","must not execute");')
    return project


class RemotionTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='studio-remotion-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        fixture(self.root)

    def call(self, request, *, success=True):
        result = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'), '--workspace', str(self.root)],
                                input=json.dumps(request), capture_output=True, text=True, timeout=240)
        self.assertEqual(result.returncode, 0 if success else 2, result.stderr)
        return json.loads(result.stdout)['value'] if success else result.stderr

    def test_original_fx_and_media_render_with_real_preview_and_cold_records(self):
        for composition, fps in [('Media', 15), ('CardA', 30)]:
            value = self.call({'operation': 'motion.render', 'renderer': 'remotion', 'projectPath': 'react',
                              'compositionId': composition, 'outputPath': f'outputs/{composition}.mp4', 'fps': fps, 'quality': 'draft'})
            self.assertEqual(value['renderer'], 'remotion')
            self.assertEqual(value['backend']['id'], 'remotion-motion')
            self.assertEqual(value['audits']['browserErrors'], [])
            self.assertTrue(value['compatibility'])
            self.assertEqual(len(value['artifacts']), 2)
            for artifact in value['artifacts']:
                file = self.root / artifact['path']
                self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256(file.read_bytes()).hexdigest())
            for path, sha in value['inputHashes'].items():
                self.assertEqual(hashlib.sha256((self.root / path).read_bytes()).hexdigest(), sha)
            record = self.call({'operation': 'production.get', 'id': Path(value['recordPath']).stem})
            self.assertEqual(record['record']['value'], value)
            if composition == 'Media':
                self.assertTrue(value['outputInfo']['hasAudio'])
                video = self.root / value['artifacts'][0]['path']
                for t, channel in [(0.5, 0), (1.5, 2)]:
                    frame = self.root / f'frame-{t}.png'
                    subprocess.run([value['runtimeTools']['ffmpeg']['path'], '-v', 'error', '-ss', str(t),
                                    '-i', str(video), '-frames:v', '1', str(frame)], check=True, capture_output=True, timeout=30)
                    with Image.open(frame) as image:
                        self.assertGreater(image.getpixel((260, 70))[channel], 200)
                        self.assertLess(max(image.getpixel((222, 32))), 40)
        self.assertFalse((self.root / 'config-executed').exists())

    def test_rejected_inputs_import_escape_missing_media_and_collisions_do_not_publish(self):
        request = {'operation': 'motion.render', 'renderer': 'remotion', 'projectPath': 'react',
                   'compositionId': 'Media', 'outputPath': 'outputs/rejected.mp4', 'fps': 15}
        for extra in [{'compositionId': 'Missing'}, {'fps': 30}, {'entryPoint': '../outside.tsx'},
                      {'renderer': 'unknown'}, {'runtimeRoot': '/tmp'}, {'outputPath': 'react/source.mp4'}]:
            self.call({**request, **extra}, success=False)
        (self.root / 'outputs/rejected.preview.png').write_bytes(b'existing preview')
        self.call(request, success=False)
        self.assertEqual((self.root / 'outputs/rejected.preview.png').read_bytes(), b'existing preview')
        (self.root / 'outside.tsx').write_text('export default "private-fixture"')
        entry = self.root / 'react/src/index.tsx'
        original = entry.read_text()
        entry.write_text('import ' + json.dumps(str(self.root / 'outside.tsx')) + ';' + original)
        error = self.call({**request, 'outputPath': 'outputs/escape.mp4'}, success=False)
        self.assertIn('outside the project', error)
        self.assertFalse((self.root / 'outputs/escape.mp4').exists())
        entry.write_text(original)
        (self.root / 'react/public/assets/proxy.mp4').unlink()
        self.call({**request, 'outputPath': 'outputs/missing-media.mp4'}, success=False)
        self.assertFalse((self.root / 'outputs/missing-media.mp4').exists())
        self.assertEqual(self.call({'operation': 'production.list'})['items'], [])


if __name__ == '__main__':
    unittest.main()
