"""Original supplied-photo composition inside the existing image publication boundary."""
from pathlib import Path
import runpy
import sys

SCRIPT = Path(__file__).with_name('vendor') / 'skills/xhs-note-creator/scripts/collage_3x4.py'


def render(args):
    original = sys.argv
    sys.argv = [str(SCRIPT), args.output, '--layout', args.layout, '--inputs', *args.inputs,
                '--gap', str(args.gap), '--bg', args.background,
                '--size', f'{args.width}x{args.height}']
    try:
        code = runpy.run_path(str(SCRIPT))['main']()
        if code:
            raise ValueError('Original photo collage failed')
    finally:
        sys.argv = original
