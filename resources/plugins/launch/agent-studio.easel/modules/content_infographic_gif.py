"""Execute the byte-identical original GIF chart CLI using its output-path helper."""
import json
import math
import os
from pathlib import Path
import subprocess
import sys

RUNNER = Path(__file__).with_name('content_infographic_runner.py')
CHARTS = {'bar-race', 'count-up', 'progress', 'line-grow'}


def number(request, field, default, minimum, maximum, integer=False):
    value = request.get(field, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not minimum <= value <= maximum or (integer and not isinstance(value, int)):
        raise ValueError(field + ' must be ' + ('an integer' if integer else 'a finite number') + ' between ' + str(minimum) + ' and ' + str(maximum))
    return value


def render(source, temporary, request, width, height):
    chart = request.get('chart')
    if chart not in CHARTS:
        raise ValueError('Choose an original GIF chart: bar-race, count-up, progress or line-grow')
    fps = number(request, 'fps', 20, 1, 30, True)
    duration = number(request, 'duration', 4, 0.2, 10)
    style = request.get('style', 'ring')
    if style not in {'ring', 'bar'}:
        raise ValueError('Progress style must be ring or bar')
    ratio = 1 if chart == 'progress' and style == 'ring' else 3.2 if chart == 'progress' else 16 / 9
    actual_height = height or round(width / ratio)
    # Original renderer retains all RGB frames and palettes in memory.
    if width * actual_height * max(2, round(fps * duration)) > 96_000_000:
        raise ValueError('GIF frame dimensions and duration exceed the original in-memory renderer budget; reduce width, height, fps or duration')
    try:
        data = json.loads(source.read_text(), parse_constant=lambda value: (_ for _ in ()).throw(ValueError('Non-finite JSON number: ' + value)))
    except json.JSONDecodeError as error:
        raise ValueError('GIF input must be valid JSON') from error
    if not isinstance(data, dict):
        raise ValueError('GIF data must be a JSON object')
    output = temporary / 'outputs/动画图表/chart.gif'
    args = [sys.executable, '-B'] + (['-S'] if sys.flags.no_site else []) + [str(RUNNER), chart, '--data', str(source), '--output', str(output),
            '--width', str(width), '--fps', str(fps), '--duration', str(duration)]
    if height:
        args += ['--height', str(height)]
    if request.get('title'):
        args += ['--title', request['title']]
    if chart == 'progress':
        args += ['--style', style]
    if chart == 'bar-race':
        args += ['--top-n', str(number(request, 'topN', 10, 1, 100, True))]
    try:
        result = subprocess.run(args, cwd=temporary, env={**os.environ, 'EASEL_ROOT': str(temporary), 'PYTHONDONTWRITEBYTECODE': '1'},
                                capture_output=True, text=True, timeout=120)
    except subprocess.TimeoutExpired as error:
        raise ValueError('Original GIF renderer timed out; no export was published') from error
    if result.returncode or not output.is_file():
        raise ValueError('Original GIF rendering failed; no export was published: ' + result.stderr[-900:])
    from PIL import Image
    with Image.open(output) as image:
        animation = {'width': image.width, 'height': image.height, 'frames': image.n_frames,
                     'durationMs': 0, 'loop': image.info.get('loop', 0)}
        for frame in range(image.n_frames):
            image.seek(frame)
            animation['durationMs'] += image.info.get('duration', 0)
    return output, animation
