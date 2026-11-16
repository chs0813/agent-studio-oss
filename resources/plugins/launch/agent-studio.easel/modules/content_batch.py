"""Original directory selection; serial delegation to existing workspace media owners."""
import contextlib
import io
from pathlib import Path
import runpy
import subprocess
from types import SimpleNamespace

from content_paths import digest, inside

ORIGINAL = Path(__file__).with_name('vendor') / 'shared/scripts/batch_process.py'
COMMON_ACTIONS = {'image': 'resize', 'video': 'aspect', 'audio': 'normalize'}


def directory(paths, value, *, output=False):
    if not isinstance(value, str) or not value or Path(value).is_absolute() or '..' in Path(value).parts:
        raise ValueError('Use a relative directory inside the execution workspace')
    if output and Path(value).parts[:1] != ('outputs',):
        raise ValueError('Batch results belong under workspace outputs')
    return inside(paths.workspace, paths.workspace / value, existing=not output)


def member(paths, media, action, source, destination, parameters):
    request = {'inputPath': source.relative_to(paths.workspace).as_posix(),
               'outputPath': destination.relative_to(paths.workspace).as_posix()}
    if media == 'image':
        from image_bridge import execute
        if set(parameters) - {'width', 'height', 'percent', 'keepRatio', 'quality'}:
            raise ValueError('Use supported original image resize parameters')
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            try:
                result = execute(paths.workspace, {**request, 'operation': action, **parameters})
            except SystemExit as error:
                raise ValueError('Original image failed: ' + stderr.getvalue().strip()) from error
        return [{'path': result['path'], 'sha256': result['sha256'],
                 'bytes': result['byteLength'], 'mediaType': result['mediaType']}], {
                     'implementationSha256': result['moduleHash']}
    from media_backends import execute
    result = execute(paths, {**request, 'operation': media + '.run',
                             'mode': action, 'parameters': parameters})
    if result.get('status') != 'passed' or not result.get('artifacts'):
        raise ValueError('Selected media owner did not publish a successful artifact')
    return result['artifacts'], {'backendId': result['backend']['id'], **{k: result[k] for k in
        ('implementationSha256', 'runtimeTools') if k in result}}


def execute(paths, request):
    if set(request) - {'operation', 'mode', 'media', 'action', 'inputDirectory',
                       'outputDirectory', 'outputExtension', 'parameters'}:
        raise ValueError('Use registered batch inputs')
    mode = request.get('mode')
    media = request.get('media')
    if request.get('operation') != 'batch.run' or mode not in {'preview', 'run'}:
        raise ValueError('Choose batch preview or run')
    if media not in COMMON_ACTIONS or request.get('action') != COMMON_ACTIONS[media]:
        raise ValueError('Choose common image resize, video aspect, or audio normalize')
    parameters = request.get('parameters', {})
    if not isinstance(parameters, dict):
        raise ValueError('Batch parameters must be a structured object')
    source = directory(paths, request.get('inputDirectory'))
    original = runpy.run_path(str(ORIGINAL))
    try:
        files = original['_collect'](SimpleNamespace(dir=str(source), type=media, recursive=False))
    except SystemExit as error:
        raise ValueError('Directory contains no supported media files') from error
    for file in files:
        inside(paths.workspace, file, existing=True)
    if len(files) > 50:
        raise ValueError('Select at most 50 files per batch')
    inputs = [file.relative_to(paths.workspace).as_posix() for file in files]
    result = {'kind': 'batch', 'mode': mode, 'media': media, 'action': request['action'],
              'status': 'passed', 'inputs': inputs, 'succeeded': 0, 'failed': 0,
              'failures': [], 'members': [], 'artifacts': [],
              'originalSha256': digest(ORIGINAL), 'implementationSha256': digest(Path(__file__))}
    if mode == 'preview':
        return result
    output = directory(paths, request.get('outputDirectory'), output=True)
    extension = request.get('outputExtension')
    if extension is not None and extension not in original['_TYPES'][media]['ext']:
        raise ValueError('Choose a supported output extension for this media type')
    destinations = [original['_out_path'](file, output, extension) for file in files]
    if len(set(destinations)) != len(destinations):
        raise ValueError('Batch output filename collision; choose unique source names')
    for destination in destinations:
        inside(paths.workspace, destination)
        if destination.exists() or destination.is_symlink():
            raise ValueError('Batch output already exists; choose a new output directory')
    for source, destination in zip(files, destinations):
        try:
            artifacts, owner = member(paths, media, request['action'], source, destination, parameters)
            result['succeeded'] += 1
            result['artifacts'].extend(artifacts)
            result['members'].append({'inputPath': source.relative_to(paths.workspace).as_posix(),
                                      'status': 'passed', 'owner': owner, 'artifacts': artifacts})
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            result['failed'] += 1
            result['failures'].append({'inputPath': source.relative_to(paths.workspace).as_posix(),
                                       'error': str(error)[:400]})
    result['status'] = 'passed' if not result['failed'] else 'partial' if result['succeeded'] else 'rejected'
    return result
