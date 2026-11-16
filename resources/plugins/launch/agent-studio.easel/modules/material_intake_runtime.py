"""Bound pristine material helpers to installed host tools and isolated frame folders."""
import argparse
import json
import math
from pathlib import Path
import shutil
import subprocess
from types import SimpleNamespace


def image_checked(source, *, frame=False):
    from PIL import Image
    try:
        with Image.open(source) as image:
            if frame and image.format != 'JPEG':
                raise ValueError('Original intake frames must be actual JPEG images')
            if Image.MAX_IMAGE_PIXELS is not None and image.width * image.height > Image.MAX_IMAGE_PIXELS:
                raise ValueError('Material exceeds the configured Pillow pixel budget')
            image.verify()
        with Image.open(source) as image:
            image.load()
    except Image.DecompressionBombError as error:
        raise ValueError('Material exceeds the configured Pillow pixel budget') from error


def media_checked(data, source, kind):
    if kind == 'video':
        from PIL import Image
    duration = float(data.get('format', {}).get('duration', 0))
    stream = next((s for s in data.get('streams', []) if s.get('codec_type') == kind), None)
    if not stream or not math.isfinite(duration) or duration <= 0:
        raise ValueError('Material has no actual nonempty ' + kind + ' stream')
    containers = set(data.get('format', {}).get('format_name', '').split(','))
    suffix = source.suffix.lower()
    container = ('mov' if suffix in {'.mp4', '.mov', '.m4v', '.m4a'} else
                 'matroska' if suffix in {'.mkv', '.webm'} else suffix[1:])
    if container not in containers:
        raise ValueError('Material container differs from its declared media kind')
    if kind == 'video' and (not stream.get('width') or not stream.get('height') or
        (Image.MAX_IMAGE_PIXELS is not None and stream['width'] * stream['height'] > Image.MAX_IMAGE_PIXELS)):
        raise ValueError('Material video dimensions exceed the configured image budget')


def bind(original, selected, sources, argv):
    namespace = original['main'].__globals__
    observed = {}
    cache = {}
    frame_times = iter(())
    def output(args, **options):
        actual = [selected[args[0]]['path'], *args[1:]]
        if '-show_entries' in actual:
            index = actual.index('-show_entries') + 1
            actual[index] = actual[index].replace('format=duration:', 'format=duration,format_name:')
        raw = subprocess.check_output(actual, timeout=30, **options)
        observed[str(args[-1])] = json.loads(raw)
        return raw
    def run(args, **options):
        actual = [selected[args[0]]['path'], '-nostdin', *args[1:]]
        # Default MJPEG negotiation rejected a real 0.08s sample on FFmpeg 9; JPEG needs full range.
        actual[-1:-1] = ['-vf', 'scale=out_range=full', '-pix_fmt', 'yuv420p', '-color_range', 'pc']
        # Two-decimal rounding moved the last 12fps sample past EOF; retain the original midpoint.
        actual[actual.index('-ss') + 1] = f'{max(0, next(frame_times) - 0.000001):.6f}'
        observed.setdefault('frameCommands', []).append(actual)
        try:
            return subprocess.run(actual, timeout=30, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **options)
        except subprocess.CalledProcessError as error:
            key = str(args[args.index('-i') + 1])
            observed.setdefault('frameErrors', {}).setdefault(key, []).append(error.stderr.decode('utf-8', errors='replace')[:1000])
            raise
    namespace['subprocess'] = SimpleNamespace(check_output=output, run=run, STDOUT=subprocess.STDOUT)
    namespace['shutil'] = SimpleNamespace(which=lambda name: selected[name]['path'] if name in selected else shutil.which(name))
    video_info = original['video_info']
    def info(source):
        key = str(source)
        if key not in cache:
            value = video_info(source)
            try:
                media_checked(observed.get(key, {}), source, 'video')
            except (OSError, ValueError, TypeError) as error:
                value = {'error': str(error)[:1000]}
            cache[key] = value
        return cache[key]
    namespace['video_info'] = info
    extract = original['extract_frames']
    ids = iter(f'm{index:03d}' for index, source in enumerate(sources, 1) if original['classify'](source) == 'video')
    def frames(source, directory, count):
        nonlocal frame_times
        duration = info(source).get('duration_sec', 0)
        frame_times = iter(duration * (index + 0.5) / count for index in range(count))
        # Different source directories can contain the same stem; never share their output files.
        return extract(source, Path(directory) / next(ids), count)
    namespace['extract_frames'] = frames
    def preview(source, count=400):
        # Preserve the original prefix without loading the entire source file into memory.
        with source.open(encoding='utf-8', errors='replace') as stream:
            return stream.read(count)
    namespace['text_preview'] = preview
    def parser(*args, **options):
        actual = argparse.ArgumentParser(*args, **options)
        parse = actual.parse_args
        actual.parse_args = lambda: parse(argv)
        return actual
    namespace['argparse'] = SimpleNamespace(ArgumentParser=parser)
    return observed, output
