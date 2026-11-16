"""Original bounded cross-correlation with per-check PCM files and explicit failures."""
from pathlib import Path
import runpy
import subprocess
import tempfile

from video_gate_inputs import file, number
from video_runtime import tools

SOURCE = Path(__file__).with_name('vendor') / 'skills/video-production/vendor/video-pipeline-sdk/tools/check_sync.py'
RATE = 48000


def prepare(paths, value):
    if not isinstance(value, dict) or set(value) - {'referencePath', 'testPath', 'windows', 'maxLagMs', 'toleranceMs'}:
        raise ValueError('Unknown audio sync field')
    reference, test = [file(paths, value.get(key)) for key in ['referencePath', 'testPath']]
    windows = value.get('windows')
    if not isinstance(windows, list) or not 1 <= len(windows) <= 10:
        raise ValueError('Audio sync requires 1 to 10 windows')
    for window in windows:
        if not isinstance(window, list) or len(window) != 2:
            raise ValueError('Audio sync window needs start and end seconds')
        start, end = window
        number(start)
        number(end)
        number(end - start, 1, 10)
    maximum, tolerance = value.get('maxLagMs', 120), value.get('toleranceMs', 15)
    number(maximum, 1, 500)
    number(tolerance, 0, maximum)
    return {'reference': reference, 'test': test, 'windows': windows, 'maximum': maximum, 'tolerance': tolerance}, [reference, test]


def execute(request, prepared, root):
    original, selected, commands, reports = runpy.run_path(str(SOURCE)), tools(), [], []
    passed = True
    with tempfile.TemporaryDirectory(prefix='sync-', dir=root) as temporary:
        for index, (start, end) in enumerate(prepared['windows']):
            decoded = []
            for name in ['reference', 'test']:
                output = Path(temporary) / f'{index}-{name}.wav'
                # Match the original checker's decoded PCM clock; packet seeks can invent drift.
                window = (f'aresample={RATE},atrim=start_sample={round(start * RATE)}:'
                          f'end_sample={round(end * RATE)},asetpts=N/SR/TB')
                arguments = [selected['ffmpeg']['path'], '-v', 'error', '-i', str(prepared[name]),
                             '-af', window, '-t', str(end - start), '-vn', '-ac', '1', '-ar', str(RATE),
                             '-c:a', 'pcm_s16le', str(output)]
                commands.append(arguments)
                try:
                    reply = subprocess.run(arguments, capture_output=True, timeout=20)
                except subprocess.TimeoutExpired as error:
                    raise ValueError('Audio sync decode exceeded 20 seconds') from error
                if reply.returncode or not output.is_file():
                    raise ValueError('Selected FFmpeg could not decode the sync input')
                decoded.append(original['load_wav'](str(output))[0])
            expected = round((end - start) * RATE)
            label = f'{start}-{end}s: '
            if any(len(samples) < expected - 1 for samples in decoded):
                reports.append(label + 'FAIL: window out of bounds or audio too short')
                passed = False
                continue
            size = min(map(len, decoded))
            reference, test = [samples[:size] for samples in decoded]
            lag, correlation = original['lag_ms'](reference, test, RATE, 0, size / RATE, prepared['maximum'])
            # The original returns zero lag for silence; weak correlation cannot establish sync.
            comparable = lag is not None and correlation >= 0.5
            okay = comparable and abs(lag) <= prepared['tolerance']
            passed = passed and okay
            reports.append(label + (f'{lag:+.1f} ms (corr {correlation:.3f}) [{"OK" if okay else "FAIL"}]'
                                    if comparable else 'FAIL: audio not comparable (silence or correlation < 0.5)'))
    check = {'gate': 'sync', 'inputPath': request['audioSync']['testPath'], 'passed': passed,
             'report': 'Reference: ' + request['audioSync']['referencePath'] + '\n' + '\n'.join(reports)}
    return check, selected, commands
