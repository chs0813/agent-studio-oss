"""Preserve actual model word boundaries independently of the original subtitle line splitting."""
import json
import math
from types import SimpleNamespace


def observe(model, state):
    state['wordSegments'] = []

    def transcribe(*args, **kwargs):
        segments, info = model.transcribe(*args, **{**kwargs, 'word_timestamps': True})

        def captured():
            for segment in segments:
                words = []
                for word in segment.words or []:
                    start, end = word.start, word.end
                    if (not math.isfinite(start) or not math.isfinite(end) or start < 0
                            or end < start or not isinstance(word.word, str)):
                        raise ValueError('ASR returned invalid actual word timestamps')
                    words.append({'start': start, 'end': end, 'word': word.word,
                                  'probability': word.probability})
                state['wordSegments'].append({'start': segment.start, 'end': segment.end,
                                              'text': segment.text, 'words': words})
                yield segment

        return captured(), info

    return SimpleNamespace(transcribe=transcribe)


def render(original, state, cues, metadata):
    data = json.loads(original(cues, metadata))
    data.update(wordTimestamps=True, wordSegments=state['wordSegments'])
    return json.dumps(data, ensure_ascii=False, indent=2)
