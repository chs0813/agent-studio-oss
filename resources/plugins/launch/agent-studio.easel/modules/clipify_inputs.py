"""Check the actual timing/PCM contracts required by the original four helpers."""
import json
import re
from clipify_request import number


def json_file(path):
    if path.stat().st_size > 4 * 1024 * 1024:
        raise ValueError('Clipify structured input exceeds the existing 4 MiB record budget')
    return json.loads(path.read_text(encoding='utf-8'))


def motion(path):
    if path.stat().st_size > 4 * 1024 * 1024:
        raise ValueError('Clipify motion input exceeds the existing 4 MiB structured input budget')
    times, values = [], []
    current = None
    with path.open(encoding='utf-8') as stream:
        for line in stream:
            match = re.match(r'frame:\d+\s+pts:\d+\s+pts_time:([0-9.]+)', line)
            if line.startswith('frame:'):
                if not match or current is not None:
                    raise ValueError('Clipify motion frame has invalid time or missing energy')
                current = float(match.group(1))
            if line.startswith('lavfi.signalstats.YAVG='):
                if current is None:
                    raise ValueError('Clipify motion energy has no actual frame time')
                times.append(current)
                values.append(number(float(line.split('=', 1)[1]), 'motion energy'))
                current = None
    if (current is not None or not times or abs(times[0]) > .0001
            or any(abs(b - a - 1 / 30) > .0001 for a, b in zip(times, times[1:]))):
        raise ValueError('Original Clipify motion requires actual normalized 30fps samples starting at zero')
    return times, values


def timeline(path):
    segments = json_file(path)
    if not isinstance(segments, list) or not segments:
        raise ValueError('Clipify requires a nonempty speaker timeline')
    end = 0.0
    for segment in segments:
        if not isinstance(segment, dict) or set(segment) != {'start', 'end', 'speaker'}:
            raise ValueError('Invalid Clipify speaker segment')
        start = number(segment['start'], 'segment start')
        stop = number(segment['end'], 'segment end', positive=True)
        if abs(start - end) > .0001 or stop <= start or segment['speaker'] not in ('left', 'right'):
            raise ValueError('Clipify speaker timeline must cover contiguous local time from zero')
        end = stop
    return segments


def words(path):
    data = json_file(path)
    if not isinstance(data, dict):
        raise ValueError('Clipify requires actual ASR word JSON')
    segments = data.get('wordSegments', data.get('segments'))
    if not isinstance(segments, list):
        raise ValueError('Clipify requires actual ASR word segments')
    count, previous = 0, -1.0
    for segment in segments:
        if not isinstance(segment, dict) or not isinstance(segment.get('words'), list):
            raise ValueError('ASR line timings cannot substitute for actual Clipify word timings')
        for word in segment['words']:
            if not isinstance(word, dict) or not isinstance(word.get('word'), str) or not word['word'].strip():
                raise ValueError('Invalid actual Clipify word text')
            if any(char in word['word'] for char in '{}\\\r\n'):
                raise ValueError('Clipify word text must not contain ASS controls or event separators')
            start = number(word.get('start'), 'word start')
            end = number(word.get('end'), 'word end')
            if start < previous or end < start:
                raise ValueError('Actual Clipify words must be ordered with valid durations')
            previous, count = start, count + 1
    if not count:
        raise ValueError('Clipify subtitle input has no actual words')
    return {'segments': segments}, count
