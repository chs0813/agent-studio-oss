import hashlib
import json
import math
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
import wave

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))

from PIL import Image
from content_paths import ContentPaths
import content_batch
from video_runtime import tools


class BatchModuleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.inputs = self.root / 'inputs'
        self.inputs.mkdir()
        self.paths = ContentPaths(self.root)

    def image(self, name):
        file = self.inputs / name
        Image.new('RGB', (320, 180), 'green').save(file)
        return file

    def request(self, **extra):
        return {'operation': 'batch.run', 'mode': 'run', 'media': 'image',
                'inputDirectory': 'inputs', 'outputDirectory': 'outputs/batch',
                'action': 'resize', 'parameters': {'width': 160}, **extra}

    def test_preview_uses_original_flat_sorted_media_selection(self):
        self.image('b.png')
        self.image('a.jpg')
        (self.inputs / 'notes.txt').write_text('not media')
        (self.inputs / 'nested').mkdir()
        Image.new('RGB', (4, 4)).save(self.inputs / 'nested/c.png')
        result = content_batch.execute(self.paths, self.request(mode='preview'))
        self.assertEqual(result['inputs'], ['inputs/a.jpg', 'inputs/b.png'])
        self.assertEqual(result['artifacts'], [])
        self.assertFalse((self.root / 'outputs/batch').exists())

    def test_resize_two_images_preserves_sources_and_real_artifact_hashes(self):
        originals = [self.image('a.jpg'), self.image('b.png')]
        before = [hashlib.sha256(p.read_bytes()).hexdigest() for p in originals]
        result = content_batch.execute(self.paths, self.request())
        self.assertEqual(result['status'], 'passed')
        self.assertEqual((result['succeeded'], result['failed']), (2, 0))
        self.assertEqual(before, [hashlib.sha256(p.read_bytes()).hexdigest() for p in originals])
        for artifact in result['artifacts']:
            file = self.root / artifact['path']
            with Image.open(file) as image:
                self.assertEqual(image.size, (160, 90))
            self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256(file.read_bytes()).hexdigest())
            self.assertEqual(artifact['bytes'], file.stat().st_size)

    def test_corrupt_file_reports_partial_and_keeps_successful_output(self):
        (self.inputs / 'a.png').write_text('invalid image')
        self.image('b.png')
        result = content_batch.execute(self.paths, self.request())
        self.assertEqual(result['status'], 'partial')
        self.assertEqual((result['succeeded'], result['failed']), (1, 1))
        self.assertEqual(result['failures'][0]['inputPath'], 'inputs/a.png')
        self.assertEqual([a['path'] for a in result['artifacts']], ['outputs/batch/b.png'])

    def test_existing_output_refused_before_any_member_runs(self):
        self.image('a.png')
        self.image('b.png')
        output = self.root / 'outputs/batch'
        output.mkdir(parents=True)
        (output / 'b.png').write_text('existing owner')
        with self.assertRaisesRegex(ValueError, 'already exists'):
            content_batch.execute(self.paths, self.request())
        self.assertFalse((output / 'a.png').exists())
        self.assertEqual((output / 'b.png').read_text(), 'existing owner')

    def test_output_extension_collision_refused_before_any_member_runs(self):
        self.image('same.jpg')
        self.image('same.png')
        with self.assertRaisesRegex(ValueError, 'collision'):
            content_batch.execute(self.paths, self.request(outputExtension='.png'))
        self.assertFalse((self.root / 'outputs/batch').exists())

    def test_symlink_input_leaving_workspace_is_refused(self):
        with tempfile.TemporaryDirectory() as outside:
            external = Path(outside) / 'outside.png'
            Image.new('RGB', (2, 2)).save(external)
            (self.inputs / 'outside.png').symlink_to(external)
            with self.assertRaises(ValueError):
                content_batch.execute(self.paths, self.request(mode='preview'))

    def test_two_audio_files_delegate_original_normalize_owner(self):
        for name in ['a.wav', 'b.wav']:
            with wave.open(str(self.inputs / name), 'wb') as output:
                output.setparams((1, 2, 44100, 0, 'NONE', 'not compressed'))
                output.writeframes(b''.join(struct.pack('<h', int(2200 * math.sin(2 * math.pi * 440 * i / 44100)))
                                           for i in range(66150)))
        sources = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.inputs.iterdir()}
        result = content_batch.execute(self.paths, self.request(media='audio', action='normalize',
            parameters={'i': -16, 'tp': -1.5, 'lra': 11}))
        self.assertEqual(result['status'], 'passed', result['failures'])
        self.assertEqual((result['succeeded'], result['failed']), (2, 0))
        for artifact in result['artifacts']:
            probe = json.loads(subprocess.check_output([tools()['ffprobe']['path'], '-v', 'error',
                '-show_streams', '-show_format', '-of', 'json', str(self.root / artifact['path'])]))
            self.assertTrue(any(s['codec_type'] == 'audio' for s in probe['streams']))
            self.assertGreater(float(probe['format']['duration']), 1)
        self.assertEqual(sources, {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.inputs.iterdir()})

    def test_two_videos_delegate_original_aspect_owner(self):
        runtime = tools()
        for name, color in [('a.mp4', 'red'), ('b.mp4', 'blue')]:
            subprocess.run([runtime['ffmpeg']['path'], '-v', 'error', '-f', 'lavfi', '-i',
                f'color=c={color}:s=160x90:r=10', '-t', '0.5', '-c:v', 'libx264',
                '-pix_fmt', 'yuv420p', str(self.inputs / name)], check=True)
        sources = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.inputs.iterdir()}
        result = content_batch.execute(self.paths, self.request(media='video', action='aspect',
            parameters={'ratio': '9:16', 'mode': 'pad'}))
        self.assertEqual(result['status'], 'passed', result['failures'])
        self.assertEqual((result['succeeded'], result['failed']), (2, 0))
        for artifact in result['artifacts']:
            probe = json.loads(subprocess.check_output([runtime['ffprobe']['path'], '-v', 'error',
                '-show_streams', '-of', 'json', str(self.root / artifact['path'])]))
            stream = next(s for s in probe['streams'] if s['codec_type'] == 'video')
            self.assertAlmostEqual(stream['width'] / stream['height'], 9 / 16, delta=.02)
        self.assertEqual(sources, {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.inputs.iterdir()})


if __name__ == '__main__':
    unittest.main()
