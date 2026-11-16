"""Keep original silence decisions while concatenating corresponding A/V segments together."""
import math
import re


def synchronized_graph(original):
    match = re.fullmatch(
        r"\[0:v\]select='(.+)',setpts=N/FRAME_RATE/TB\[v\];"
        r"\[0:a\]aselect='(.+)',asetpts=N/SR/TB\[a\]", original)
    if not match or match[1] != match[2]:
        raise ValueError('Original silence filter changed; cannot safely preserve A/V keep intervals')
    intervals = []
    previous = -1
    for item in match[1].split('+'):
        pair = re.fullmatch(r'between\(t,(\d+\.\d{3}),(\d+\.\d{3})\)', item)
        if not pair:
            raise ValueError('Original silence intervals must contain only generated numeric times')
        start, end = map(float, pair.groups())
        if not all(map(math.isfinite, [start, end])) or end <= start or start < previous:
            raise ValueError('Original silence intervals must be positive and ordered')
        previous = start
        # Original select is a union: large pad values may overlap, but must not duplicate media.
        if intervals and start <= intervals[-1][1]:
            intervals[-1][1] = max(intervals[-1][1], end)
        else:
            intervals.append([start, end])
    parts, streams = [], []
    for index, (start, end) in enumerate(intervals):
        # Both streams use the same cut origin; their first retained frames need not coincide.
        parts += [f'[0:v]trim=start={start:.3f}:end={end:.3f},setpts=PTS-{start:.3f}/TB[v{index}]',
                  f'[0:a]atrim=start={start:.3f}:end={end:.3f},asetpts=PTS-{start:.3f}/TB[a{index}]']
        streams.append(f'[v{index}][a{index}]')
    return ';'.join(parts) + ';' + ''.join(streams) + f'concat=n={len(intervals)}:v=1:a=1[v][a]'
