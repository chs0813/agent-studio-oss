"""Original ASS events and presets, adapted to actual output pixels and the existing font owner."""
import json
import os
import re
from pathlib import Path
import shutil

from content_paths import digest
from clipify_inputs import words
from media_fonts import resolve_font


def validate_words(path, duration, timing):
    data, count = words(path)
    if not timing['audioStartOffsetsSeconds']:
        raise ValueError('Clipify local ASR words require the selected clip audio')
    offset = timing['audioStartOffsetsSeconds'][0]
    maximum = max(word['end'] + offset for segment in data['segments'] for word in segment['words'])
    if maximum > duration + .05:
        raise ValueError('Clipify word times exceed the selected clip; transcribe the trimmed clip, not the full source')
    for segment in data['segments']:
        for word in segment['words']:
            word['start'] += offset
            word['end'] += offset
    return data, count


def font(style, stage, unicode_words):
    from PIL import ImageFont
    requested = 'Helvetica' if style == 'minimal' else 'Arial Black'
    windows = Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts'
    candidates = ([Path('/System/Library/Fonts/Helvetica.ttc'), windows / 'arial.ttf']
                  if style == 'minimal' else [Path('/System/Library/Fonts/Supplemental/Arial Black.ttf'),
                                             windows / 'ariblk.ttf'])
    paths = [Path(resolve_font(candidates))]
    if unicode_words:
        fallback = Path(resolve_font([]))
        if fallback not in paths:
            paths.append(fallback)
    destination = stage / 'fonts'
    destination.mkdir()
    actual = []
    for index, path in enumerate(paths):
        family = ImageFont.truetype(str(path), 32).getname()[0]
        if any(char in family for char in ',\r\n'):
            raise ValueError('Clipify font family cannot be represented in original ASS styles')
        copied = destination / f'font-{index}{path.suffix}'
        shutil.copyfile(path, copied)
        sha = digest(path)
        if sha != digest(copied):
            raise ValueError('Clipify font changed while staging')
        actual.append({'path': str(path), 'sha256': sha, 'fontFamily': family,
            'requestedFamily': requested if index == 0 else 'Unicode fallback',
            'fallback': index > 0 or family.casefold() != requested.casefold()})
    return actual


def adapt(path, geometry, family, font_paths=None):
    width, height = geometry['outputWidth'], geometry['outputHeight']
    factor = min(width / 1080, height / 1920)
    lines = path.read_text(encoding='utf-8').splitlines()
    actual_size, available = None, None
    adjusted, minimum = 0, None
    for index, line in enumerate(lines):
        if line.startswith('PlayResX:'):
            lines[index] = f'PlayResX: {width}'
        elif line.startswith('PlayResY:'):
            lines[index] = f'PlayResY: {height}'
        elif line.startswith('Style: '):
            fields = line.removeprefix('Style: ').split(',')
            fields[1] = family
            for field in [2, 16, 17]:
                fields[field] = str(round(float(fields[field]) * factor, 3))
            for field, scale in [(19, width / 1080), (20, width / 1080), (21, height / 1920)]:
                fields[field] = str(round(float(fields[field]) * scale))
            lines[index] = 'Style: ' + ','.join(fields)
            actual_size = float(fields[2])
            available = width - int(fields[19]) - int(fields[20]) - 2 * float(fields[16]) - abs(float(fields[17]))
        elif line.startswith('Dialogue: ') and font_paths:
            from PIL import ImageFont
            fields = line.split(',', 9)
            text = re.sub(r'\{[^}]*\}', '', fields[9])
            sizes = []
            for file in font_paths:
                face = ImageFont.truetype(str(file), max(1, round(actual_size)))
                # libass requests REAL_DIM (ascender+descender), while Pillow's size is EM.
                sizes.append(face.getlength(text) * actual_size / sum(face.getmetrics()))
            measured = max(sizes) * 1.05
            if measured > available:
                size = actual_size * available / measured
                fields[9] = f'{{\\fs{size:.3f}}}' + fields[9]
                lines[index] = ','.join(fields)
                adjusted += 1
                minimum = size if minimum is None else min(minimum, size)
    path.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return {'captionFitAdjustedEvents': adjusted,
            'minimumRenderedFontSize': round(minimum or actual_size, 3)}


def build(paths, source, request, input_info, timing, geometry, stage, invoke):
    data, count = validate_words(source, input_info['durationSeconds'], timing)
    derived = stage / 'local-words.json'
    derived.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
    subtitle = stage / 'captions.ass'
    value = invoke({'mode': 'captions', 'transcriptPath': str(derived), 'style': request['style'],
                    'outputPath': str(subtitle)})
    unicode_words = any(ord(char) > 127 for segment in data['segments']
                        for word in segment['words'] for char in word['word'])
    actual_fonts = font(request['style'], stage, unicode_words)
    fit = adapt(subtitle, geometry, actual_fonts[0]['fontFamily'], [font['path'] for font in actual_fonts])
    return subtitle, count, actual_fonts, value, fit
