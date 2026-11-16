"""Original img_enhance operation using the existing image workspace boundary."""
import contextlib
import hashlib
import io
import math
import os
from pathlib import Path
import runpy
import tempfile
from types import SimpleNamespace

from content_export_files import publish

SCRIPT = Path(__file__).with_name('vendor') / 'shared/scripts/img_enhance.py'


def number(request, name, default, minimum=0):
    value = request.get(name, default)
    if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float))
                             or not math.isfinite(value) or value < minimum):
        raise ValueError(f'{name} must be a finite number greater than or equal to {minimum}')
    return value


def render(source, destination, request):
    from PIL import Image
    scale = number(request, 'scale', 2)
    if scale == 0:
        raise ValueError('scale must be positive')
    controls = {name: number(request, name, None) for name in ['sharpen', 'contrast', 'saturation']}
    flags = {name: request.get(name, False) for name in ['denoise', 'auto', 'autocontrast']}
    if any(not isinstance(value, bool) for value in flags.values()):
        raise ValueError('Enhancement switches must be booleans')
    source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
    with Image.open(source) as image:
        width, height = image.size
    if scale > 16384 / max(width, height):
        raise ValueError('Enhanced dimensions exceed the existing image size boundary')
    out_width, out_height = (max(1, int(width * scale)), max(1, int(height * scale))) if abs(scale - 1) > 1e-6 else (width, height)
    if max(out_width, out_height) > 16384 or (Image.MAX_IMAGE_PIXELS and out_width * out_height > Image.MAX_IMAGE_PIXELS):
        raise ValueError('Enhanced dimensions exceed the existing image size boundary')
    destination.parent.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(prefix='.easel-enhance-', suffix=destination.suffix, dir=destination.parent)
    os.close(handle)
    staged = Path(name)
    stdout, stderr = io.StringIO(), io.StringIO()
    try:
        original = runpy.run_path(str(SCRIPT))
        arguments = SimpleNamespace(input=str(source), output=str(staged), scale=scale, **flags, **controls)
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = original['cmd_enhance'](arguments)
        if code:
            raise ValueError('Original enhancement script did not complete')
        with Image.open(staged) as image:
            image.load()
            if image.size != (out_width, out_height):
                raise ValueError('Original enhancement dimensions do not match the request')
        if hashlib.sha256(source.read_bytes()).hexdigest() != source_hash:
            raise ValueError('Input image changed during enhancement; retry the saved image')
        publish([staged], [destination])
    finally:
        staged.unlink(missing_ok=True)
    diagnostics = stderr.getvalue().strip()
    denoise_applied = flags['denoise'] and '无 OpenCV，跳过去噪' not in diagnostics
    report = stdout.getvalue().strip().replace(str(staged), destination.name)
    if flags['denoise'] and not denoise_applied:
        report = report.replace('去噪', '去噪（已跳过，OpenCV不可用）')
    return {'sourceSha256': 'sha256:' + source_hash, 'originalWidth': width, 'originalHeight': height,
            'denoiseRequested': flags['denoise'], 'denoiseApplied': denoise_applied,
            'report': report, 'diagnostics': diagnostics}
