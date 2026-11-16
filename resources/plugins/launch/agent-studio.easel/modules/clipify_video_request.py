"""Closed selected-clip and actual-pixel ROI requests; caller identity remains with Studio."""
from audio_operation_request import VIDEO
from content_paths import component, inside
from clipify_request import source, number

RECTS = {'leftMouth', 'rightMouth', 'leftTile', 'rightTile'}
FORMATS = {'9:16': (1080, 1920), '16:9': (1920, 1080), '1:1': (1080, 1080)}


def rectangle(value):
    if not isinstance(value, dict) or set(value) != {'x', 'y', 'width', 'height'}:
        raise ValueError('Clipify ROI requires x/y/width/height in actual displayed source pixels')
    return {key: number(value[key], key, integer=True, positive=key in {'width', 'height'})
            for key in value}


def prepare(paths, request):
    mode = request.get('mode')
    fields = {'operation', 'mode', 'inputPath', 'outputPath', 'topic'} | RECTS
    if mode == 'render':
        fields |= {'format', 'layout', 'transcriptPath', 'style', 'minDuration'}
    if mode not in {'probe', 'render'} or set(request) - fields:
        raise ValueError('Unknown Clipify video operation or field')
    video = source(paths, request.get('inputPath'))
    if video.suffix.lower() not in VIDEO:
        raise ValueError('Clipify requires a selected video clip')
    for pair in [('leftMouth', 'rightMouth'), ('leftTile', 'rightTile')]:
        if (pair[0] in request) != (pair[1] in request):
            raise ValueError('Supply both actual Clipify left/right ROIs')
        for key in pair:
            if key in request:
                rectangle(request[key])
    sources = [video]
    if mode == 'render':
        layout = request.get('layout')
        if request.get('format') not in FORMATS or layout not in {'center', 'pan', 'split'}:
            raise ValueError('Select original Clipify format and layout')
        if layout != 'center' and (request['format'] != '9:16' or not {'leftMouth', 'rightMouth'} <= set(request)):
            raise ValueError('Original pan/split requires 9:16 and both actual mouth ROIs')
        if layout == 'split' and not {'leftTile', 'rightTile'} <= set(request):
            raise ValueError('Split requires both actual face tile crops')
        if layout != 'split' and {'leftTile', 'rightTile'} & set(request):
            raise ValueError('Face tile crops apply only to split')
        if layout == 'center' and RECTS & set(request):
            raise ValueError('Center crop does not use face/mouth ROIs')
        if 'minDuration' in request:
            if layout == 'center':
                raise ValueError('Center crop does not use speaker dwell')
            number(request['minDuration'], 'minimum speaker dwell', positive=True)
        if 'transcriptPath' in request:
            sources.append(source(paths, request['transcriptPath']))
            if request.get('style') not in {'opus', 'karaoke', 'minimal'}:
                raise ValueError('Select the requested original subtitle style')
        elif 'style' in request:
            raise ValueError('Subtitle style requires actual local ASR word JSON')
    extension = '.mp4' if mode == 'render' else '.png'
    name = component(request.get('topic', 'clipify'))
    relative = request.get('outputPath', f'outputs/{name}/{mode}{extension}')
    if not isinstance(relative, str) or not relative:
        raise ValueError('Invalid Clipify video output')
    output = inside(paths.workspace, paths.workspace / relative)
    if not output.is_relative_to(paths.workspace / 'outputs') or output.suffix.lower() != extension:
        raise ValueError('Clipify video/probe exports must match the mode under outputs')
    if output.exists() or (paths.workspace / relative).is_symlink():
        raise ValueError('Clipify video/probe export already exists')
    return sources, output
