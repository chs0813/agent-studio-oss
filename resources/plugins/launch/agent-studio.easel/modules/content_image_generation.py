"""AI text-to-image / image-to-image through the pristine `ai_image.py` and existing provider keys.

The original `ai-image-gen` skill is provider-agnostic: an OpenAI-compatible endpoint, Agnes AI or
apimart, configured from the execution host's environment. This module reuses that script
unchanged, never accepts credentials or endpoints in the request, never echoes a key, and reports
`configured` honestly when no provider is available instead of substituting another service.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from content_export_files import publish
from content_paths import component, digest, inside
from tts_runtime import redact

ORIGINAL = Path(__file__).with_name('vendor') / 'shared/scripts/ai_image.py'
AUTHORITY = 'shared/scripts/ai_image.py'
BASE_URL = 'IMG_BASE_URL'
MODEL = 'IMG_MODEL'
API_KEY = 'IMG_API_KEY'
ALIASES = {
    BASE_URL: ('OPENAI_BASE_URL', 'OPENAI_API_BASE', 'BASE_URL'),
    MODEL: ('OPENAI_IMAGE_MODEL', 'IMAGE_MODEL', 'OPENAI_MODEL'),
    API_KEY: ('OPENAI_API_KEY', 'API_KEY'),
}
IMAGE_EXTENSIONS = {'.png', '.jpg', '.jpeg', '.webp'}
MODES = {'check', 'text2img', 'img2img', 'variations'}
FORMATS = {'png', 'jpeg', 'webp'}
RESOLUTIONS = {'1k', '2k', '4k'}
QUALITIES = {'low', 'medium', 'high'}
REQUEST_FIELDS = {'operation', 'mode', 'prompt', 'imagePath', 'maskPath', 'parameters',
                  'outputPath', 'topic'}
PARAMETER_FIELDS = {'size', 'count', 'format', 'quality', 'resolution', 'apiMode',
                    'pollInterval', 'timeout'}
FORBIDDEN = {'apikey', 'api_key', 'key', 'token', 'secret', 'baseurl', 'base_url', 'endpoint',
             'url', 'credentials', 'env', 'envfile', 'env_file', 'headers'}
SIGNATURES = {b'\x89PNG\r\n\x1a\n': 'png', b'\xff\xd8\xff': 'jpeg', b'RIFF': 'webp'}


def resolve(name):
    """Resolve one provider setting to (value, source variable name) without ever reporting it."""
    for candidate in (name, *ALIASES[name]):
        value = os.environ.get(candidate, '').strip()
        if value:
            return value, candidate
    return '', None


def provider(api_mode=None):
    base_url, base_source = resolve(BASE_URL)
    model, model_source = resolve(MODEL)
    key, key_source = resolve(API_KEY)
    host = ''
    if base_url:
        from urllib.parse import urlsplit
        split = urlsplit(base_url if '//' in base_url else '//' + base_url)
        host = (split.hostname or '') + (':' + str(split.port) if split.port else '')
    # The original script auto-detects async only for the known apimart hosts; `--mode` overrides it.
    detected = 'async' if 'apimart' in host else 'sync'
    return {'configured': bool(base_url and model and key), 'host': host, 'model': model,
            'baseUrlSource': base_source, 'modelSource': model_source,
            'keySource': key_source, 'detectedApiMode': detected,
            'apiMode': api_mode or detected,
            'implementation': 'agnes' if any(d in host for d in ('agnes-ai.cn', 'agnes-ai.com'))
            else 'openai'}


def _parameters(request):
    parameters = request.get('parameters', {})
    if not isinstance(parameters, dict) or set(parameters) - PARAMETER_FIELDS:
        raise ValueError('Unknown image generation parameter')
    size = parameters.get('size', '1024x1024')
    if not isinstance(size, str) or not size.strip():
        raise ValueError('Image generation size must be text')
    count = parameters.get('count', 1)
    if isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= 4:
        raise ValueError('Image generation count must be an integer from 1 to 4')
    fmt = parameters.get('format', 'png')
    if fmt not in FORMATS:
        raise ValueError('Image generation format must be png, jpeg or webp')
    if 'quality' in parameters and parameters['quality'] not in QUALITIES:
        raise ValueError('Image generation quality must be low, medium or high')
    if 'resolution' in parameters and parameters['resolution'] not in RESOLUTIONS:
        raise ValueError('Image generation resolution must be 1k, 2k or 4k')
    if 'apiMode' in parameters and parameters['apiMode'] not in {'sync', 'async'}:
        raise ValueError('Image generation apiMode must be sync or async')
    for name in ('pollInterval', 'timeout'):
        if name in parameters:
            value = parameters[name]
            if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 900:
                raise ValueError('Image generation ' + name + ' must be seconds from 1 to 900')
    return parameters


def _prompt(request, mode, parameters):
    prompt = request.get('prompt')
    if mode in {'text2img', 'img2img'}:
        if not isinstance(prompt, str) or not prompt.strip():
            raise ValueError('Image generation requires a nonempty prompt')
    elif prompt is not None and not isinstance(prompt, str):
        raise ValueError('Image generation prompt must be text')
    prompt = (prompt or '').strip()
    if len(prompt) > 2000:
        raise ValueError('Image generation prompt must be at most 2000 characters')
    return prompt


def prepare(paths, request):
    if set(request) - REQUEST_FIELDS:
        leaked = {name for name in request if name.casefold().replace('-', '_') in FORBIDDEN}
        if leaked:
            raise ValueError('Send credentials and endpoints through the execution host, not the '
                             'request: ' + ', '.join(sorted(leaked)))
        raise ValueError('Unknown image generation field')
    mode = request.get('mode')
    if mode not in MODES:
        raise ValueError('Choose image generation check, text2img, img2img or variations')
    if mode == 'check':
        if set(request) - {'operation', 'mode'}:
            raise ValueError('Image generation check has no input or output overrides')
        return None
    parameters = _parameters(request)
    prompt = _prompt(request, mode, parameters)
    files = {}
    for name in ('imagePath', 'maskPath'):
        value = request.get(name)
        if value is None:
            files[name] = None
            continue
        if not isinstance(value, str) or not value:
            raise ValueError('Image generation ' + name + ' must be a workspace path')
        try:
            candidate = paths.workspace_file(value)
        except FileNotFoundError as error:
            raise ValueError('Image generation ' + name
                             + ' must be an existing workspace file') from error
        if not candidate.is_file() or candidate.suffix.lower() not in IMAGE_EXTENSIONS:
            raise ValueError('Image generation ' + name + ' must be an existing image file')
        files[name] = candidate
    if mode in {'img2img', 'variations'} and files['imagePath'] is None:
        raise ValueError('Image generation ' + mode + ' requires imagePath')
    if files['maskPath'] is not None and mode != 'img2img':
        raise ValueError('Image generation maskPath is only valid for img2img')
    if mode == 'variations' and prompt:
        raise ValueError('Image generation variations only uses a prompt on the async provider')
    topic = component(request.get('topic', 'ai-image'))
    count = parameters.get('count', 1)
    suffix = '.' + ('jpg' if parameters.get('format', 'png') == 'jpeg'
                    else parameters.get('format', 'png'))
    default = 'outputs/' + topic + '/image' + suffix
    value = request.get('outputPath', default)
    if not isinstance(value, str) or not value:
        raise ValueError('Invalid image generation output')
    output = inside(paths.workspace, paths.workspace / value)
    if not output.is_relative_to(paths.workspace / 'outputs') or output.suffix.lower() not in IMAGE_EXTENSIONS:
        raise ValueError('Image generation output must be an outputs image')
    if count == 1:
        destinations = [output]
    else:
        destinations = [output.with_name('%s-%02d%s' % (output.stem, index + 1, output.suffix))
                        for index in range(count)]
    for destination in destinations:
        if (paths.workspace / destination.relative_to(paths.workspace)).is_symlink() \
                or destination.exists():
            raise ValueError('Image generation output already exists')
    return {'mode': mode, 'parameters': parameters, 'prompt': prompt, 'files': files,
            'output': output, 'destinations': destinations, 'count': count,
            'topic': topic, 'suffix': suffix}


def _arguments(fields, staged):
    parameters = fields['parameters']
    arguments = [fields['mode']]
    if fields['mode'] != 'variations':
        arguments += ['--prompt', fields['prompt']]
    elif fields['prompt']:
        arguments += ['--prompt', fields['prompt']]
    if fields['files']['imagePath'] is not None:
        arguments += ['--image', str(fields['files']['imagePath'])]
    if fields['files']['maskPath'] is not None:
        arguments += ['--mask', str(fields['files']['maskPath'])]
    if parameters.get('quality'):
        arguments += ['--quality', parameters['quality']]
    arguments += ['--output', str(staged), '--n', str(fields['count']),
                  '--size', parameters.get('size', '1024x1024'),
                  '--format', parameters.get('format', 'png'),
                  '--resolution', parameters.get('resolution', '2k')]
    if parameters.get('apiMode'):
        arguments += ['--mode', parameters['apiMode']]
    if parameters.get('pollInterval'):
        arguments += ['--poll-interval', str(parameters['pollInterval'])]
    if parameters.get('timeout'):
        arguments += ['--timeout', str(parameters['timeout'])]
    return arguments


def _ffprobe():
    for candidate in (os.environ.get('ORCA_EASEL_VIDEO_FFPROBE'), shutil.which('ffprobe')):
        if candidate and Path(candidate).is_file():
            return Path(candidate).resolve(strict=True)
    return None


def _inspect(path, probe, commands):
    header = path.read_bytes()[:16]
    if not any(header.startswith(signature) for signature in SIGNATURES):
        raise ValueError('Image generation produced a file that is not a real image')
    info = {'format': next(name for signature, name in SIGNATURES.items()
                           if header.startswith(signature)),
            'bytes': path.stat().st_size}
    if probe is None:
        info['dimensionsVerified'] = False
        return info
    args = [str(probe), '-v', 'error', '-show_streams', '-of', 'json', str(path)]
    commands.append(args.copy())
    try:
        value = json.loads(subprocess.check_output(args, stderr=subprocess.DEVNULL))
    except (subprocess.CalledProcessError, ValueError) as error:
        raise ValueError('Image generation output could not be decoded') from error
    stream = next((item for item in value.get('streams', []) if item['codec_type'] == 'video'),
                  None)
    if stream is None or not stream.get('width') or not stream.get('height'):
        raise ValueError('Image generation output has no decodable dimensions')
    info.update(width=stream['width'], height=stream['height'], codec=stream.get('codec_name', ''),
                dimensionsVerified=True)
    return info


def execute(paths, request):
    fields = prepare(paths, request)
    if fields is None:
        host = provider()
        missing = [name for name in (BASE_URL, MODEL, API_KEY) if not resolve(name)[0]]
        return {'kind': 'image_generation', 'mode': 'check', 'status': 'passed',
                'sourceAuthority': AUTHORITY, 'provider': host, 'missing': missing,
                'accessVerified': False, 'runtimeTools': {}, 'executedCommands': [],
                'artifacts': [],
                'note': 'Offline configuration check only; it does not certify provider access.'}
    host = provider(fields['parameters'].get('apiMode'))
    if not host['configured']:
        missing = [name for name in (BASE_URL, MODEL, API_KEY) if not resolve(name)[0]]
        raise ValueError('No image provider is configured for this execution host; missing '
                         + ', '.join(missing) + '. Set them in the host environment or the '
                         'execution-host service settings; this module will not substitute '
                         'another service.')
    commands = []
    probe = _ffprobe()
    parent, created = _staging_parent(paths, fields)
    staging = Path(tempfile.mkdtemp(prefix='_image-generation-', dir=parent))
    environment = {**os.environ, 'EASEL_ROOT': str(paths.workspace),
                   'PYTHONDONTWRITEBYTECODE': '1'}
    # Pin resolved host aliases before the original CLI loads workspace .env.
    # Workspace content cannot redirect a host credential to another endpoint.
    environment.update({name: resolve(name)[0] for name in (BASE_URL, MODEL, API_KEY)})
    arguments = _arguments(fields, staging / ('image' + fields['suffix']))
    command = [sys.executable, str(ORIGINAL), *arguments]
    commands.append([redact(item) for item in command])
    try:
        completed = subprocess.run(command, capture_output=True, text=True, env=environment,
                                   cwd=str(paths.workspace))
        if completed.returncode:
            raise ValueError('Original image generation failed: '
                             + redact((completed.stderr or completed.stdout).strip())[-2000:])
        produced = sorted(path for path in staging.iterdir()
                          if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS)
        if not produced:
            raise ValueError('Original image generation produced no image file')
        if len(produced) != fields['count']:
            raise ValueError('Original image generation produced %d images for count %d'
                             % (len(produced), fields['count']))
        infos = [_inspect(path, probe, commands) for path in produced]
        publish(produced, fields['destinations'])
    finally:
        shutil.rmtree(staging, ignore_errors=True)
        # A failed run must not leave an empty topic directory behind as a false success signal.
        for directory in created:
            try:
                directory.rmdir()
            except OSError:
                pass
    artifacts = []
    for path, info, destination in zip(produced, infos, fields['destinations']):
        relative = destination.relative_to(paths.workspace).as_posix()
        artifacts.append({'path': relative, 'sha256': 'sha256:' + digest(destination),
                          'bytes': destination.stat().st_size,
                          'mediaType': 'image/' + ('jpeg' if info['format'] == 'jpeg'
                                                   else info['format'])})
    return {'kind': 'image_generation', 'mode': fields['mode'], 'status': 'passed',
            'sourceAuthority': AUTHORITY, 'provider': host,
            'runtimeTools': {} if probe is None else {
                'ffprobe': {'path': str(probe), 'sha256': digest(probe)}},
            'executedCommands': commands,
            'inputInfo': {'prompt': fields['prompt'],
                          'imagePath': None if fields['files']['imagePath'] is None else
                          fields['files']['imagePath'].relative_to(paths.workspace).as_posix(),
                          'imageSha256': None if fields['files']['imagePath'] is None else
                          digest(fields['files']['imagePath']),
                          'maskPath': None if fields['files']['maskPath'] is None else
                          fields['files']['maskPath'].relative_to(paths.workspace).as_posix(),
                          'count': fields['count'],
                          'size': fields['parameters'].get('size', '1024x1024')},
            'outputInfo': [{'path': artifact['path'], **info}
                           for artifact, info in zip(artifacts, infos)],
            'artifacts': artifacts,
            'originalReport': redact(completed.stdout.strip()),
            'diagnostics': redact(completed.stderr.strip())}


def _staging_parent(paths, fields):
    """Create the destination directory, remembering which levels this run introduced."""
    parent = fields['output'].parent
    created = []
    current = parent
    while not current.exists() and current != current.parent:
        created.append(current)
        current = current.parent
    parent.mkdir(parents=True, exist_ok=True)
    inside(paths.workspace, parent, existing=True)
    return parent, created
