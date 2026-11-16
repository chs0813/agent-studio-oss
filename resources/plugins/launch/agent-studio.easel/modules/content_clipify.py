"""Original Clipify helpers through the registered media owner and staged exports."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from content_export_files import publish
from content_paths import digest
from clipify_request import prepare
from clipify_inputs import motion, timeline, words
from clipify_alignment import preflight

SCRIPTS = Path(__file__).with_name('vendor') / 'skills/clipify/scripts'


def execute(paths, request):
    if request.get('mode') in {'probe', 'render'}:
        from clipify_video_render import execute as video
        return video(paths, request)
    sources, output, parameters = prepare(paths, request)
    before = [digest(file) for file in sources]
    mode = request['mode']
    extra = {}
    if mode == 'analyze':
        left, right = [motion(file) for file in sources]
        if left[0] != right[0]:
            raise ValueError('Clipify left/right actual motion samples differ')
        script, arguments = 'analyze.py', [*map(str, sources), str(parameters['minDuration'])]
        extra['motionSamples'] = len(left[0])
        means = [sum(series[1]) / len(series[1]) or 1 for series in [left, right]]
        extra['motionTieFallback'] = all(abs(a / means[0] - b / means[1]) < 1e-9
                                        for a, b in zip(left[1], right[1]))
    elif mode == 'pan':
        timeline(sources[0])
        script, arguments = 'build_pan.py', [str(sources[0]), str(parameters['leftX']), str(parameters['rightX'])]
    elif mode == 'captions':
        data, count = words(sources[0])
        extra['wordCount'] = count
        script = 'build_ass.py'
    else:
        extra['alignmentMemory'] = preflight(sources)
        script, arguments = 'audio_align.py', [*map(str, sources), str(parameters['windowOffsetSeconds'])]
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.clipify-', dir=output.parent) as directory:
        stage = Path(directory)
        rendered = stage / output.name
        if mode == 'captions':
            converted = stage / 'actual-words.json'
            converted.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
            arguments = [str(converted), str(rendered), parameters['style']]
        command = [sys.executable, str(SCRIPTS / script), *arguments]
        try:
            process = subprocess.run(command, capture_output=True, text=True, timeout=120)
        except subprocess.TimeoutExpired as error:
            raise ValueError('Original Clipify helper timed out without publication') from error
        if process.returncode:
            raise ValueError('Original Clipify helper failed: ' + process.stderr[-5000:])
        if mode != 'captions':
            rendered.write_text(process.stdout, encoding='utf-8')
        if mode == 'analyze':
            timeline(rendered)
        if mode == 'align':
            from clipify_request import number
            offset = number(float(process.stdout.strip()), 'alignment offset')
            maximum = parameters['windowOffsetSeconds'] + (sources[1].stat().st_size - sources[0].stat().st_size) / 16000
            if not parameters['windowOffsetSeconds'] - .001 <= offset <= maximum + .001:
                raise ValueError('Original FFT candidate is outside the actual supplied source window')
            extra['alignmentOffsetSeconds'] = offset
        if before != [digest(file) for file in sources]:
            raise ValueError('Clipify source changed while running the original helper')
        if not rendered.is_file() or not rendered.stat().st_size:
            raise ValueError('Original Clipify helper did not produce a nonempty export')
        publish([rendered], [output])
    return {'kind': 'clipify', 'mode': mode, 'status': 'passed',
            'sourceAuthority': 'skills/clipify/scripts/' + script,
            'parameters': parameters, 'sources': [{'path': str(file), 'sha256': sha}
                for file, sha in zip(sources, before)], 'executedCommands': [command],
            'originalReport': process.stdout[-1000:], 'stdoutTruncated': len(process.stdout) > 1000,
            'diagnostics': process.stderr[-5000:], **extra,
            'artifacts': [{'path': output.relative_to(paths.workspace).as_posix(),
                'sha256': 'sha256:' + digest(output), 'bytes': output.stat().st_size,
                'mediaType': {'analyze': 'application/json', 'pan': 'text/plain',
                              'captions': 'text/x-ssa', 'align': 'text/plain'}[mode]}]}
