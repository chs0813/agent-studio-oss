"""Exact original composition/cut semantics with synthetic controls; fixtures retire on exit."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'


def fixture(root):
    project = root / 'react'
    (project / 'src').mkdir(parents=True)
    (project / 'src/index.tsx').write_text('''import React from 'react';
import {registerRoot,Composition,AbsoluteFill,useCurrentFrame} from 'remotion';
const Exact=()=> {const f=useCurrentFrame(); return <AbsoluteFill style={{background:f<15?'#ff0000':'#0000ff'}}>
<div style={{position:'absolute',left:10,top:10,width:20,height:20,background:`rgb(0,${f*7},0)`}}/>
</AbsoluteFill>};
registerRoot(()=> <><Composition id="Exact" component={Exact} width={320} height={180} fps={15} durationInFrames={30}/><Composition id="Fractional" component={Exact} width={320} height={180} fps={29.97} durationInFrames={30}/></>);
''', encoding='utf-8')
    (project / 'remotion.config.ts').write_text('import fs from "node:fs";fs.writeFileSync("' +
                                              (root / 'config-executed').as_posix() + '","must not execute");')


class ExactFramesTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='studio-remotion-frames-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        fixture(self.root)

    def call(self, request, *, success=True):
        result = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'), '--workspace', str(self.root)],
                                input=json.dumps(request), capture_output=True, text=True, timeout=240)
        self.assertEqual(result.returncode, 0 if success else 2, result.stderr)
        return json.loads(result.stdout)['value'] if success else result.stderr

    def request(self, **fields):
        return {'operation': 'motion.frames', 'projectPath': 'react', 'compositionId': 'Exact',
                'outputPath': 'outputs/frames.json', **fields}

    def test_exact_frames_cut_gates_hashes_and_independent_cold_reads(self):
        value = self.call(self.request(frames=[0, 14, 15, 29, 15], cuts=[15]))
        indices = [0, 14, 15, 29, 11, 19]
        self.assertEqual(value['audits']['renderedFrames'], indices)
        self.assertEqual(value['audits']['browserErrors'], [])
        self.assertEqual(value['audits']['composition']['fps'], 15)
        self.assertEqual(value['backend']['capability'], 'motion.frames')
        self.assertEqual(value['cutPairs'][0]['frames'], [11, 19])
        for item in value['frames']:
            with Image.open(self.root / item['imagePath']) as image:
                self.assertEqual(image.size, (320, 180))
                self.assertEqual(image.convert('RGB').getpixel((15, 15)), (0, item['frame'] * 7, 0))
                self.assertEqual(image.convert('RGB').getpixel((100, 100)), (255, 0, 0) if item['frame'] < 15 else (0, 0, 255))
        for artifact in value['artifacts']:
            self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256((self.root / artifact['path']).read_bytes()).hexdigest())
        for path, sha in value['inputHashes'].items():
            self.assertEqual(hashlib.sha256((self.root / path).read_bytes()).hexdigest(), sha)
        self.assertFalse((self.root / 'config-executed').exists())
        self.assertEqual(list((self.root / 'outputs').glob('*.mp4')), [])
        cold = self.call({'operation': 'production.get', 'id': Path(value['recordPath']).stem})
        self.assertEqual(cold['record']['value'], value)
        self.assertEqual(self.call({'operation': 'production.list'})['items'][0]['operation'], 'motion.frames')
        quality = self.call({'operation': 'videogates.run', 'transitionPairs': value['transitionPairs'], 'outputPath': 'outputs/cuts.json'})
        self.assertTrue(quality['gatesPassed'])
        unchanged = self.call({'operation': 'videogates.run', 'transitionPairs': [[value['frames'][0]['imagePath']] * 2], 'outputPath': 'outputs/unchanged.json'})
        self.assertFalse(unchanged['gatesPassed'])
        fractional = self.call(self.request(frames=[0], compositionId='Fractional', outputPath='outputs/fractional.json'))
        self.assertEqual(fractional['audits']['composition']['fps'], 29.97)
        zero = self.call(self.request(cuts=[15], span=0, outputPath='outputs/zero.json'))
        self.assertEqual(zero['audits']['renderedFrames'], [15])
        self.assertEqual(zero['cutPairs'][0]['frames'], [15, 15])
        zero_gate = self.call({'operation': 'videogates.run', 'transitionPairs': zero['transitionPairs'], 'outputPath': 'outputs/zero-gate.json'})
        self.assertFalse(zero_gate['gatesPassed'])
        self.assertEqual(list((self.root / 'outputs').glob('.motion-*')), [])
        print(json.dumps({'evidence': 'synthetic_exact_frames', 'rendererVersion': value['rendererVersion'],
                          'renderedFrames': value['audits']['renderedFrames'], 'sourceFps': [15, 29.97],
                          'artifacts': value['artifacts'], 'coldRecordMatches': True, 'exactPixelsVerified': True,
                          'sourceAndOutputHashesVerified': True, 'changedCutPassed': quality['gatesPassed'],
                          'sameImagePassed': unchanged['gatesPassed'], 'zeroSpanPassed': zero_gate['gatesPassed'],
                          'driverSha256': value['runtimeTools']['driver']['sha256'],
                          'fixturesRemovedByTestCleanup': True}), flush=True)

    def test_invalid_actual_frames_and_collisions_never_publish_partial_results(self):
        message = self.call(self.request(frames=[0, 30]), success=False)
        self.assertIn('actual composition', message)
        self.assertEqual(list((self.root / 'outputs').glob('*')), [])
        outputs = self.root / 'outputs'
        sentinel = outputs / 'frames.f000000.png'
        sentinel.write_bytes(b'preserve')
        self.assertIn('already exists', self.call(self.request(frames=[0]), success=False))
        self.assertEqual(sentinel.read_bytes(), b'preserve')
        self.assertFalse((outputs / 'frames.json').exists())
        self.assertEqual(list(outputs.glob('.motion-*')), [])

    def test_public_runtime_override_and_source_aliases_are_rejected(self):
        for fields in [{'frames': [True]}, {'cuts': [3]}, {'frames': []}, {'frames': [0], 'quality': 'draft'},
                       {'frames': [0], 'renderer': 'hyperframes'}, {'frames': [0], 'browser': 'caller-browser'}, {'frames': [0], 'fps': 30}]:
            self.call(self.request(**fields), success=False)
        alias = self.root / 'react/src/alias.tsx'
        alias.symlink_to(self.root / 'react/src/index.tsx')
        self.assertIn('aliases', self.call(self.request(frames=[0]), success=False))
        self.assertFalse((self.root / 'outputs').exists())


if __name__ == '__main__':
    unittest.main()
