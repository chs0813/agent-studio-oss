"""Original rembg segmentation under the existing workspace/export/media owners."""
import contextlib
import io
import runpy
import tempfile
from pathlib import Path
from types import SimpleNamespace

from content_export_files import publish
from content_paths import component, digest, inside
from tts_runtime import redact

ORIGINAL = Path(__file__).with_name('vendor') / 'shared/scripts/remove_bg.py'
MODELS = {'u2net', 'u2netp', 'u2net_human_seg', 'isnet-general-use', 'silueta'}


def relative(paths, value, existing):
    if (not isinstance(value, str) or not 1 <= len(value) <= 4096
            or Path(value).is_absolute() or '..' in Path(value).parts):
        raise ValueError('Use a relative path in the execution workspace')
    candidate = paths.workspace / value
    if not existing and (candidate.exists() or candidate.is_symlink()):
        raise ValueError('Output already exists; choose a new filename')
    path = inside(paths.workspace, candidate, existing=existing)
    if existing and not path.is_file():
        raise ValueError('Input image is not a file')
    return path


def prepare(paths, request):
    mode = request.get('mode')
    allowed = {'operation', 'mode', 'model'}
    if mode == 'remove':
        allowed |= {'inputPath', 'outputPath', 'alphaMatting', 'background', 'topic'}
    if not isinstance(mode, str) or mode not in {'check', 'remove'} or set(request) - allowed:
        raise ValueError('Unknown background removal mode or field')
    model = request.get('model', 'u2net')
    if not isinstance(model, str) or model not in MODELS:
        raise ValueError('Unknown original segmentation model')
    if mode == 'check':
        return model, None
    if 'topic' in request:
        component(request['topic'])
    alpha = request.get('alphaMatting', False)
    if type(alpha) is not bool:
        raise ValueError('alphaMatting must be boolean')
    source = relative(paths, request.get('inputPath'), True)
    output = relative(paths, request.get('outputPath'), False)
    if Path(request['outputPath']).parts[0] != 'outputs' or output.suffix.lower() not in {'.png', '.jpg', '.jpeg', '.webp'}:
        raise ValueError('Export an outputs PNG, JPEG or WebP image')
    background = request.get('background', {'kind': 'transparent'})
    if not isinstance(background, dict):
        raise ValueError('Background must be an object')
    kind = background.get('kind')
    color, image = None, None
    if kind == 'transparent' and set(background) == {'kind'}:
        pass
    elif kind == 'color' and set(background) == {'kind', 'color'}:
        from PIL import ImageColor
        color = background['color']
        if not isinstance(color, str) or not 1 <= len(color) <= 128:
            raise ValueError('Background color must be text')
        if color.startswith('0x'):
            color = '#' + color[2:]
        ImageColor.getcolor(color, 'RGBA')
    elif kind == 'image' and set(background) == {'kind', 'imagePath'}:
        image = relative(paths, background['imagePath'], True)
    else:
        raise ValueError('Choose transparent, color or image background without extra fields')
    from PIL import Image
    for path in [source, *([image] if image else [])]:
        with Image.open(path) as original:
            if not all(1 <= value <= 16384 for value in original.size):
                raise ValueError('Image dimensions must be between 1 and 16384')
            original.verify()
    return model, (source, output, alpha, kind, color, image)


def model_cache(model, ready):
    if not ready:
        return {'cached': False, 'path': None, 'sha256': None}
    from rembg.sessions import sessions_class
    session = next((value for value in sessions_class if value.name() == model), None)
    if session is None:
        raise ValueError('Installed rembg does not support the original selected model')
    filename = model + '.onnx'
    directory = session.model_dir() if hasattr(session, 'model_dir') else session.u2net_home()
    existing = session.resolve_existing(filename) if hasattr(session, 'resolve_existing') else str(Path(directory) / filename)
    path = Path(existing) if existing else Path(directory) / filename
    cached = path.is_file()
    return {'cached': cached, 'path': str(path), 'sha256': digest(path) if cached else None}


def execute(paths, request):
    model, fields = prepare(paths, request)
    original = runpy.run_path(str(ORIGINAL))
    stdout, stderr = io.StringIO(), io.StringIO()
    result = {'kind': 'background_removal', 'mode': request['mode'], 'status': 'passed',
              'sourceAuthority': 'shared/scripts/remove_bg.py', 'model': model,
              'inputHashes': {}, 'artifacts': []}
    try:
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            if fields is None:
                result['runtimeReady'] = original['cmd_check'](None) == 0
            else:
                source, output, alpha, kind, color, image = fields
                inputs = [source, *([image] if image else [])]
                hashes = {str(path.relative_to(paths.workspace)): digest(path) for path in inputs}
                output.parent.mkdir(parents=True, exist_ok=True)
                inside(paths.workspace, output.parent, existing=True)
                with tempfile.TemporaryDirectory(prefix='.remove-bg-', dir=output.parent) as directory:
                    staged = Path(directory) / output.name
                    original['cmd_remove'](SimpleNamespace(input=str(source), output=str(staged),
                        model=model, alpha_matting=alpha, bg_color=color,
                        bg_image=str(image) if image else None))
                    from PIL import Image
                    with Image.open(staged) as generated, Image.open(source) as initial:
                        if generated.size != initial.size:
                            raise ValueError('Segmentation did not preserve image dimensions')
                        format_name = generated.format
                        media_type = Image.MIME.get(format_name)
                        if media_type not in {'image/png', 'image/jpeg', 'image/webp'}:
                            raise ValueError('Segmentation output is not a supported image')
                        background_mode = 'automatic-white' if kind == 'transparent' and format_name == 'JPEG' else kind
                        result['outputInfo'] = {'width': generated.width, 'height': generated.height,
                            'format': format_name, 'alphaExtrema': list(generated.convert('RGBA').getchannel('A').getextrema()),
                            'backgroundMode': background_mode}
                    if any(digest(path) != hashes[str(path.relative_to(paths.workspace))] for path in inputs):
                        raise ValueError('Source image changed during segmentation')
                    publish([staged], [output])
                result.update(runtimeReady=True, inputHashes=hashes,
                    artifacts=[{'path': output.relative_to(paths.workspace).as_posix(),
                                'sha256': 'sha256:' + digest(output), 'bytes': output.stat().st_size,
                                'mediaType': media_type}])
    except SystemExit as error:
        raise ValueError('Original remove-bg failed: ' + redact(stderr.getvalue())) from error
    result.update(modelCache=model_cache(model, result['runtimeReady']),
                  originalReport=redact(stdout.getvalue()), diagnostics=redact(stderr.getvalue()))
    return result
