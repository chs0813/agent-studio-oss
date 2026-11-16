"""Verify real-boundary capture semantics without inferring times from subtitle text."""
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from asr_word_timestamps import observe, render
from asr_request import prepare


class ActualWordTiming(unittest.TestCase):
    def test_consumes_the_actual_iterator_once_and_keeps_unequal_word_boundaries(self):
        words = [SimpleNamespace(start=1.1, end=1.22, word=' Ask', probability=.93),
                 SimpleNamespace(start=1.4, end=1.97, word=' not', probability=.89)]
        segment = SimpleNamespace(start=1.0, end=2.0, text=' Ask not', words=words)
        info = SimpleNamespace(language='en')
        model = SimpleNamespace(transcribe=Mock(return_value=(iter([segment]), info)))
        state = {}
        proxy = observe(model, state)
        iterator, returned_info = proxy.transcribe('input.flac', language='en')
        self.assertIs(returned_info, info)
        self.assertEqual(state['wordSegments'], [])
        self.assertEqual(list(iterator), [segment])
        self.assertEqual(list(iterator), [])
        model.transcribe.assert_called_once_with('input.flac', language='en', word_timestamps=True)
        self.assertEqual(state['wordSegments'][0]['words'][0],
                         {'start': 1.1, 'end': 1.22, 'word': ' Ask', 'probability': .93})
        legacy = lambda cues, metadata: json.dumps({**metadata, 'segments': cues})
        original_cues = [{'start': 1.0, 'end': 2.0, 'text': 'Ask not'}]
        actual = json.loads(render(legacy, state, original_cues, {'source': 'input.flac'}))
        self.assertEqual(actual['segments'], original_cues)
        self.assertEqual(actual['wordSegments'][0]['words'][1]['end'], 1.97)
        self.assertTrue(actual['wordTimestamps'])

    def test_invalid_model_boundaries_do_not_create_fabricated_word_timings(self):
        for start, end in [(float('nan'), 2), (-1, 2), (2, 1)]:
            word = SimpleNamespace(start=start, end=end, word='word', probability=.9)
            segment = SimpleNamespace(start=0, end=3, text='word', words=[word])
            model = SimpleNamespace(transcribe=lambda *args, **kwargs: (iter([segment]), None))
            iterator, _ = observe(model, {}).transcribe('input.wav')
            with self.assertRaisesRegex(ValueError, 'invalid actual word'):
                list(iterator)

    def test_rejects_wrong_formats_and_types_before_loading_any_model(self):
        for fields in [{'wordTimestamps': True}, {'wordTimestamps': True, 'format': 'srt'},
                       {'wordTimestamps': 'true', 'format': 'json'}]:
            with self.assertRaises(ValueError):
                prepare(None, {'mode': 'transcribe', **fields})


if __name__ == '__main__':
    unittest.main()
