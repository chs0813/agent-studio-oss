"""Original layout geometry, local words and source timing remain explicit at the media boundary."""
from pathlib import Path
import json
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] /
    'resources/plugins/launch/agent-studio.easel/modules'))
from content_paths import ContentPaths
from clipify_video_request import prepare
from clipify_video_geometry import geometry
from clipify_video_filters import layout_filter, right_enable
from clipify_video_captions import validate_words, adapt
from clipify_video_runtime import stream_timing


class ClipifyVideoBoundary(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='easel-clipify-video-')
        self.root = Path(self.temporary.name).resolve()
        (self.root / 'clip.mp4').write_bytes(b'fixture-path-only')
        self.paths = ContentPaths(self.root)

    def tearDown(self):
        self.temporary.cleanup()

    def test_center_geometry_preserves_each_original_requested_aspect(self):
        for aspect, expected in [('9:16', (1080, 1920)), ('16:9', (1920, 1080)),
                                 ('1:1', (1080, 1080))]:
            value = geometry({'format': aspect, 'layout': 'center'}, 640, 360)
            self.assertEqual((value['outputWidth'], value['outputHeight']), expected)
            self.assertLessEqual(value['cropX'] + value['cropWidth'], 640)
            self.assertLessEqual(value['cropY'] + value['cropHeight'], 360)
            self.assertEqual(value['cropWidth'] % 2, 0)
            self.assertEqual(value['cropHeight'] % 2, 0)

    def test_faces_use_supplied_actual_pixels_and_split_tiles_do_not_stretch(self):
        request = {'format': '9:16', 'layout': 'split',
            'leftMouth': {'x': 100, 'y': 100, 'width': 80, 'height': 30},
            'rightMouth': {'x': 430, 'y': 100, 'width': 80, 'height': 30},
            'leftTile': {'x': 10, 'y': 20, 'width': 280, 'height': 300},
            'rightTile': {'x': 340, 'y': 20, 'width': 280, 'height': 300}}
        value = geometry(request, 640, 360)
        for key in ['leftTile', 'rightTile']:
            tile = value[key]
            self.assertLessEqual(tile['x'] + tile['width'], 640)
            self.assertLessEqual(tile['y'] + tile['height'], 360)
            self.assertAlmostEqual(tile['width'] / tile['height'], 1080 / 960, delta=.02)
        bad = {**request, 'leftMouth': {**request['leftMouth'], 'x': 600}}
        with self.assertRaises(ValueError):
            geometry(bad, 640, 360)

    def test_right_tile_switches_at_original_pan_boundaries_and_keeps_last_speaker(self):
        segments = [{'start': 0, 'end': 1, 'speaker': 'left'},
                    {'start': 1, 'end': 2, 'speaker': 'right'},
                    {'start': 2, 'end': 3, 'speaker': 'left'},
                    {'start': 3, 'end': 3.9667, 'speaker': 'right'}]
        expression = right_enable(segments, .2)
        self.assertIn('lt(t-0.2,2)', expression)
        self.assertIn('gte(t-0.2,3)', expression)
        self.assertNotIn('between', expression)

    def test_render_input_is_closed_and_uses_new_workspace_outputs(self):
        request = {'operation': 'clipify.run', 'mode': 'render', 'inputPath': 'clip.mp4',
                   'format': '1:1', 'layout': 'center'}
        sources, output = prepare(self.paths, request)
        self.assertEqual(sources, [self.root / 'clip.mp4'])
        self.assertEqual(output, self.root / 'outputs/clipify/render.mp4')
        for fields in [{'model': 'other'}, {'download': True}, {'format': '4:3'},
                       {'outputPath': '../escape.mp4'}, {'layout': 'pan'},
                       {'style': 'opus'}, {'inputPath': '../other.mp4'}]:
            with self.assertRaises((ValueError, FileNotFoundError)):
                prepare(self.paths, {**request, **fields})

    def test_actual_audio_origin_translates_words_without_estimating_intervals(self):
        words = self.root / 'words.json'
        original = {'wordSegments': [{'words': [
            {'word': 'One', 'start': .12, 'end': .25},
            {'word': 'two', 'start': .85, 'end': 1.12}]}]}
        words.write_text(json.dumps(original))
        data, count = validate_words(words, 2, {'audioStartOffsetsSeconds': [.4]})
        self.assertEqual(count, 2)
        self.assertEqual(data['segments'][0]['words'][0]['start'], .52)
        self.assertEqual(data['segments'][0]['words'][1]['end'], 1.52)
        self.assertEqual(json.loads(words.read_text()), original)
        for duration, timing in [(1, {'audioStartOffsetsSeconds': [.4]}),
                                 (2, {'audioStartOffsetsSeconds': []})]:
            with self.assertRaises(ValueError):
                validate_words(words, duration, timing)

    def test_wide_captions_keep_original_events_and_colors_while_fitting_the_frame(self):
        subtitle = self.root / 'caption.ass'
        event = 'Dialogue: 0,0:00:00.12,0:00:00.85,Default,,0,0,0,,{\\c&H0000FFFF&}One'
        subtitle.write_text('PlayResX: 1080\nPlayResY: 1920\n'
            'Style: Default,Arial Black,100,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,8,3,2,60,60,280,1\n'
            + event + '\n')
        adapt(subtitle, {'outputWidth': 1920, 'outputHeight': 1080}, 'Installed actual family')
        text = subtitle.read_text()
        self.assertIn('PlayResX: 1920\nPlayResY: 1080', text)
        self.assertIn('Style: Default,Installed actual family,56.25', text)
        self.assertIn(event, text)

    def test_only_overwide_word_groups_shrink_without_changing_time_or_highlight(self):
        subtitle = self.root / 'overflow.ass'
        prefix = 'Dialogue: 0,0:00:00.12,0:00:00.85,Default,,0,0,0,,'
        long = '{\\c&H0000FF00&}Americans, ask not what'
        short = '{\\c&H0000FF00&}One'
        subtitle.write_text('PlayResX: 1080\nPlayResY: 1920\n'
            'Style: Default,Arial Black,110,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,8,3,2,60,60,280,1\n'
            + prefix + long + '\n' + prefix + short + '\n')
        class MeasuredFont:
            def getlength(self, text):
                return 1497.31 if text == 'Americans, ask not what' else 100
            def getmetrics(self):
                return (122, 35)
        with patch('PIL.ImageFont.truetype', return_value=MeasuredFont()):
            fit = adapt(subtitle, {'outputWidth': 1080, 'outputHeight': 1920},
                        'Arial Black', [self.root / 'actual-font.ttf'])
        text = subtitle.read_text()
        self.assertEqual(fit['captionFitAdjustedEvents'], 1)
        self.assertLess(fit['minimumRenderedFontSize'], 100)
        self.assertIn(prefix + '{\\fs', text)
        self.assertIn('}' + long, text)
        self.assertIn(prefix + short, text)
        self.assertIn('Style: Default,Arial Black,110.0,', text)

    def test_streams_share_one_origin_and_keep_each_real_audio_offset(self):
        from types import SimpleNamespace
        data = {'format': {'start_time': '10'}, 'streams': [
            {'codec_type': 'video', 'start_time': '10.4'},
            {'codec_type': 'audio', 'start_time': '10'},
            {'codec_type': 'audio', 'start_time': '10.7'}]}
        with patch('clipify_video_runtime.run', return_value=SimpleNamespace(stdout=json.dumps(data))):
            timing = stream_timing(self.root / 'clip.mp4', {'ffprobe': {'path': 'ffprobe'}},
                                   self.root, [], 2)
        self.assertAlmostEqual(timing['videoStartOffsetSeconds'], .4)
        self.assertEqual(len(timing['audioStartOffsetsSeconds']), 2)
        self.assertAlmostEqual(timing['audioStartOffsetsSeconds'][0], 0)
        self.assertAlmostEqual(timing['audioStartOffsetsSeconds'][1], .7)


if __name__ == '__main__':
    unittest.main()
