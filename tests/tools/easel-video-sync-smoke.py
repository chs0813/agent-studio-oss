"""Compare decoded sample windows, retaining rejection of real audio delays."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths
from video_gate_sync import prepare, execute
from video_runtime import tools


class SyncTest(unittest.TestCase):
    def test_packet_timestamps_do_not_create_drift_but_real_delay_still_fails(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            ffmpeg = tools()['ffmpeg']['path']

            def convert(*arguments):
                subprocess.run([ffmpeg, '-v', 'error', *map(str, arguments)],
                               check=True, capture_output=True, timeout=20)

            convert('-f', 'lavfi', '-i', 'anoisesrc=d=3:r=48000:seed=42',
                    '-af', 'asetpts=1.04*PTS', '-c:a', 'aac', root / 'packets.m4a')
            convert('-i', root / 'packets.m4a', '-ac', 1, '-ar', 48000,
                    '-c:a', 'pcm_s16le', root / 'decoded.wav')
            convert('-i', root / 'decoded.wav', '-af', 'adelay=80', root / 'delayed.wav')
            paths = ContentPaths(root)
            for test, expected in [('decoded.wav', True), ('delayed.wav', False)]:
                request = {'audioSync': {'referencePath': 'packets.m4a', 'testPath': test,
                           'windows': [[0, 1], [1, 2], [2, 3]], 'toleranceMs': 15}}
                prepared, _ = prepare(paths, request['audioSync'])
                gate, _, commands = execute(request, prepared, root)
                self.assertEqual(gate['passed'], expected, gate['report'])
                if not expected:
                    self.assertIn('+80.0 ms', gate['report'])
                self.assertEqual(len(commands), 6)


if __name__ == '__main__':
    unittest.main()
