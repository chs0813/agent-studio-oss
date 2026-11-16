"""Pristine manifest, loudness and pixel gates; rendering and editorial review stay separate."""
import argparse
import contextlib
import io
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
from types import SimpleNamespace

from content_export_files import publish
from content_paths import digest, inside
from video_gate_inputs import prepare
from video_gate_checks import execute as extra_checks
from video_runtime import tools

GATES = Path(__file__).with_name('vendor') / 'skills/video-production/vendor/video-pipeline-sdk/gates'


def invoke(original, arguments):
    def parser():
        value = argparse.ArgumentParser()
        parse = value.parse_args
        value.parse_args = lambda: parse(arguments)
        return value
    original['main'].__globals__['argparse'] = SimpleNamespace(ArgumentParser=parser)
    stdout = io.StringIO()
    with contextlib.redirect_stdout(stdout):
        try:
            original['main']()
        except SystemExit as error:
            if error.code not in {0, 1}:
                raise ValueError('Original quality gate failed to execute') from error
            return error.code == 0, stdout.getvalue().strip()
    raise ValueError('Original quality gate did not report its outcome')


def execute(paths, request):
    destination, authority, manifest, project, audio, frames, extra = prepare(paths, request)
    hashes = {file.relative_to(paths.workspace).as_posix(): digest(file) for file in authority}
    selected, commands, checks = {}, [], []
    checks.extend(extra.pop('frameConfigFailures', []))
    if manifest:
        original = runpy.run_path(str(GATES / 'check_meta.py'))
        passed, report = invoke(original, ['--project', str(manifest), '--root', str(project)])
        from video_gate_sfx_policy import apply
        passed, report = apply(request, manifest, project, passed, report)
        checks.append({'gate': 'completeness', 'inputPath': request['manifestPath'], 'passed': passed, 'report': report})
    if audio:
        selected = tools()
        original = runpy.run_path(str(GATES / 'check_audio.py'))
        def observed(arguments, **options):
            actual = [selected['ffmpeg']['path'], *arguments[1:]]
            commands.append(actual)
            try:
                result = subprocess.run(actual, **options, timeout=120)
            except subprocess.TimeoutExpired as error:
                raise ValueError('Original audio gate exceeded 120 seconds') from error
            if result.returncode:
                raise ValueError('Selected FFmpeg could not decode the gate input')
            return result
        original['main'].__globals__['subprocess'] = SimpleNamespace(run=observed)
        passed, report = invoke(original, [str(audio)])
        checks.append({'gate': 'audio', 'inputPath': request['audioPath'], 'passed': passed, 'report': report})
    original = runpy.run_path(str(GATES / 'check_frames.py')) if frames else None
    for frame, image in frames:
        outcomes = original['analyze'](str(image), frame['checks'])
        for name, passed, report in outcomes:
            checks.append({'gate': 'frame', 'inputPath': frame['imagePath'], 'passed': bool(passed), 'report': name + ': ' + report})
    destination.parent.mkdir(parents=True, exist_ok=True)
    inside(paths.workspace, destination.parent, existing=True)
    with tempfile.TemporaryDirectory(prefix='.video-gates-', dir=destination.parent) as temporary:
        root = Path(temporary)
        additions, exported, extra_tools, extra_commands = extra_checks(paths, request, extra, root, destination.stem, invoke)
        checks.extend(additions)
        if any(key in selected and selected[key] != value for key, value in extra_tools.items()):
            raise ValueError('Selected gate runtime changed between checks')
        selected.update(extra_tools)
        commands.extend(extra_commands)
        if any(digest(paths.workspace / name) != sha for name, sha in hashes.items()):
            raise ValueError('Video gate inputs changed during analysis')
        if any(digest(Path(tool['path'])) != tool['sha256'] for tool in selected.values()):
            raise ValueError('Selected gate runtime changed during analysis')
        value = {'kind': 'video_quality_check', 'status': 'passed', 'gatesPassed': all(c['passed'] for c in checks),
                 'checks': checks, 'semanticReview': 'unverified', 'fullOriginalWorkflowVerified': False,
                 'inputHashes': hashes, 'runtimeTools': selected, 'executedCommands': commands,
                 'scope': 'Selected original gates only: declarations, media windows, audio levels, reference audio alignment and supplied pixels; no full workflow, content or rights approval.'}
        staged = root / destination.name
        report = json.dumps(value, ensure_ascii=False, indent=2) + '\n'
        # Production records read at most 4 MiB; leave room for artifact and backend metadata.
        if len(report.encode('utf-8')) > 3 * 1024 * 1024:
            raise ValueError('Quality report exceeds production record capacity; split the scene/layout checks')
        staged.write_text(report, encoding='utf-8')
        destinations = [destination, *[destination.parent / file.name for file in exported]]
        publish([staged, *exported], destinations)
    types = {'.json': 'application/json', '.md': 'text/markdown', '.png': 'image/png'}
    value['artifacts'] = [{'path': file.relative_to(paths.workspace).as_posix(),
                           'bytes': file.stat().st_size, 'sha256': 'sha256:' + digest(file),
                           'mediaType': types[file.suffix]} for file in destinations]
    return value
