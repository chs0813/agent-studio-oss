"""Original remaining gates and bounded exports; no caller command dispatch."""
from pathlib import Path
import runpy
import subprocess
from types import SimpleNamespace

from content_paths import digest, inside
from media_fonts import provision_font
from video_runtime import tools

GATES = Path(__file__).with_name('vendor') / 'skills/video-production/vendor/video-pipeline-sdk/gates'


def execute(paths, request, prepared, root, stem, invoke):
    checks, commands, selected = [], [], {}
    if 'audioSync' in prepared:
        from video_gate_sync import execute as sync
        check, selected, commands = sync(request, prepared['audioSync'], root)
        checks.append(check)
    for key, gate, filename, flag in [
            ('timelinePath', 'timeline', 'check_timeline.py', '--scenes'),
            ('layoutPath', 'layout', 'check_layout.py', '--elements'),
            ('duplicationPath', 'duplication', 'check_dup.py', '--scenes')]:
        if key not in prepared:
            continue
        arguments = [flag, str(prepared[key][0])]
        if key == 'duplicationPath':
            arguments.extend(['--table', str(root / (stem + '.duplication.md'))])
            if 'referencePath' in prepared:
                arguments.extend(['--ref', str(prepared['referencePath'][0])])
        passed, report = invoke(runpy.run_path(str(GATES / filename)), arguments)
        checks.append({'gate': gate, 'inputPath': request[key], 'passed': passed, 'report': report})
    for index, pair in enumerate(prepared.get('transitionPairs', [])):
        arguments = ['--pair', *map(str, pair)]
        if 'transitionThreshold' in request:
            arguments.extend(['--threshold', str(request['transitionThreshold'])])
        passed, report = invoke(runpy.run_path(str(GATES / 'check_transitions.py')), arguments)
        checks.append({'gate': 'transition', 'inputPath': request['transitionPairs'][index][0],
                       'passed': passed, 'report': f'Pair {index + 1}: ' + report})
    if 'matchPath' in prepared:
        match_tools = tools()
        if any(key in selected and selected[key] != value for key, value in match_tools.items()):
            raise ValueError('Selected gate runtime changed between checks')
        selected.update(match_tools)
        original = runpy.run_path(str(GATES / 'check_match.py'))
        def observed(arguments, **options):
            actual = [selected[arguments[0]]['path'], *arguments[1:]]
            index = len(actual) - 1 if arguments[0] == 'ffprobe' else actual.index('-i') + 1
            actual[index] = str(inside(paths.workspace, Path(actual[index]), existing=True))
            commands.append(actual)
            try:
                reply = subprocess.run(actual, **options, timeout=30)
            except subprocess.TimeoutExpired as error:
                raise ValueError('Original material gate media operation exceeded 30s') from error
            if arguments[0] == 'ffmpeg' and (reply.returncode or not Path(actual[-1]).is_file()):
                raise ValueError('Original material gate could not export a real frame')
            return reply
        original['main'].__globals__['subprocess'] = SimpleNamespace(run=observed)
        arguments = ['--scenes', str(prepared['matchPath'][0]), '--clipsdir', str(prepared['clipsPath']),
                     '--out', str(root / (stem + '.match.md'))]
        if request.get('matchSheet'):
            font = Path(provision_font()).resolve(strict=True)
            selected['font'] = {'path': str(font), 'sha256': digest(font)}
            arguments.extend(['--sheet', '--frame-font', str(font)])
        passed, report = invoke(original, arguments)
        checks.append({'gate': 'match', 'inputPath': request['matchPath'], 'passed': passed, 'report': report})
    return checks, sorted(root.iterdir()), selected, commands
