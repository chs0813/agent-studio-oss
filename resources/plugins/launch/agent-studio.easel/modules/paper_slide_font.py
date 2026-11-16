"""Keep the original slide renderer; add the existing host CJK fallback to its CSS."""
import base64
import importlib.util
from pathlib import Path
import re

from media_fonts import resolve_font

SCRIPT = Path(__file__).parent / 'vendor/skills/paper-explainer/scripts/render_slides.py'


def original_renderer():
    spec = importlib.util.spec_from_file_location('easel_original_paper_slides', SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def font_css(css):
    font = Path(resolve_font([]))
    data = base64.b64encode(font.read_bytes()).decode('ascii')
    face = '@font-face{font-family:"Easel CJK fallback";src:url(data:font/otf;base64,' + data + ');}'
    # Preserve original preferred families and generic fallbacks, inserting CJK before the latter.
    def fallback(match):
        value = match.group(1)
        names = value.rsplit(',', 1)
        return 'font-family:' + ','.join([*names[:-1], '"Easel CJK fallback"', names[-1]]) + ';'
    return face + re.sub(r'font-family:([^;]+);', fallback, css)


def main():
    original = original_renderer()
    original_css = original._css
    original._css = lambda *args, **kwargs: font_css(original_css(*args, **kwargs))
    return original.main()


if __name__ == '__main__':
    raise SystemExit(main())
