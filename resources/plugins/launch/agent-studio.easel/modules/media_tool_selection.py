"""Resolve installed media binaries; explicit host configuration always wins."""
import shutil
import sys
from pathlib import Path


def executable(name, configured=None):
    if configured:
        return configured
    if sys.platform == 'darwin' and name in {'ffmpeg', 'ffprobe'}:
        for prefix in ('/opt/homebrew', '/usr/local'):
            candidate = Path(prefix) / 'opt' / 'ffmpeg-full' / 'bin' / name
            if candidate.is_file():
                return str(candidate)
    # Python CLIs (edge-tts) installed with the factory environment beat older copies on PATH.
    scripts = Path(sys.executable).parent
    for candidate in (scripts / name, scripts / f'{name}.exe'):
        if candidate.is_file():
            return str(candidate)
    return shutil.which(name)
