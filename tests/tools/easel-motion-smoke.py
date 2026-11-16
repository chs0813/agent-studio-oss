"""Actual HyperFrames render through the shared production owner, including cold reads."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from PIL import Image

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'


def fixture(root):
    project = root / 'motion'
    project.mkdir()
    (project / 'index.html').write_text('''<!doctype html><html><head><style>
    html,body{margin:0;background:#111;color:#fff}#main{width:320px;height:180px;position:relative;overflow:hidden}
    h1{margin:20px;font:24px sans-serif}#box{position:absolute;top:100px;left:20px;width:30px;height:30px;background:#ff0000}
    </style></head><body><div id="main" data-composition-id="main" data-start="0" data-duration="2" data-width="320" data-height="180">
    <h1>Motion / 动效</h1><div id="box"></div></div><script>
    window.__timelines={main:{duration(){return 2},pause(){},seek(t){document.getElementById('box').style.left=(20+100*t)+'px'}}};
    </script></body></html>''', encoding='utf-8')
    return project


class MotionTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='studio-motion-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        fixture(self.root)

    def call(self, request, *, success=True):
        result = subprocess.run([sys.executable, '-B', str(MODULES / 'content_bridge.py'), '--workspace', str(self.root)],
                                input=json.dumps(request), capture_output=True, text=True, timeout=180)
        self.assertEqual(result.returncode, 0 if success else 2, result.stderr)
        return json.loads(result.stdout)['value'] if success else result.stderr

    def test_real_render_records_and_new_process_recovers_actual_bytes(self):
        request = {'operation': 'motion.render', 'projectPath': 'motion', 'outputPath': 'outputs/motion.mp4', 'fps': 15, 'quality': 'draft'}
        source = (self.root / 'motion/index.html').read_bytes()
        value = self.call(request)
        self.assertEqual(value['kind'], 'motion_video')
        self.assertEqual(value['status'], 'passed')
        self.assertEqual((value['outputInfo']['width'], value['outputInfo']['height']), (320, 180))
        self.assertAlmostEqual(value['outputInfo']['durationSeconds'], 2, delta=0.1)
        self.assertTrue(value['audits']['check']['ok'])
        artifact = value['artifacts'][0]
        output = self.root / artifact['path']
        self.assertEqual(artifact['sha256'], 'sha256:' + hashlib.sha256(output.read_bytes()).hexdigest())
        for timestamp, left in [(0.25, 45), (1.25, 145)]:
            frame = self.root / f'frame-{timestamp}.png'
            subprocess.run([value['runtimeTools']['ffmpeg']['path'], '-v', 'error', '-ss', str(timestamp),
                            '-i', str(output), '-frames:v', '1', str(frame)], check=True, capture_output=True, timeout=30)
            with Image.open(frame) as image:
                positions = [x for x in range(320) if image.getpixel((x, 115))[0] > 180 and image.getpixel((x, 115))[1] < 80]
                self.assertTrue(positions)
                self.assertAlmostEqual(min(positions), left, delta=8)
        records = self.call({'operation': 'production.list'})
        self.assertEqual(records['items'][0]['operation'], 'motion.render')
        restored = self.call({'operation': 'production.get', 'id': records['items'][0]['id']})
        self.assertEqual(restored['record']['value'], value)
        self.assertEqual((self.root / 'motion/index.html').read_bytes(), source)
        before = output.read_bytes()
        self.call(request, success=False)
        self.assertEqual(output.read_bytes(), before)

    def test_invalid_paths_aliases_and_render_failure_do_not_publish(self):
        request = {'operation': 'motion.render', 'projectPath': 'motion', 'outputPath': 'outputs/rejected.mp4'}
        for extra in [{'projectPath': '../outside'}, {'projectPath': '.'}, {'outputPath': 'motion/index.html'},
                      {'outputPath': 'outputs/bad.webm'}, {'fps': True}, {'quality': 'invalid'}, {'endpoint': 'https://example.invalid'}]:
            self.call({**request, **extra}, success=False)
        (self.root / 'motion/escape').symlink_to(self.root.parent, target_is_directory=True)
        self.call(request, success=False)
        (self.root / 'motion/escape').unlink()
        (self.root / 'motion/index.html').write_text('<html><body>No composition</body></html>')
        self.call(request, success=False)
        self.assertFalse((self.root / 'outputs/rejected.mp4').exists())
        self.assertEqual(self.call({'operation': 'production.list'})['items'], [])


if __name__ == '__main__':
    unittest.main()
