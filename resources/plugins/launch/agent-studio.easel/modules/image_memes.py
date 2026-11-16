"""Original meme layouts through the existing image workspace and export owners."""
import contextlib
import io
import os
from pathlib import Path
import runpy
import tempfile
from types import SimpleNamespace

from content_export_files import publish
from media_fonts import resolve_font

SCRIPT = Path(__file__).with_name('vendor') / 'shared/scripts/meme_ops.py'


def render(root, source, destination, request, resolve_path):
    from PIL import ImageColor

    allowed = {'operation', 'inputPath', 'outputPath', 'layout', 'top', 'bottom', 'caption',
               'stroke', 'noUpper', 'barColor', 'textColor', 'fontPath'}
    if set(request) - allowed:
        raise ValueError('Unknown meme field')
    layout = request.get('layout', 'overlay')
    if layout not in {'overlay', 'top-bar', 'bottom-bar'}:
        raise ValueError('Unsupported meme layout')
    texts = {}
    for field in ['top', 'bottom', 'caption']:
        value = request.get(field)
        if value is not None and (not isinstance(value, str) or len(value) > 16000):
            raise ValueError(f'{field} must be text up to 16000 characters')
        texts[field] = value.strip() if value else None
    if not (texts['top'] or texts['bottom'] or (layout != 'overlay' and texts['caption'])):
        raise ValueError('Provide overlay top/bottom or bar caption/top/bottom text')
    stroke = request.get('stroke')
    if stroke is not None and (isinstance(stroke, bool) or not isinstance(stroke, int)
                               or not 0 <= stroke <= 16384):
        raise ValueError('stroke must be a nonnegative integer no greater than 16384')
    no_upper = request.get('noUpper', False)
    if not isinstance(no_upper, bool):
        raise ValueError('noUpper must be boolean')
    colors = {}
    for field, default in [('barColor', 'white'), ('textColor', 'black')]:
        value = request.get(field, default)
        if not isinstance(value, str) or not 1 <= len(value.strip()) <= 64:
            raise ValueError(f'{field} must be a color')
        ImageColor.getrgb(value.strip())
        colors[field] = value.strip()
    font = request.get('fontPath')
    if font is not None:
        if not isinstance(font, str) or not font:
            raise ValueError('fontPath must be a workspace font file')
        font = str(resolve_path(root, font, existing=True))

    original = runpy.run_path(str(SCRIPT))
    font = resolve_font(original['cmd_make'].__globals__['_FONT_CANDIDATES'], font)
    handle, temporary_name = tempfile.mkstemp(prefix='.easel-meme-', suffix=destination.suffix,
                                             dir=destination.parent)
    os.close(handle)
    temporary = Path(temporary_name)
    try:
        arguments = SimpleNamespace(input=str(source), output=str(temporary), layout=layout,
                                    **texts, stroke=stroke, no_upper=no_upper,
                                    bar_color=colors['barColor'], text_color=colors['textColor'],
                                    font=font)
        with contextlib.redirect_stdout(io.StringIO()):
            code = original['cmd_make'](arguments)
        if code != 0:
            raise ValueError('Original meme rendering failed')
        publish([temporary], [destination])
    finally:
        temporary.unlink(missing_ok=True)
