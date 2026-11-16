"""Default font supply and literal font paths through the original text operation."""
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
from video_runtime import bind


class VideoTextFont(unittest.TestCase):
    def test_missing_original_defaults_use_shared_font_supplier(self):
        original = runpy.run_path(str(MODULES / 'vendor/shared/scripts/video_ops.py'))
        with tempfile.TemporaryDirectory() as directory:
            font = Path(directory) / 'font.ttf'
            font.write_bytes(b'font fixture')
            with patch('media_fonts.resolve_font', return_value=str(font)) as resolve:
                assets = bind(original, {}, [], 'text')
                selected = original['cmd_text'].__globals__['_find_font'](None)
            self.assertEqual(selected, str(font))
            self.assertEqual(assets[0]['path'], str(font))
            self.assertNotIn('DejaVuSans.ttf', str(resolve.call_args))

    def test_non_text_modes_do_not_supply_fonts(self):
        original = runpy.run_path(str(MODULES / 'vendor/shared/scripts/video_ops.py'))
        with patch('media_fonts.resolve_font') as resolve:
            self.assertEqual(bind(original, {}, [], 'info'), [])
        resolve.assert_not_called()

    def test_explicit_font_cannot_escape_workspace(self):
        with tempfile.TemporaryDirectory() as directory:
            parent = Path(directory).resolve()
            root = parent / 'workspace'
            root.mkdir()
            (parent / 'outside.ttf').write_bytes(b'outside font fixture')
            # Input need only exist: font validation precedes media probing.
            (root / 'source.mp4').write_bytes(b'input fixture')
            with self.assertRaisesRegex(ValueError, 'outside the execution workspace'):
                execute(root, {'operation': 'video.run', 'mode': 'text', 'inputPath': 'source.mp4',
                    'parameters': {'text': 'Chinese', 'font': '../outside.ttf'}})


if __name__ == '__main__':
    unittest.main()
