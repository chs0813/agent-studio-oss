"""Missing-font provisioning, validated cache reuse, and preserved explicit choices."""
import hashlib
import builtins
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
import media_fonts


class Fonts(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-font-test-')
        self.cache = Path(self.temp.name)
        font = next((Path(p) for p in [os.environ.get('ORCA_MEME_TEST_FONT', ''), *media_fonts.HOST_FONTS] if p and Path(p).is_file()), None)
        self.assertIsNotNone(font, 'Provide ORCA_MEME_TEST_FONT or a usable host font')
        self.data = font.read_bytes()
        for key, value in [('FONT_SHA256', hashlib.sha256(self.data).hexdigest()), ('FONT_BYTES', len(self.data))]:
            mock = patch.object(media_fonts, key, value); mock.start(); self.addCleanup(mock.stop)

    def tearDown(self):
        self.temp.cleanup()

    def test_missing_font_downloads_once_then_reuses_validated_cache(self):
        with patch.object(media_fonts, 'HOST_FONTS', []), patch.object(media_fonts, 'cache_directory', return_value=self.cache), patch.object(media_fonts.urllib.request, 'urlopen', return_value=io.BytesIO(self.data)) as network:
            first = media_fonts.resolve_font([])
            second = media_fonts.resolve_font([])
        self.assertEqual(first, second)
        self.assertEqual(network.call_count, 1)
        self.assertEqual(hashlib.sha256(Path(first).read_bytes()).hexdigest(), media_fonts.FONT_SHA256)
        self.assertTrue((self.cache / 'LICENSE').is_file())

    def test_existing_and_explicit_fonts_never_download(self):
        font = self.cache / 'font.otf'; font.write_bytes(self.data)
        with patch.object(media_fonts.urllib.request, 'urlopen', side_effect=AssertionError('unexpected download')):
            self.assertEqual(media_fonts.resolve_font([str(font)]), str(font))
            self.assertEqual(media_fonts.resolve_font([], str(font)), str(font))
            with self.assertRaisesRegex(ValueError, 'Explicit'):
                media_fonts.resolve_font([], str(self.cache / 'missing.ttf'))

    def test_corruption_and_network_failure_leave_no_partial_font(self):
        with patch.object(media_fonts, 'HOST_FONTS', []), patch.object(media_fonts, 'cache_directory', return_value=self.cache):
            with patch.object(media_fonts.urllib.request, 'urlopen', return_value=io.BytesIO(b'corrupt')):
                with self.assertRaisesRegex(ValueError, 'checksum|size'):
                    media_fonts.resolve_font([])
            self.assertFalse((self.cache / media_fonts.FONT_NAME).exists())

            self.assertEqual(list(self.cache.glob('.font-*')), [])
            with patch.object(media_fonts.urllib.request, 'urlopen', side_effect=OSError('offline')):
                with self.assertRaisesRegex(ValueError, 'download failed'):
                    media_fonts.resolve_font([])
            self.assertFalse((self.cache / media_fonts.FONT_NAME).exists())
    def test_ffmpeg_consumers_do_not_require_pillow(self):
        font = self.cache / 'font.otf'; font.write_bytes(self.data)
        imported = builtins.__import__
        def without_pillow(name, *args, **kwargs):
            if name == 'PIL':
                raise ImportError('FFmpeg-only host')
            return imported(name, *args, **kwargs)
        with patch.object(builtins, '__import__', side_effect=without_pillow):
            self.assertEqual(media_fonts.resolve_font([str(font)]), str(font))



if __name__ == '__main__':
    unittest.main()
