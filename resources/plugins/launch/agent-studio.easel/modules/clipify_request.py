"""Closed original Clipify helper requests and workspace-owned sources/exports."""
import math
from content_paths import component, inside

MODES = {
    'analyze': ({'leftMotionPath', 'rightMotionPath', 'minDuration'}, '.json'),
    'pan': ({'segmentsPath', 'leftX', 'rightX'}, '.txt'),
    'captions': ({'transcriptPath', 'style'}, '.ass'),
    'align': ({'clipPcmPath', 'sourcePcmPath', 'windowOffsetSeconds'}, '.txt'),
}


def number(value, name, *, integer=False, positive=False):
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or value < 0 or (positive and value == 0)
            or (integer and not isinstance(value, int))):
        raise ValueError('Invalid Clipify ' + name)
    return value


def source(paths, value):
    if not isinstance(value, str) or not value:
        raise ValueError('Clipify requires a workspace source file')
    file = inside(paths.workspace, paths.workspace / value, existing=True)
    if not file.is_file():
        raise ValueError('Clipify source must be a file')
    return file


def prepare(paths, request):
    mode = request.get('mode')
    if mode not in MODES:
        raise ValueError('Unknown Clipify mode')
    fields, extension = MODES[mode]
    if set(request) - fields - {'operation', 'mode', 'outputPath', 'topic'}:
        raise ValueError('Unknown Clipify field')
    parameters = {}
    if mode == 'analyze':
        sources = [source(paths, request.get(key)) for key in ['leftMotionPath', 'rightMotionPath']]
        parameters = {'minDuration': number(request.get('minDuration', 1.0), 'minDuration', positive=True),
                      'framesPerSecond': 30}
    elif mode == 'pan':
        sources = [source(paths, request.get('segmentsPath'))]
        parameters = {key: number(request.get(key), key, integer=True) for key in ['leftX', 'rightX']}
    elif mode == 'captions':
        sources = [source(paths, request.get('transcriptPath'))]
        style = request.get('style', 'opus')
        if style not in ('opus', 'karaoke', 'minimal'):
            raise ValueError('Unknown Clipify subtitle style')
        parameters = {'style': style}
    else:
        sources = [source(paths, request.get(key)) for key in ['clipPcmPath', 'sourcePcmPath']]
        parameters = {'windowOffsetSeconds': number(request.get('windowOffsetSeconds', 0), 'windowOffsetSeconds')}
    name = component(request.get('topic', 'clipify'))
    relative = request.get('outputPath', f'outputs/{name}/{mode}{extension}')
    if not isinstance(relative, str) or not relative:
        raise ValueError('Invalid Clipify output path')
    output = inside(paths.workspace, paths.workspace / relative)
    if not output.is_relative_to(paths.workspace / 'outputs') or output.suffix.lower() != extension:
        raise ValueError('Clipify export must match its mode under outputs')
    if output.exists() or (paths.workspace / relative).is_symlink():
        raise ValueError('Clipify export already exists')
    return sources, output, parameters
