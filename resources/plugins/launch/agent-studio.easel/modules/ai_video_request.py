"""Workspace-safe arguments for the original pluggable AI video provider script."""
import uuid
from pathlib import Path
from content_paths import component, inside

MODES = {'check', 'text2video', 'image2video'}
FIELDS = {'operation', 'mode', 'provider', 'model', 'prompt', 'imagePath',
          'parameters', 'outputPath', 'topic'}


def prepare(paths, request):
    if set(request) - FIELDS or request.get('mode') not in MODES:
        raise ValueError('Invalid AI video operation or fields')
    mode = request['mode']
    for field, maximum in [('provider', 80), ('model', 180), ('topic', 160)]:
        value = request.get(field)
        if value is not None and (not isinstance(value, str) or not value.strip() or len(value) > maximum):
            raise ValueError('Invalid AI video ' + field)
    if mode == 'check':
        if set(request) - {'operation', 'mode', 'provider', 'model'}:
            raise ValueError('Offline check does not accept generation fields')
        return None
    prompt = request.get('prompt')
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 2000:
        raise ValueError('AI video requires a prompt up to 2000 characters')
    parameters = request.get('parameters')
    if not isinstance(parameters, dict) or set(parameters) - {'ratio', 'duration', 'audio', 'timeout', 'pollInterval'}:
        raise ValueError('AI video requires explicit parameters')
    if parameters.get('ratio') not in {'16:9', '9:16', '1:1'}:
        raise ValueError('Confirm an explicit AI video aspect ratio')
    for field, fallback, minimum, maximum in [('duration', 5, 4, 30), ('timeout', 900, 1, 900),
                                               ('pollInterval', 10, 1, 60)]:
        value = parameters.get(field, fallback)
        if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
            raise ValueError('Invalid AI video ' + field)
    if parameters.get('audio', 'auto') not in {'auto', 'on', 'off'}:
        raise ValueError('Invalid AI video native audio choice')
    image = None
    if mode == 'image2video':
        raw = request.get('imagePath')
        if not isinstance(raw, str) or not raw.strip() or len(raw) > 4096:
            raise ValueError('Image-to-video requires a workspace image')
        image = inside(paths.workspace, Path(raw) if Path(raw).is_absolute() else paths.workspace / raw, existing=True)
        if not image.is_file() or image.suffix.lower() not in {'.png', '.jpg', '.jpeg', '.webp'}:
            raise ValueError('AI video input must be a PNG/JPEG/WebP file')
    elif 'imagePath' in request:
        raise ValueError('Text-to-video does not accept an image')
    topic = component(request['topic']) if 'topic' in request else 'ai-video-' + uuid.uuid4().hex[:12]
    raw = request.get('outputPath', 'outputs/' + topic + '/clip.mp4')
    if not isinstance(raw, str) or not raw.strip() or len(raw) > 4096:
        raise ValueError('Invalid AI video output path')
    destination = inside(paths.workspace, Path(raw) if Path(raw).is_absolute() else paths.workspace / raw)
    relative = destination.relative_to(paths.workspace)
    if relative.parts[:1] != ('outputs',) or len(relative.parts) < 3 or destination.suffix.lower() != '.mp4':
        raise ValueError('AI video output must be outputs/<topic>/<name>.mp4')
    if destination.exists():
        raise ValueError('AI video output already exists; choose a new output path before generating')
    return {'prompt': prompt.strip(), 'parameters': parameters, 'image': image, 'destination': destination}
