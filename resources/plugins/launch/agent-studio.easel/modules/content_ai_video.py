"""Original multi-provider submit/poll/download through the existing host media owner."""
import contextlib
import io
import tempfile
from pathlib import Path
from types import SimpleNamespace

from ai_video_request import prepare
from ai_video_runtime import ORIGINAL, AUTHORITY, authority, configuration, inspect, safe_diagnostics
from content_export_files import publish
from content_paths import digest, inside
from video_runtime import tools
import ai_video_minimax
from providers import openai_video


def execute(paths, request):
    fields = prepare(paths, request)
    original = authority(paths)
    host = configuration(original, request)
    result = {'kind': 'video_generation', 'mode': request['mode'], 'status': 'passed',
              'sourceAuthority': AUTHORITY, 'authoritySha256': digest(ORIGINAL), 'provider': host,
              'accessVerified': False, 'inputHashes': {}, 'runtimeTools': {}, 'artifacts': []}
    if fields is None:
        result['note'] = 'Offline configuration only; declared audio is not measured music capability.'
        return result
    if not host['configured']:
        raise ValueError('Missing host AI video configuration: ' + ', '.join(host['missing']))
    if host['id'] == 'agnes' and fields['parameters'].get('duration', 5) > 12:
        raise ValueError('Original Agnes flash accepts 4–12 seconds; confirm a supported duration')
    selected = tools()
    result['runtimeTools'] = selected
    destination = fields['destination']
    destination.parent.mkdir(parents=True, exist_ok=True)
    inside(paths.workspace, destination.parent, existing=True)
    image = fields['image']
    if image:
        result['inputHashes'][image.relative_to(paths.workspace).as_posix()] = digest(image)
    stdout, stderr = io.StringIO(), io.StringIO()
    with tempfile.TemporaryDirectory(prefix='_ai-video-', dir=destination.parent) as temporary:
        staged = Path(temporary) / 'clip.mp4'
        parameters = fields['parameters']
        arguments = SimpleNamespace(provider=host['id'], model=host['model'], prompt=fields['prompt'],
                    output=str(staged), image=str(image) if image else None,
                    duration=parameters.get('duration', None if host['id'] == 'openai-compatible' else 5),
                    ratio=parameters['ratio'],
                    audio=parameters.get('audio', 'auto'), timeout=parameters.get('timeout', 900),
                    poll_interval=parameters.get('pollInterval', 10))
        command = 'cmd_' + request['mode']
        try:
            with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                if host['id'] == 'minimax':
                    arguments.output = staged
                    ai_video_minimax.generate(original, arguments, str(image) if image else None)
                elif host['id'] == 'openai-compatible':
                    openai_video.generate(original, arguments, str(image) if image else None)
                else:
                    original[command](arguments)
        except (SystemExit, ValueError) as error:
            raise ValueError('Original AI video generation failed: ' +
                             safe_diagnostics(stderr.getvalue() + stdout.getvalue() + str(error))) from error
        if digest(ORIGINAL) != result['authoritySha256']:
            raise ValueError('Original AI video authority changed during execution')
        if image and digest(image) != result['inputHashes'][image.relative_to(paths.workspace).as_posix()]:
            raise ValueError('AI video input image changed during execution')
        if not staged.is_file():
            raise ValueError('Original provider produced no video file')
        info = inspect(staged, selected)
        if info['width'] <= 0 or info['height'] <= 0:
            raise ValueError('Original provider returned invalid frame dimensions')
        numerator, denominator = map(int, parameters['ratio'].split(':'))
        if abs(info['width'] - info['height'] * numerator / denominator) > 2:
            raise ValueError('Original provider frame does not match the confirmed aspect ratio')
        publish([staged], [destination])
    result.update({'accessVerified': True, 'parameters': fields['parameters'], 'outputInfo': info,
                   'artifacts': [{'path': destination.relative_to(paths.workspace).as_posix(),
                                 'sha256': 'sha256:' + digest(destination),
                                 'bytes': destination.stat().st_size, 'mediaType': 'video/mp4'}]})
    return result
