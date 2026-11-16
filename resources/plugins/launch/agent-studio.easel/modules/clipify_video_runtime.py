"""Pinned existing tools, actual displayed frames and common A/V timestamp origin."""
import json
import math
import subprocess

from reframe_runtime import probe as original_probe
from clipify_video_filters import DISPLAY


def run(args, stage, commands, timeout=300):
    commands.append(args.copy())
    try:
        result = subprocess.run(args, cwd=stage, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired as error:
        raise ValueError('Clipify video phase timed out without publishing exports') from error
    if result.returncode:
        raise ValueError('Clipify video phase failed: ' + result.stderr[-5000:])
    return result


def info(path, selected, commands):
    try:
        return original_probe(path, selected, commands, timeout=30)
    except subprocess.TimeoutExpired as error:
        raise ValueError('Clipify stream inspection timed out') from error


def stream_timing(source, selected, stage, commands, duration):
    args = [selected['ffprobe']['path'], '-v', 'error', '-show_entries',
            'stream=codec_type,start_time:format=start_time', '-of', 'json', str(source)]
    data = json.loads(run(args, stage, commands, 30).stdout)
    def time(value, fallback):
        if value in (None, 'N/A'):
            return fallback
        result = float(value)
        if not math.isfinite(result):
            raise ValueError('Clipify source has invalid actual stream timing')
        return result
    default = time(data.get('format', {}).get('start_time'), 0)
    streams = data.get('streams', [])
    videos = [time(s.get('start_time'), default) for s in streams if s['codec_type'] == 'video']
    audios = [time(s.get('start_time'), default) for s in streams if s['codec_type'] == 'audio']
    origin = min([videos[0], *audios])
    offsets = [start - origin for start in [videos[0], *audios]]
    if any(offset > duration for offset in offsets):
        raise ValueError('Clipify source stream offset exceeds its actual duration')
    return {'videoStartOffsetSeconds': offsets[0], 'audioStartOffsetsSeconds': offsets[1:]}


def sample(source, input_info, selected, stage, commands):
    seconds = input_info['durationSeconds'] / 2
    args = [selected['ffmpeg']['path'], '-v', 'error', '-nostats', '-i', str(source),
            '-ss', f'{seconds:.9f}', '-vf', DISPLAY, '-frames:v', '1', 'probe.png']
    run(args, stage, commands, 30)
    displayed = info(stage / 'probe.png', selected, commands)
    return seconds, displayed


def draw_rois(selected, stage, geometry, commands):
    boxes = []
    for key, color in [('leftMouth', 'cyan'), ('rightMouth', 'magenta'),
                       ('leftTile', 'green'), ('rightTile', 'yellow')]:
        if key in geometry:
            box = geometry[key]
            boxes.append(f"drawbox=x={box['x']}:y={box['y']}:w={box['width']}:h={box['height']}:color={color}@0.9:t=2")
    if not boxes:
        return None
    run([selected['ffmpeg']['path'], '-v', 'error', '-nostats', '-i', 'probe.png',
         '-vf', ','.join(boxes), '-frames:v', '1', 'rois.png'], stage, commands, 30)
    return stage / 'rois.png'
