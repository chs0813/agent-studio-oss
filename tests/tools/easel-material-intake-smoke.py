"""Original deterministic material inventory; captions remain an Agent's work."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MODULES = ROOT / 'resources/plugins/launch/agent-studio.easel/modules'
BRIDGE = MODULES / 'content_bridge.py'
sys.path.insert(0, str(MODULES))
from video_runtime import tools
from content_paths import ContentPaths
import content_material_intake
import material_intake_runtime


def inputs(root):
    helpers = runpy.run_path(str(ROOT / 'tests/tools/easel-xhs-video-note-smoke.py'))
    helpers['media_inputs'](root)
    return ['cover.png', 'source.mp4', 'source.wav', 'source.md']


class MaterialIntakeTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.names = inputs(self.root)

    def call(self, request, *, success=True):
        result = subprocess.run([sys.executable, '-B', str(BRIDGE), '--workspace', str(self.root)],
                                input=json.dumps(request), text=True, capture_output=True, timeout=180)
        self.assertEqual(result.returncode, 0 if success else 2, result.stderr)
        return json.loads(result.stdout)['value'] if success else result.stderr

    def request(self, **extra):
        return {'operation': 'xhs.run', 'mode': 'materials', 'materialPaths': self.names,
                'outputDirectory': 'outputs/intake', **extra}

    def test_original_inventory_four_kinds_frames_hashes_and_cold_record(self):
        before = {name: hashlib.sha256((self.root / name).read_bytes()).hexdigest() for name in self.names}
        value = self.call(self.request())
        self.assertEqual(value['kind'], 'material_inventory')
        self.assertEqual(value['status'], 'prepared', value['materials'])
        self.assertEqual(value['analysisStatus'], 'unverified')
        self.assertEqual([m['kind'] for m in value['materials']], ['image', 'video', 'audio', 'text'])
        self.assertEqual([m['id'] for m in value['materials']], ['m001', 'm002', 'm003', 'm004'])
        self.assertEqual(len(value['materials'][1]['frames']), 6)
        self.assertEqual(len(value['artifacts']), 7)
        self.assertEqual(json.loads((self.root / 'outputs/intake/materials.json').read_text())['materials'], value['materials'])
        for material in value['materials']:
            self.assertEqual([material['caption'], material['usage'], material['strategy']], ['', '', ''])
        for artifact in value['artifacts']:
            file = self.root / artifact['path']
            self.assertEqual(file.stat().st_size, artifact['bytes'])
            self.assertEqual('sha256:' + hashlib.sha256(file.read_bytes()).hexdigest(), artifact['sha256'])
        self.assertEqual(value['inputHashes'], before)
        for name, sha in before.items():
            self.assertEqual(hashlib.sha256((self.root / name).read_bytes()).hexdigest(), sha)
        recovered = self.call({'operation': 'production.get', 'id': Path(value['recordPath']).stem})
        self.assertEqual(recovered['record']['value'], value)

    def test_original_custom_frame_count_and_metadata_only_are_real_and_persistent(self):
        subprocess.run([tools()['ffmpeg']['path'], '-nostdin', '-y', '-v', 'error', '-f', 'lavfi',
                        '-i', 'color=c=blue:s=120x160:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                        str(self.root / 'source.mp4')], check=True, timeout=30)
        for count in [0, 1, 12]:
            with self.subTest(count=count):
                value = self.call(self.request(materialPaths=['source.mp4'], framesPerVideo=count,
                                               outputDirectory=f'outputs/count-{count}'))
                self.assertEqual(value['status'], 'prepared', value['materials'])
                self.assertEqual(value['framesPerVideo'], count)
                self.assertEqual(len(value['materials'][0]['frames']), count)
                self.assertEqual(len(value['artifacts']), count + 1)
                self.assertEqual(value['analysisStatus'], 'unverified')
                restored = self.call({'operation': 'production.get', 'id': Path(value['recordPath']).stem})
                self.assertEqual(restored['record']['value'], value)

    def test_sampling_count_validation_and_aggregate_capacity_do_not_silently_truncate(self):
        for count in [-1, 1.5, True, 301, '12']:
            self.call(self.request(framesPerVideo=count), success=False)
            self.assertFalse((self.root / 'outputs/intake').exists())
        self.call(self.request(materialPaths=['source.mp4', 'source.mp4'], framesPerVideo=151), success=False)
        self.assertFalse((self.root / 'outputs/intake').exists())
        # Density cannot create a readable frame after a real source's last packet.
        value = self.call(self.request(materialPaths=['source.mp4'], framesPerVideo=24))
        self.assertEqual(value['status'], 'partial')
        self.assertEqual(value['framesPerVideo'], 24)
        self.assertNotIn('frames', value['materials'][0])
        self.assertEqual(len(value['artifacts']), 1)

    def test_legacy_default_request_keeps_its_reply_shape_for_older_consumers(self):
        value = self.call(self.request())
        self.assertNotIn('framesPerVideo', value)
        self.assertEqual(len(value['materials'][1]['frames']), 6)

    def test_same_stem_and_duplicate_video_sources_have_independent_frame_files(self):
        other = self.root / 'other'
        other.mkdir()
        source = other / 'source.mp4'
        subprocess.run([tools()['ffmpeg']['path'], '-nostdin', '-v', 'error', '-f', 'lavfi',
                        '-i', 'color=c=red:s=120x160:r=12:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', str(source)],
                       check=True, timeout=30)
        value = self.call(self.request(materialPaths=['source.mp4', 'other/source.mp4', 'source.mp4']))
        self.assertEqual(value['status'], 'prepared', value['materials'])
        frames = [m['frames'] for m in value['materials']]
        self.assertEqual(len({name for group in frames for name in group}), 18)
        pixels = []
        for group in frames:
            with Image.open(self.root / group[0]) as image:
                pixels.append(image.convert('RGB').getpixel((30, 30)))
        self.assertGreater(pixels[0][2], 240)
        self.assertGreater(pixels[1][0], 240)
        self.assertEqual(pixels[0], pixels[2])

    def test_pristine_original_metadata_and_successful_frame_bytes_are_retained(self):
        reference = self.root / 'original'
        reference.mkdir()
        binary_directory = str(Path(tools()['ffmpeg']['path']).parent)
        result = subprocess.run([sys.executable, '-B', str(content_material_intake.ORIGINAL),
            *[str(self.root / name) for name in self.names], '--out', str(reference / 'materials.json'),
            '--frames-dir', str(reference / 'frames')], env={**os.environ, 'PATH': binary_directory + os.pathsep + os.environ.get('PATH', '')},
            text=True, capture_output=True, timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        original = json.loads((reference / 'materials.json').read_text())['materials']
        value = self.call(self.request())
        for actual, expected in zip(value['materials'], original):
            for key, expected_value in expected.items():
                if key not in {'path', 'frames'}:
                    self.assertEqual(actual[key], expected_value)
        compared = 0
        actual_frames = value['materials'][1]['frames']
        for path in original[1]['frames']:
            file = Path(path)
            if file.exists():
                candidate = next(name for name in actual_frames if Path(name).name == file.name)
                self.assertEqual((self.root / candidate).read_bytes(), file.read_bytes())
                compared += 1
        self.assertGreater(compared, 0)
        self.assertEqual(len(actual_frames), 6)

    def test_invalid_and_unknown_materials_are_partial_without_fake_frames_or_analysis(self):
        (self.root / 'broken.jpg').write_bytes(b'not an image')
        (self.root / 'broken.mp4').write_bytes(b'not a video')
        (self.root / 'broken.wav').write_bytes(b'not an audio')
        (self.root / 'unsupported.bin').write_bytes(b'not previewed')
        value = self.call(self.request(materialPaths=['source.md', 'broken.jpg', 'broken.mp4', 'broken.wav', 'unsupported.bin']))
        self.assertEqual(value['status'], 'partial')
        self.assertEqual(len(value['artifacts']), 1)
        self.assertEqual(value['analysisStatus'], 'unverified')
        self.assertTrue(all('error' in material for material in value['materials'][1:]))
        self.assertTrue(all('frames' not in material for material in value['materials']))
        self.assertNotIn('preview', value['materials'][-1])

    def test_workspace_boundaries_extra_fields_and_existing_output_are_refused(self):
        for change in [{'materialPaths': []}, {'materialPaths': self.names * 13},
                       {'materialPaths': ['../outside.png']}, {'materialPaths': [str(self.root / 'cover.png')]},
                       {'materialPaths': ['https://host/source.mp4']}, {'materialPaths': ['missing.png']},
                       {'materialPaths': ['.']}, {'outputDirectory': '../escape'},
                       {'outputDirectory': 'inputs/replaced'}, {'provider': 'unregistered'}, {'framesPerVideo': 301}]:
            self.call(self.request(**change), success=False)
            self.assertFalse((self.root / 'outputs/intake').exists())
        value = self.call(self.request())
        before = {a['path']: (self.root / a['path']).read_bytes() for a in value['artifacts']}
        self.call(self.request(), success=False)
        for path, data in before.items():
            self.assertEqual((self.root / path).read_bytes(), data)

    def test_symlink_source_escape_is_refused(self):
        with tempfile.TemporaryDirectory() as outside:
            file = Path(outside) / 'source.md'
            file.write_text('external workspace material')
            (self.root / 'linked.md').symlink_to(file)
            self.call(self.request(materialPaths=['linked.md']), success=False)
        self.assertFalse((self.root / 'outputs/intake').exists())

    def test_output_alias_cannot_redirect_delivery_into_inputs_or_replace_a_dangling_link(self):
        output = self.root / 'outputs'
        output.mkdir()
        source = self.root / 'inputs'
        source.mkdir()
        (output / 'alias').symlink_to(source, target_is_directory=True)
        self.call(self.request(outputDirectory='outputs/alias/intake'), success=False)
        self.assertFalse((source / 'intake').exists())
        (output / 'dangling').symlink_to(output / 'not-created', target_is_directory=True)
        self.call(self.request(outputDirectory='outputs/dangling'), success=False)
        self.assertFalse((output / 'not-created').exists())

    def test_source_change_during_analysis_publishes_nothing(self):
        paths = ContentPaths(self.root)
        paths.root.mkdir(parents=True, exist_ok=True)
        original_bind = content_material_intake.bind
        def changed(original, *args):
            result = original_bind(original, *args)
            main = original['main']
            def run():
                code = main()
                (self.root / 'source.md').write_text('changed while preparing')
                return code
            original['main'] = run
            return result
        with patch.object(content_material_intake, 'bind', side_effect=changed):
            with self.assertRaisesRegex(ValueError, 'changed during intake'):
                content_material_intake.execute(paths, self.request())
        self.assertFalse((self.root / 'outputs/intake').exists())

    def test_pixel_budget_prevents_large_image_and_video_frame_decode(self):
        paths = ContentPaths(self.root)
        paths.root.mkdir(parents=True, exist_ok=True)
        with patch.object(Image, 'MAX_IMAGE_PIXELS', 1000):
            value = content_material_intake.execute(paths, self.request(materialPaths=['cover.png', 'source.mp4']))
        self.assertEqual(value['status'], 'partial')
        self.assertEqual(len(value['artifacts']), 1)
        self.assertTrue(all('error' in material for material in value['materials']))

    def test_original_text_prefix_is_streamed_and_frames_are_actual_jpeg(self):
        text = self.root / 'large.txt'
        text.write_text('第一段。' * 100_000)
        value = self.call(self.request(materialPaths=['large.txt']))
        self.assertEqual(value['materials'][0]['preview'], ('第一段。' * 100_000)[:400])
        image = self.root / 'wrong.jpg'
        Image.new('RGB', (20, 20), 'red').save(image, format='PNG')
        with self.assertRaisesRegex(ValueError, 'actual JPEG'):
            material_intake_runtime.image_checked(image, frame=True)


if __name__ == '__main__':
    unittest.main()
