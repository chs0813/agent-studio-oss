"""Compose one real short video from workspace storyboard assets through the pristine assembler.

The original `auto-short-video` skill is an orchestration layer: script, pictures, speech,
subtitles and optional music are produced by their own skills, and this module owns only the
deterministic ffmpeg composition step. Generation of those parts stays in their own
capabilities; this module never claims to have generated narration, music or pictures.

Subtitle delivery is explicit. `burn` is the original authority's behaviour and needs an FFmpeg
runtime built with libass; when that runtime is absent this module fails before composing rather
than substituting another implementation. `track` muxes the given subtitle file as a real MP4
subtitle stream (no libass required) and reports that delivery truthfully.
"""
import contextlib
import io
import json
import math
import os
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

from content_export_files import publish
from content_paths import component, digest, inside
from content_short_video_runtime import load_assembler, staging
from video_runtime import tools

ORIGINAL = Path(__file__).with_name('vendor') / 'skills/auto-short-video/scripts/assemble.py'
AUTHORITY = 'skills/auto-short-video/scripts/assemble.py'
IMAGE_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.tiff'}
VIDEO_EXTENSIONS = {'.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'}
AUDIO_EXTENSIONS = {'.mp3', '.wav', '.m4a'}
MUSIC_EXTENSIONS = {'.mp3', '.wav', '.m4a', '.aac', '.ogg'}
SUBTITLE_EXTENSIONS = {'.srt', '.ass'}
MOTIONS = {'static', 'ken-burns'}
PAD_MODES = {'trim', 'auto', 'stretch', 'loop', 'freeze'}
AUDIO_MODES = {'native', 'dub'}
DELIVERIES = {'burn', 'track'}
SHOT_FIELDS = {'imagePath', 'videoPath', 'duration', 'caption', 'motion', 'audioMode'}
REQUEST_FIELDS = {'operation', 'mode', 'size', 'shots', 'narrationPath', 'subtitlePath',
                  'bgmPath', 'parameters', 'outputPath', 'topic'}
PARAMETER_FIELDS = {'imageMotion', 'padMode', 'bgmVolume', 'subFont', 'subFontSize',
                    'subMarginV', 'subtitleDelivery', 'resume'}


def _number(value, name, *, positive=True, upper=None):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError('Short video ' + name + ' must be a number')
    if not math.isfinite(value) or (value <= 0 if positive else value < 0):
        raise ValueError('Short video ' + name + ' must be ' +
                         ('positive' if positive else 'nonnegative'))
    if upper is not None and value > upper:
        raise ValueError('Short video ' + name + ' is out of range')
    return float(value)


def _size(value):
    if not isinstance(value, str):
        raise ValueError('Confirm an explicit size before composing a short video')
    try:
        width, height = (int(part) for part in value.lower().split('x'))
    except ValueError as error:
        raise ValueError('Short video size must be WxH') from error
    if width <= 0 or height <= 0 or width % 2 or height % 2:
        raise ValueError('Short video requires positive even dimensions')
    return width, height


def _file(paths, value, name, extensions):
    if not isinstance(value, str) or not value:
        raise ValueError('Short video requires a workspace path for ' + name)
    try:
        path = paths.workspace_file(value)
    except FileNotFoundError as error:
        raise ValueError('Short video ' + name + ' must be an existing workspace file') from error
    if not path.is_file():
        raise ValueError('Short video ' + name + ' must be an existing workspace file')
    if path.suffix.lower() not in extensions:
        raise ValueError('Short video ' + name + ' has an unsupported format')
    return path


