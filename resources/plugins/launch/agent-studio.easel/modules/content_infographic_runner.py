"""Original CLI with existing host font locations and explicit missing-glyph failure."""
from pathlib import Path
import runpy
import warnings
from media_fonts import resolve_font

script = Path(__file__).with_name('vendor') / 'skills/infographic/scripts/gif_chart.py'
original = runpy.run_path(str(script))
original['_CN_FONT_CANDIDATES'].append(resolve_font(original['_CN_FONT_CANDIDATES']))
# A successful file containing missing-glyph boxes does not satisfy Chinese output fidelity.
warnings.filterwarnings('error', message=r'Glyph .* missing from font')
raise SystemExit(original['main']())
