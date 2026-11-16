"""Load the pristine provider authority and inspect actual downloaded video bytes."""
import json
import os
import re
import runpy
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

from tts_runtime import redact
import ai_video_minimax

ORIGINAL = Path(__file__).with_name('vendor') / 'shared/scripts/ai_video.py'
AUTHORITY = 'shared/scripts/ai_video.py'


def authority(paths):
    # One content bridge process owns one workspace; the pristine output validator needs it.
    os.environ['EASEL_ROOT'] = str(paths.workspace)
    previous = list(sys.path)
    sys.path.insert(0, str(ORIGINAL.parent))
    try:
        original = runpy.run_path(str(ORIGINAL))
    finally:
        sys.path[:] = previous
    # Credentials and service addresses belong to the execution host. A worker can
    # write workspace files, so its .env must not redirect a canonical host key.
    return original


def configuration(original, request):
    identifier = (request.get('provider') or os.environ.get('VIDEO_PROVIDER') or '').strip()
    if identifier == 'auto':
        identifier = 'openai-compatible'
    if identifier == 'minimax':
        return ai_video_minimax.configuration(request)
    if identifier not in original['PROVIDERS']:
        raise ValueError('Select an installed AI video provider: ' + ', '.join(original['PROVIDERS']))
    model = original['resolve_model'](identifier, request.get('model'), image=request['mode'] == 'image2video')
    missing = [name for name, required in original['PROVIDER_REQUIRED_ENV'][identifier]
               if required and not original['env_lookup'](name)]
    variables = {'agnes': ('AGNES_BASE_URL', 'DEFAULT_AGNES_BASE'),
                 'dashscope': ('DASHSCOPE_BASE_URL', 'DEFAULT_DASHSCOPE_BASE'),
                 'ark': ('ARK_BASE_URL', 'DEFAULT_ARK_BASE'),
                 'kling': ('KLING_BASE_URL', 'DEFAULT_KLING_BASE'),
                 'xhs-maas': ('XHS_MAAS_VIDEO_BASE', 'DEFAULT_XHS_MAAS_VIDEO_BASE'),
                 'openai-compatible': ('VIDEO_BASE_URL', '')}
    variable, fallback = variables[identifier]
    base = original['env_lookup'](variable) or original.get(fallback, '')
    capabilities = original['provider_capabilities'](identifier, model)
    return {'id': identifier, 'model': model, 'configured': not missing,
            'host': urlparse(base).hostname or '', 'missing': missing,
            'nativeAudioDeclared': bool(capabilities.get('native_audio')),
            'dialogueFaithfulDeclared': bool(capabilities.get('dialogue_faithful'))}


def safe_diagnostics(value):
    # Provider download URLs may carry signed query tokens; do not persist them.
    return re.sub(r'https?://[^\s\"<>]+', '[provider-url]', redact(value))[-2400:]


def inspect(path, selected):
    command = [selected['ffprobe']['path'], '-v', 'error', '-show_streams', '-show_format',
               '-of', 'json', str(path)]
    completed = subprocess.run(command, text=True, capture_output=True, timeout=30)
    if completed.returncode:
        raise ValueError('AI provider did not deliver readable video: ' + safe_diagnostics(completed.stderr))
    info = json.loads(completed.stdout)
    video = next((stream for stream in info.get('streams', []) if stream.get('codec_type') == 'video'), None)
    duration = float(info.get('format', {}).get('duration', 0))
    if not video or duration <= 0 or 'mp4' not in info.get('format', {}).get('format_name', ''):
        raise ValueError('AI provider output must be an actual nonempty MP4 video')
    return {'durationSeconds': duration, 'width': video.get('width', 0), 'height': video.get('height', 0),
            'hasAudio': any(stream.get('codec_type') == 'audio' for stream in info['streams']),
            'videoCodec': video.get('codec_name', ''), 'subtitleCodec': '', 'bytes': path.stat().st_size}
