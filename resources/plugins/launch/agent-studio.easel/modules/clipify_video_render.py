"""Original Clipify probe/pan/stack/ASS recipe through existing media and export owners."""
import json
import tempfile

import content_clipify
from content_export_files import publish
from content_paths import digest
from video_runtime import tools
from clipify_inputs import timeline
from clipify_video_request import prepare
from clipify_video_geometry import geometry
from clipify_video_runtime import info, sample, draw_rois, run, stream_timing
from clipify_video_filters import motion_filter, layout_filter
from clipify_video_captions import build as captions


TYPES = {'.mp4': 'video/mp4', '.png': 'image/png', '.json': 'application/json',
         '.txt': 'text/plain', '.ass': 'text/x-ssa'}


def execute(paths, request):
    sources, output = prepare(paths, request)
    before = [digest(file) for file in sources]
    selected, commands = tools('VIDEO'), []
    input_info = info(sources[0], selected, commands)
    if not input_info['width'] or not input_info['height'] or input_info['durationSeconds'] <= 0:
        raise ValueError('Clipify requires a decodable selected video with actual duration')
    output.parent.mkdir(parents=True, exist_ok=True)
    mode, extra, parameters = request['mode'], {'inputInfo': input_info}, {}
    with tempfile.TemporaryDirectory(prefix='.clipify-video-', dir=output.parent) as directory:
        from pathlib import Path
        stage = Path(directory)
        seconds, displayed = sample(sources[0], input_info, selected, stage, commands)
        shape = geometry(request, displayed['width'], displayed['height'])
        extra['geometry'] = shape
        parameters['sourceFrameSeconds'] = seconds
        preview = draw_rois(selected, stage, shape, commands)
        files = [stage / 'probe.png']
        if preview:
            files.append(preview)
        if mode == 'probe':
            main = preview or files[0]
        else:
            timing = stream_timing(sources[0], selected, stage, commands, input_info['durationSeconds'])
            extra['timing'] = timing
            parameters.update(format=request['format'], layout=request['layout'])
            diagnostics, segments, expression = [], None, None
            def invoke(fields):
                value = content_clipify.execute(paths, {'operation': 'clipify.run', **fields})
                commands.extend(value['executedCommands'])
                diagnostics.append(value['diagnostics'])
                return value
            if request['layout'] != 'center':
                graph = motion_filter(shape)
                args = [selected['ffmpeg']['path'], '-v', 'warning', '-nostats', '-i', str(sources[0]),
                        '-filter_complex', graph]
                for label in ['leftout', 'rightout', 'sceneout']:
                    args += ['-map', f'[{label}]', '-an', '-f', 'null', '-']
                diagnostics.append(run(args, stage, commands).stderr)
                value = invoke({'mode': 'analyze', 'leftMotionPath': str(stage / 'motion-left.txt'),
                    'rightMotionPath': str(stage / 'motion-right.txt'),
                    'minDuration': request.get('minDuration', 1.0), 'outputPath': str(stage / 'timeline.json')})
                segments = timeline(stage / 'timeline.json')
                cuts = stage / 'scene-cuts.txt'
                count = sum(line.startswith('frame:') for line in cuts.read_text().splitlines())
                extra['motionSummary'] = {'sampleCount': value['motionSamples'],
                    'motionTieFallback': value['motionTieFallback'], 'detectedSceneCuts': count,
                    'timelineDurationSeconds': segments[-1]['end'], 'method': 'normalized-30fps-ROI'}
                parameters['minDuration'] = request.get('minDuration', 1.0)
                files += [stage / name for name in ['motion-left.txt', 'motion-right.txt', 'timeline.json', 'scene-cuts.txt']]
                if request['layout'] == 'pan':
                    invoke({'mode': 'pan', 'segmentsPath': str(stage / 'timeline.json'),
                        'leftX': shape['leftX'], 'rightX': shape['rightX'], 'outputPath': str(stage / 'pan.txt')})
                    expression = (stage / 'pan.txt').read_text()
                    files.append(stage / 'pan.txt')
            if 'transcriptPath' in request:
                subtitle, count, fonts, _, fit = captions(paths, sources[1], request, input_info,
                                                         timing, shape, stage, invoke)
                extra.update(wordCount=count, renderFonts=fonts)
                parameters['style'] = request['style']
                parameters.update(fit)
                files += [subtitle, stage / 'local-words.json']
            graph = layout_filter(request['layout'], shape, timing['videoStartOffsetSeconds'],
                                  expression, segments, 'transcriptPath' in request)
            main = stage / 'render.mp4'
            args = [selected['ffmpeg']['path'], '-v', 'info', '-nostats', '-i', str(sources[0]),
                    '-filter_complex', graph, '-map', '[v]']
            for index, offset in enumerate(timing['audioStartOffsetsSeconds']):
                args += ['-map', f'0:a:{index}', f'-filter:a:{index}', f'asetpts=PTS-STARTPTS+{offset:g}/TB']
            args += ['-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p',
                     '-fps_mode', 'passthrough', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', str(main)]
            result = run(args, stage, commands)
            diagnostics.append(result.stderr)
            if 'failed to find any fallback' in result.stderr.lower() or 'fontselect: failed' in result.stderr.lower():
                raise ValueError('Clipify actual subtitle glyph/font rendering failed')
            output_info = info(main, selected, commands)
            if (output_info['width'], output_info['height']) != (shape['outputWidth'], shape['outputHeight']):
                raise ValueError('Clipify output does not match the requested actual dimensions')
            if output_info['hasAudio'] != input_info['hasAudio'] or abs(output_info['durationSeconds'] - input_info['durationSeconds']) > .2:
                raise ValueError('Clipify output audio/duration differs from the actual selected clip')
            extra['outputInfo'] = output_info
            extra['diagnostics'] = '\n'.join(diagnostics)[-8000:]
        files = [main, *[file for file in files if file != main]]
        destinations = [output, *[output.with_name(output.stem + '-' + file.name) for file in files[1:]]]
        if any(path.exists() or path.is_symlink() for path in destinations):
            raise ValueError('Clipify export or diagnostic sidecar already exists')
        if before != [digest(file) for file in sources]:
            raise ValueError('Clipify selected input changed while rendering')
        if any(not file.is_file() or (not file.stat().st_size and file.name != 'scene-cuts.txt') for file in files):
            raise ValueError('Clipify original recipe did not produce expected exports')
        # Empty scene diagnostics are legitimate; do not turn absence of cuts into a fake artifact.
        pairs = [(file, path) for file, path in zip(files, destinations) if file.stat().st_size]
        publish([p[0] for p in pairs], [p[1] for p in pairs])
    return {'kind': 'clipify', 'mode': mode, 'status': 'passed', 'sourceAuthority': 'skills/clipify/SKILL.md',
            'parameters': parameters, 'sources': [{'path': str(file), 'sha256': sha} for file, sha in zip(sources, before)],
            'runtimeTools': selected, 'executedCommands': commands, 'originalReport': 'Original Clipify ' + mode + ' recipe completed',
            'stdoutTruncated': False, 'diagnostics': '', **extra,
            'artifacts': [{'path': path.relative_to(paths.workspace).as_posix(), 'sha256': 'sha256:' + digest(path),
                           'bytes': path.stat().st_size, 'mediaType': TYPES[path.suffix.lower()]} for _, path in pairs]}