def _shots(paths, values):
    if not isinstance(values, list) or not values:
        raise ValueError('Short video requires at least one shot')
    if len(values) > 60:
        raise ValueError('Short video supports at most 60 shots')
    prepared = []
    for index, shot in enumerate(values):
        if not isinstance(shot, dict) or set(shot) - SHOT_FIELDS:
            raise ValueError('Short video shot ' + str(index + 1) + ' has unknown fields')
        image, video = shot.get('imagePath'), shot.get('videoPath')
        if (image is None) == (video is None):
            raise ValueError('Each short video shot needs exactly one imagePath or videoPath')
        item = {'source': _file(paths, image if image is not None else video,
                                'shot ' + str(index + 1),
                                IMAGE_EXTENSIONS if image is not None else VIDEO_EXTENSIONS),
                'kind': 'image' if image is not None else 'video'}
        if shot.get('duration') is not None:
            item['duration'] = _number(shot['duration'], 'shot duration')
        if shot.get('caption') is not None:
            if not isinstance(shot['caption'], str) or not shot['caption'].strip():
                raise ValueError('Short video shot caption must be nonempty text')
            if len(shot['caption']) > 2000:
                raise ValueError('Short video shot caption is too long')
            item['caption'] = shot['caption']
        if shot.get('motion') is not None:
            if shot['motion'] not in MOTIONS:
                raise ValueError('Short video shot motion must be static or ken-burns')
            item['motion'] = shot['motion']
        if shot.get('audioMode') is not None:
            if shot['audioMode'] not in AUDIO_MODES:
                raise ValueError('Short video shot audioMode must be native or dub')
            if item['kind'] != 'video':
                raise ValueError('Only video shots can declare an audioMode')
            item['audioMode'] = shot['audioMode']
        prepared.append(item)
    return prepared


def prepare(paths, request):
    if set(request) - REQUEST_FIELDS:
        raise ValueError('Unknown short video field')
    mode = request.get('mode')
    if mode not in {'assemble', 'selftest'}:
        raise ValueError('Choose short video assemble or selftest')
    if mode == 'selftest':
        if set(request) - {'operation', 'mode'}:
            raise ValueError('Short video selftest has no input or output overrides')
        return None
    parameters = request.get('parameters', {})
    if not isinstance(parameters, dict) or set(parameters) - PARAMETER_FIELDS:
        raise ValueError('Unknown short video parameter')
    size = _size(request.get('size'))
    if parameters.get('imageMotion', 'ken-burns') not in MOTIONS:
        raise ValueError('Short video imageMotion must be static or ken-burns')
    if 'padMode' in parameters and parameters['padMode'] not in PAD_MODES:
        raise ValueError('Unknown short video padMode')
    if 'resume' in parameters and not isinstance(parameters['resume'], bool):
        raise ValueError('Short video resume must be a boolean')
    if 'subtitleDelivery' in parameters and parameters['subtitleDelivery'] not in DELIVERIES:
        raise ValueError('Short video subtitleDelivery must be burn or track')
    if 'bgmVolume' in parameters:
        _number(parameters['bgmVolume'], 'bgmVolume', positive=False, upper=8)
    if 'subFontSize' in parameters:
        _number(parameters['subFontSize'], 'subFontSize', upper=1000)
    if 'subMarginV' in parameters:
        _number(parameters['subMarginV'], 'subMarginV', positive=False, upper=4000)
    if 'subFont' in parameters and (not isinstance(parameters['subFont'], str)
                                    or not parameters['subFont'].strip()):
        raise ValueError('Short video subFont must be a font name')
    shots = _shots(paths, request.get('shots'))
    files = {}
    for name, extensions in (('narrationPath', AUDIO_EXTENSIONS), ('bgmPath', MUSIC_EXTENSIONS),
                             ('subtitlePath', SUBTITLE_EXTENSIONS)):
        value = request.get(name)
        files[name] = _file(paths, value, name, extensions) if value is not None else None
    delivery = parameters.get('subtitleDelivery', 'burn')
    captions = [item for item in shots if item.get('caption')]
    if delivery == 'track':
        if files['subtitlePath'] is None:
            raise ValueError('Short video track delivery requires an explicit subtitlePath')
        if captions:
            raise ValueError('Short video captions are burned by the original authority; '
                             'use subtitleDelivery burn or pass a subtitlePath')
    elif files['subtitlePath'] is None and not captions:
        delivery = 'none'
    if delivery == 'none' and files['subtitlePath'] is not None:
        raise ValueError('Short video subtitlePath requires burn or track delivery')
    topic = component(request.get('topic', 'short-video'))
    value = request.get('outputPath', 'outputs/' + topic + '/final.mp4')
    if not isinstance(value, str) or not value:
        raise ValueError('Invalid short video output')
    output = inside(paths.workspace, paths.workspace / value)
    if not output.is_relative_to(paths.workspace / 'outputs') or output.suffix.lower() != '.mp4':
        raise ValueError('Short video output must be an outputs MP4')
    if (paths.workspace / value).is_symlink() or output.exists():
        raise ValueError('Short video output already exists')
    return {'shots': shots, 'files': files, 'output': output, 'parameters': parameters,
            'delivery': delivery, 'width': size[0], 'height': size[1]}


