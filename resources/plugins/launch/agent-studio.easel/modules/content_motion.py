"""HyperFrames is an optional renderer, owned by the existing media/production facade."""
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile

from content_export_files import publish
from content_paths import digest, inside
from media_tool_selection import executable
from video_runtime import tools
from motion_inputs import prepare, copy_source



def run(args, env, timeout=120, label='HyperFrames'):
    result = subprocess.run(args, capture_output=True, text=True, encoding='utf-8', errors='replace',
                            env=env, timeout=timeout)
    if result.returncode:
        raise ValueError(label + ' failed: ' + (result.stderr + '\n' + result.stdout)[-4000:])
    return result.stdout


def report(output):
    # CLI diagnostics precede --json on some versions; accept the complete official report only.
    decoder = json.JSONDecoder()
    for offset, char in enumerate(output):
        if char == '{':
            try:
                value, _ = decoder.raw_decode(output[offset:])
            except ValueError:
                continue
            if isinstance(value, dict) and isinstance(value.get('ok'), bool):
                if not value['ok'] or value.get('errorCount', 0):
                    raise ValueError('HyperFrames audit rejected: ' + json.dumps(value, ensure_ascii=False)[-4000:])
                if 'browserSkipped' in value and (value['browserSkipped'] or any(
                        not isinstance(value.get(stage), dict) or value[stage].get('ok') is not True or value[stage].get('errorCount') != 0
                        for stage in ['lint', 'runtime', 'layout', 'motion', 'contrast'])):
                    raise ValueError('HyperFrames check skipped the browser or contains incomplete/failed stages')
                return value
    raise ValueError('HyperFrames did not return an auditable JSON report')


def runtime():
    selected = tools('MOTION')
    cli = executable('hyperframes', os.environ.get('ORCA_EASEL_HYPERFRAMES_CLI'))
    if not cli:
        candidate = Path.home() / '.npm-global/lib/node_modules/hyperframes/bin/hyperframes.mjs'
        cli = str(candidate) if candidate.is_file() else None
    node = executable('node', os.environ.get('ORCA_EASEL_HYPERFRAMES_NODE'))
    if not cli or not node:
        raise ValueError('Install HyperFrames and Node 22+ on the execution host; no automatic npm installation')
    entry, node_path = Path(cli).resolve(strict=True), Path(node).resolve(strict=True)
    if entry.suffix not in {'.mjs', '.js'}:
        raise ValueError('Configure ORCA_EASEL_HYPERFRAMES_CLI with the installed JavaScript entrypoint')
    selected.update(cli={'path': str(entry), 'sha256': digest(entry)}, node={'path': str(node_path), 'sha256': digest(node_path)})
    env = dict(os.environ, HF_NO_BROWSER='1', HYPERFRAMES_FFMPEG_PATH=selected['ffmpeg']['path'],
               HYPERFRAMES_FFPROBE_PATH=selected['ffprobe']['path'])
    configured_browser = os.environ.get('ORCA_EASEL_HYPERFRAMES_BROWSER')
    if configured_browser:
        env['HYPERFRAMES_BROWSER_PATH'] = str(Path(configured_browser).resolve(strict=True))
    args = [str(node_path), str(entry)]
    version = run([*args, '--version'], env, 30).strip()
    browser = Path(run([*args, 'browser', 'path'], env, 30).strip()).resolve(strict=True)
    if not browser.is_file():
        raise ValueError('HyperFrames needs an installed headless browser')
    env['HYPERFRAMES_BROWSER_PATH'] = str(browser)
    selected['browser'] = {'path': str(browser), 'sha256': digest(browser)}
    return args, env, selected, version


def execute(paths, request):
    source, destination, files, hashes, fps, quality = prepare(paths, request, 'hyperframes', 'index.html')
    args, env, selected, version = runtime()
    destination.parent.mkdir(parents=True, exist_ok=True)
    inside(paths.workspace, destination.parent, existing=True)
    commands, audits = [], {}
    with tempfile.TemporaryDirectory(prefix='.motion-', dir=destination.parent) as temporary:
        project, staged = Path(temporary) / 'project', Path(temporary) / destination.name
        copy_source(paths, source, files, hashes, project)
        for command in ['lint', 'check']:
            actual = [*args, command, str(project), '--json']
            if command == 'check':
                actual.extend(['--samples', '15'])
            commands.append(actual)
            audits[command] = report(run(actual, env, 180))
        actual = [*args, 'render', str(project), '--output', str(staged), '--fps', str(fps),
                  '--quality', quality, '--workers', '1', '--strict']
        commands.append(actual)
        diagnostics = run(actual, env, 1200)[-4000:]
        raw = json.loads(run([selected['ffprobe']['path'], '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(staged)], env, 30))
        video = next((stream for stream in raw.get('streams', []) if stream.get('codec_type') == 'video'), None)
        duration = float(raw.get('format', {}).get('duration', 0))
        if not video or not staged.is_file() or not staged.stat().st_size or not math.isfinite(duration) or duration <= 0:
            raise ValueError('HyperFrames returned no valid video')
        if any(digest(file) != hashes[str(file.relative_to(paths.workspace))] for file in files):
            raise ValueError('Motion source changed during rendering')
        if any(digest(Path(tool['path'])) != tool['sha256'] for tool in selected.values()):
            raise ValueError('Selected motion runtime changed during rendering')
        publish([staged], [destination])
    return {'kind': 'motion_video', 'status': 'passed', 'rendererVersion': version, 'inputHashes': hashes,
            'runtimeTools': selected, 'executedCommands': commands, 'audits': audits, 'diagnostics': diagnostics,
            'outputInfo': {'width': video['width'], 'height': video['height'], 'durationSeconds': duration,
                           'hasAudio': any(stream.get('codec_type') == 'audio' for stream in raw['streams'])},
            'artifacts': [{'path': destination.relative_to(paths.workspace).as_posix(), 'bytes': destination.stat().st_size,
                           'sha256': 'sha256:' + digest(destination), 'mediaType': 'video/mp4'}]}
