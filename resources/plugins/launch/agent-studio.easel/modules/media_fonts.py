"""Execution-host font discovery and on-demand, checksum-pinned Noto CJK cache."""
import hashlib
import os
from pathlib import Path
import tempfile
import time
import urllib.request

FONT_NAME = 'NotoSansCJKsc-Regular.otf'
FONT_BYTES = 16437364
FONT_SHA256 = '2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b'
FONT_URL = ('https://raw.githubusercontent.com/notofonts/noto-cjk/'
            '523d033d6cb47f4a80c58a35753646f5c3608a78/'
            'Sans/OTF/SimplifiedChinese/' + FONT_NAME)
HOST_FONTS = [
    '/System/Library/Fonts/STHeiti Medium.ttc',
    '/System/Library/Fonts/Hiragino Sans GB.ttc',
    '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
    str(Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts/msyh.ttc'),
]


def cache_directory():
    # Like existing Easel local models, resources belong to the execution host, not a workspace.
    return Path.home() / '.cache/easel-fonts/noto-sans-cjk-2.004'


def usable(path):
    try:
        if not Path(path).is_file():
            return False
        with Path(path).open('rb') as source:
            if source.read(4) not in {b'OTTO', b'ttcf', b'\x00\x01\x00\x00', b'true'}:
                return False
        # FFmpeg-only consumers need no new Python dependency; their renderer decodes the font.
        try:
            from PIL import ImageFont
        except ImportError:
            return True
        ImageFont.truetype(str(path), size=16)
        return True
    except (OSError, ValueError):
        return False


def validated_asset(path, size, sha):
    return (not path.is_symlink() and path.is_file() and path.stat().st_size == size
            and hashlib.sha256(path.read_bytes()).hexdigest() == sha and usable(path))


def validated_cache(path):
    return validated_asset(path, FONT_BYTES, FONT_SHA256)


def provision_asset(directory, name, expected_bytes, sha, url, license_text, timeout_seconds=60):
    destination = directory / name
    if validated_asset(destination, expected_bytes, sha):
        return str(destination)
    if destination.is_symlink():
        raise ValueError('Font cache destination must not be a symlink')
    directory.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(prefix='.font-', suffix='.otf', dir=directory)
    temporary = Path(name)
    try:
        deadline = time.monotonic() + timeout_seconds
        with os.fdopen(handle, 'wb') as output, urllib.request.urlopen(url, timeout=15) as response:
            size = 0
            while chunk := response.read(262144):
                size += len(chunk)
                if size > expected_bytes or time.monotonic() > deadline:
                    raise ValueError('Font download exceeded size or time limit')
                output.write(chunk)
            output.flush()
            os.fsync(output.fileno())
        if not validated_asset(temporary, expected_bytes, sha):
            raise ValueError('Font download size/checksum or decoding validation failed')
        (directory / 'LICENSE').write_text(license_text, encoding='utf-8')
        os.replace(temporary, destination)
        return str(destination)
    except OSError as error:
        raise ValueError('Required Chinese font download failed; retry with network access '
                         'or provide an existing fontPath') from error
    finally:
        temporary.unlink(missing_ok=True)


def provision_font(timeout_seconds=60):
    license_text = Path(__file__).with_name('NotoSansCJK-LICENSE.txt').read_text(encoding='utf-8')
    return provision_asset(cache_directory(), FONT_NAME, FONT_BYTES, FONT_SHA256, FONT_URL, license_text, timeout_seconds)


def resolve_font(candidates, explicit=None):
    if explicit:
        if not usable(explicit):
            raise ValueError('Explicit font is missing or could not be decoded')
        return str(explicit)
    for candidate in [*candidates, *HOST_FONTS]:
        if usable(candidate):
            return str(candidate)
    return provision_font()
