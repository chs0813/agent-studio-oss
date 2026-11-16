"""Original photo text rendering with decoded CJK fonts and exact crop geometry."""
import math
from pathlib import Path
import runpy
import sys

from PIL import Image, ImageDraw, ImageFont

from content_paths import digest
from media_fonts import resolve_font

SCRIPT = Path(__file__).with_name('vendor') / 'skills/xhs-note-creator/scripts/text_on_image.py'


def render(args):
    original = runpy.run_path(str(SCRIPT))
    original_fit = original['fit_aspect']

    def exact_fit(image, ratio):
        fitted = original_fit(image, ratio)
        if not ratio:
            return fitted
        width, height = map(int, ratio.lower().replace('x', ':').split(':'))
        common = math.gcd(width, height)
        width, height = width // common, height // common
        scale = min(fitted.width // width, fitted.height // height)
        if not scale:
            raise ValueError('Photo is too small for an exact integer aspect crop')
        width, height = width * scale, height * scale
        if fitted.size == (width, height):
            return fitted
        left, top = (fitted.width - width) // 2, (fitted.height - height) // 2
        result = fitted.crop((left, top, left + width, top + height))
        if fitted is not image:
            fitted.close()
        return result

    source = Path(args.input)
    before = digest(source)
    with Image.open(source) as image:
        pixels = image.width * image.height
        if Image.MAX_IMAGE_PIXELS is not None and pixels > Image.MAX_IMAGE_PIXELS:
            raise ValueError('Photo exceeds the configured Pillow pixel budget')
        fitted = exact_fit(image, args.fit)
        width, height = fitted.size
        if fitted is not image:
            fitted.close()
        if Image.MAX_IMAGE_PIXELS is not None and pixels + width * height > Image.MAX_IMAGE_PIXELS:
            raise ValueError('Photo source and output exceed the configured Pillow pixel budget')
    font_path = resolve_font(original['DEFAULT_FONT_CANDIDATES'], args.font)
    font = ImageFont.truetype(font_path, args.size)
    draw = ImageDraw.Draw(Image.new('RGB', (1, 1)))
    available = width - 2 * args.padding
    if available <= 0:
        raise ValueError('Photo padding leaves no text area')
    lines = original['wrap_cjk'](args.text, font, available, draw)
    block = (args.size + 12) * len(lines)
    start = args.padding if args.position == 'top' else (height - block) // 2 if args.position == 'center' else height - block - args.padding
    for index, line in enumerate(lines):
        line_width = draw.textlength(line, font=font)
        if line_width > available:
            raise ValueError('Photo text is too wide for the image')
        box = draw.textbbox(((width - line_width) / 2, start + index * (args.size + 12)), line, font=font)
        if box[0] < 0 or box[1] < 0 or box[2] > width or box[3] > height:
            raise ValueError('Photo text does not fit; shorten it or reduce size/padding')
    if digest(source) != before:
        raise ValueError('Photo source changed during layout validation')
    original['main'].__globals__['fit_aspect'] = exact_fit
    # Render with the same decoded font used for validation; never silently fall back to boxes.
    original['main'].__globals__['load_font'] = lambda _path, _size: font
    previous = sys.argv
    sys.argv = [str(SCRIPT), args.input, args.output, '--text', args.text, '--position', args.position,
                '--font', font_path, '--size', str(args.size), '--color', args.color,
                '--bg', args.background, '--fit', args.fit, '--padding', str(args.padding)]
    try:
        if original['main']():
            raise ValueError('Original photo text rendering failed')
        if digest(source) != before:
            raise ValueError('Photo source changed during rendering')
    finally:
        sys.argv = previous