def _filters(selected, commands):
    args = [selected['ffmpeg']['path'], '-hide_banner', '-filters']
    commands.append(args.copy())
    value = subprocess.run(args, capture_output=True, text=True)
    if value.returncode:
        raise ValueError('Short video could not inspect the selected FFmpeg filters')
    return {line.split()[1] for line in value.stdout.splitlines() if len(line.split()) >= 3}


def _libass(filters, suffix):
    return ('ass' if suffix == '.ass' else 'subtitles') in filters


def _probe(path, selected, commands):
    args = [selected['ffprobe']['path'], '-v', 'error', '-show_streams', '-show_format',
            '-of', 'json', str(path)]
    commands.append(args.copy())
    try:
        value = json.loads(subprocess.check_output(args, stderr=subprocess.DEVNULL))
    except (subprocess.CalledProcessError, ValueError) as error:
        raise ValueError('Short video media could not be decoded') from error
    streams = value.get('streams', [])
    video = next((s for s in streams if s['codec_type'] == 'video'), None)
    subtitle = next((s for s in streams if s['codec_type'] == 'subtitle'), None)
    return {'durationSeconds': float(value.get('format', {}).get('duration', 0)),
            'width': video['width'] if video else 0, 'height': video['height'] if video else 0,
            'hasAudio': any(s['codec_type'] == 'audio' for s in streams),
            'videoCodec': video['codec_name'] if video else '',
            'subtitleCodec': subtitle['codec_name'] if subtitle else '',
            'bytes': Path(path).stat().st_size}


def _duration(path, selected, commands):
    args = [selected['ffprobe']['path'], '-v', 'error', '-show_entries', 'format=duration',
            '-of', 'default=nw=1:nk=1', str(path)]
    commands.append(args.copy())
    value = subprocess.run(args, capture_output=True, text=True)
    try:
        return float(value.stdout.strip())
    except ValueError:
        return 0.0


def _bind(original, selected, commands):
    namespace = original['cmd_assemble'].__globals__

    def run(args, **options):
        actual = [selected[args[0]]['path'] if args and args[0] in selected else args[0], *args[1:]]
        commands.append(actual.copy())
        return subprocess.run(actual, **options)

    namespace['subprocess'] = SimpleNamespace(run=run, DEVNULL=subprocess.DEVNULL,
                                              PIPE=subprocess.PIPE,
                                              SubprocessError=subprocess.SubprocessError)
    namespace['shutil'] = SimpleNamespace(copy=shutil.copy, copyfile=shutil.copyfile,
                                          which=lambda name: selected[name]['path']
                                          if name in selected else shutil.which(name))


def _storyboard(fields, parameters):
    # The original storyboard contract uses snake_case keys; the workshop request stays camelCase.
    mapping = {'duration': 'duration', 'caption': 'caption', 'motion': 'motion',
               'audioMode': 'audio_mode'}
    shots = []
    for item in fields['shots']:
        shot = {item['kind']: str(item['source'])}
        for source, target in mapping.items():
            if source in item:
                shot[target] = item[source]
        shots.append(shot)
    storyboard = {'size': '%dx%d' % (fields['width'], fields['height']),
                  'image_motion': parameters.get('imageMotion', 'ken-burns'), 'shots': shots}
    if parameters.get('padMode'):
        storyboard['pad_mode'] = parameters['padMode']
    if parameters.get('bgmVolume') is not None:
        storyboard['bgm_volume'] = parameters['bgmVolume']
    if fields['files']['narrationPath'] is not None:
        storyboard['narration'] = str(fields['files']['narrationPath'])
    if fields['files']['bgmPath'] is not None:
        storyboard['bgm'] = str(fields['files']['bgmPath'])
    # Track delivery keeps the original composer free of subtitle filters.
    if fields['delivery'] == 'burn' and fields['files']['subtitlePath'] is not None:
        storyboard['subtitle'] = str(fields['files']['subtitlePath'])
    return storyboard


def _expected(fields, selected, commands):
    count = len(fields['shots'])
    explicit = [item['duration'] for item in fields['shots'] if 'duration' in item]
    narration = fields['files']['narrationPath']
    if narration is not None and len(explicit) < count:
        total = _duration(narration, selected, commands)
        per = max(1.0, total / count) if total > 0 else 3.0
        return sum(item.get('duration', per) for item in fields['shots']), per
    return sum(item.get('duration', 3.0) for item in fields['shots']), None


def _selftest(paths, selected, commands):
    """Run the original selftest as a child process with the host-selected tools first on PATH."""
    directories = []
    for name in ('ffmpeg', 'ffprobe'):
        directory = str(Path(selected[name]['path']).parent)
        if directory not in directories:
            directories.append(directory)
    environment = {**os.environ,
                   'EASEL_ROOT': str(paths.workspace),
                   'PATH': os.pathsep.join([*directories, os.environ.get('PATH', '')])}
    command = [sys.executable, str(ORIGINAL), 'selftest']
    commands.append(command.copy())
    return subprocess.run(command, capture_output=True, text=True, env=environment,
                          cwd=str(ORIGINAL.parent))


def execute(paths, request):
    fields = prepare(paths, request)
    original = load_assembler(ORIGINAL, paths.workspace)
    selected = tools('VIDEO')
    commands = []
    _bind(original, selected, commands)
    mode = request['mode']
    stdout, stderr = io.StringIO(), io.StringIO()
    result = {'kind': 'short_video', 'mode': mode, 'status': 'passed',
              'sourceAuthority': AUTHORITY, 'runtimeTools': selected,
              'executedCommands': commands, 'artifacts': []}
    filters = _filters(selected, commands)
    result['libassAvailable'] = _libass(filters, '.srt')
    if mode == 'selftest':
        if not result['libassAvailable']:
            raise ValueError('Original short video selftest burns subtitles and requires an '
                             'FFmpeg subtitles filter (libass); selected runtime does not provide it')
        completed = _selftest(paths, selected, commands)
        if completed.returncode != 0 or 'assemble 全部自检通过' not in completed.stdout:
            raise ValueError('Original short video selftest failed: ' +
                             (completed.stderr.strip() or completed.stdout.strip()))
        result.update(originalReport=completed.stdout, diagnostics=completed.stderr,
                      selftestExitCode=completed.returncode)
        return result
    parameters = fields['parameters']
    delivery = fields['delivery']
    subtitle = fields['files']['subtitlePath']
    if delivery == 'burn' and not _libass(filters, subtitle.suffix.lower() if subtitle else '.srt'):
        raise ValueError('Short video subtitle burn requires an FFmpeg '
                         + ('ass' if subtitle and subtitle.suffix.lower() == '.ass'
                            else 'subtitles') + ' filter (libass); selected runtime does not '
                         'provide it. Use subtitleDelivery track for a real MP4 subtitle stream.')
    sources = [item['source'] for item in fields['shots']] + [
        value for value in fields['files'].values() if value is not None]
    hashes = [digest(path) for path in sources]
    for item in fields['shots']:
        info = _probe(item['source'], selected, commands)
        if not info['width'] or not info['height']:
            raise ValueError('Short video shot has no decodable frames')
        if item['kind'] == 'video' and info['durationSeconds'] <= 0:
            raise ValueError('Short video video shot has no usable duration')
        if item.get('audioMode') == 'native' and not info['hasAudio']:
            raise ValueError('Short video native shot has no audio stream')
        item['inputInfo'] = info
    narration = fields['files']['narrationPath']
    for name in ('narrationPath', 'bgmPath'):
        if fields['files'][name] is not None:
            info = _probe(fields['files'][name], selected, commands)
            if not info['hasAudio'] or info['durationSeconds'] <= 0:
                raise ValueError('Short video ' + name + ' has no nonempty audio stream')
            if name == 'narrationPath':
                narration_info = info
    expected, auto_per = _expected(fields, selected, commands)
    output = fields['output']
    output.parent.mkdir(parents=True, exist_ok=True)
    inside(paths.workspace, output.parent, existing=True)
    resume = parameters.get('resume', False)
    with staging(paths.workspace, output, resume) as directory:
        staged = Path(directory) / output.name
        storyboard = Path(directory) / 'storyboard.json'
        storyboard.write_text(json.dumps(_storyboard(fields, parameters), ensure_ascii=False),
                              encoding='utf-8')
        args = SimpleNamespace(
            storyboard=str(storyboard), output=str(staged), pad_mode=parameters.get('padMode'),
            sub_font=parameters.get('subFont'),
            sub_size=int(parameters['subFontSize']) if parameters.get('subFontSize') else None,
            sub_margin_v=int(parameters['subMarginV']) if parameters.get('subMarginV') else None,
            resume=resume)
        try:
            with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                original['cmd_assemble'](args)
        except SystemExit as error:
            raise ValueError('Original short video failed: ' + stderr.getvalue().strip()) from error
        info = _probe(staged, selected, commands)
        if not info['width'] or info['durationSeconds'] <= 0 or not info['bytes']:
            raise ValueError('Short video did not produce a real video')
        if (info['width'], info['height']) != (fields['width'], fields['height']):
            raise ValueError('Short video output size does not match the requested size')
        if abs(info['durationSeconds'] - expected) > 0.2:
            raise ValueError('Short video duration does not match the storyboard plan')
        audible = narration is not None or fields['files']['bgmPath'] is not None or any(
            item.get('audioMode') == 'native' for item in fields['shots'])
        if audible and not info['hasAudio']:
            raise ValueError('Short video requested audio but the output has no audio stream')
        if delivery == 'track':
            tracked = Path(directory) / ('tracked-' + output.name)
            command = [selected['ffmpeg']['path'], '-y', '-v', 'error', '-i', str(staged),
                       '-i', str(subtitle), '-map', '0:v:0', '-map', '0:a?', '-map', '1:0',
                       '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'mov_text', str(tracked)]
            commands.append(command.copy())
            muxed = subprocess.run(command, capture_output=True, text=True)
            if muxed.returncode:
                raise ValueError('Short video subtitle track mux failed: ' + muxed.stderr[-2000:])
            tracked_info = _probe(tracked, selected, commands)
            if tracked_info['subtitleCodec'] != 'mov_text':
                raise ValueError('Short video subtitle track is missing from the delivered MP4')
            if (tracked_info['durationSeconds'], tracked_info['width'], tracked_info['height']) != (
                    info['durationSeconds'], info['width'], info['height']):
                raise ValueError('Short video subtitle mux changed the composed video')
            staged, info = tracked, tracked_info
        if any(digest(path) != sha for path, sha in zip(sources, hashes)):
            raise ValueError('Short video source changed during composition')
        publish([staged], [output])
    caption_count = sum(1 for item in fields['shots'] if item.get('caption'))
    burned = any('subtitles=' in argument or 'ass=' in argument
                 for command in commands for argument in command)
    if delivery == 'burn' and not burned:
        raise ValueError('Short video subtitles were requested but never burned into the output')
    subtitle_mode = delivery if delivery != 'none' else (
        'captions' if caption_count else 'none')
    result.update(
        inputInfo={'shots': [{'kind': item['kind'],
                              'path': item['source'].relative_to(paths.workspace).as_posix(),
                              'sha256': sha, **item['inputInfo']}
                             for item, sha in zip(fields['shots'], hashes)],
                   'narration': None if narration is None else {
                       'path': narration.relative_to(paths.workspace).as_posix(),
                       'sha256': digest(narration)},
                   'bgm': None if fields['files']['bgmPath'] is None else {
                       'path': fields['files']['bgmPath'].relative_to(paths.workspace).as_posix(),
                       'sha256': digest(fields['files']['bgmPath']), 'origin': 'workspace-file'},
                   'subtitle': None if subtitle is None else {
                       'path': subtitle.relative_to(paths.workspace).as_posix(),
                       'sha256': digest(subtitle)}},
        outputInfo={**info, 'path': str(output)},
        size='%dx%d' % (fields['width'], fields['height']), shotCount=len(fields['shots']),
        imageMotion=parameters.get('imageMotion', 'ken-burns'),
        padMode=parameters.get('padMode', 'auto'),
        narrationDurationSeconds=(narration_info['durationSeconds']
                                  if narration is not None else None),
        autoSplitSecondsPerShot=auto_per, expectedDurationSeconds=expected,
        hasBgm=fields['files']['bgmPath'] is not None,
        bgmOrigin='workspace-file' if fields['files']['bgmPath'] is not None else None,
        subtitleDelivery=subtitle_mode, subtitleBurnIn=delivery == 'burn',
        subtitleCueCount=caption_count if delivery == 'burn' else None,
        artifacts=[{'path': output.relative_to(paths.workspace).as_posix(),
                    'sha256': 'sha256:' + digest(output), 'bytes': output.stat().st_size,
                    'mediaType': 'video/mp4'}])
    result.update(originalReport=stdout.getvalue(), diagnostics=stderr.getvalue())
    return result
