"""Original SDK resources use a replaceable Remotion host renderer and shared exports."""
import json
import math
import os
from pathlib import Path
import re
import tempfile

from content_export_files import publish
from content_motion import run
from content_paths import digest, inside
from media_tool_selection import executable
from motion_inputs import prepare, copy_source
from remotion_stock_fonts import prepare as stock_fonts
from video_runtime import tools

DRIVER = Path(__file__).with_name('remotion_renderer.cjs')


def runtime():
    root = Path(os.environ.get('ORCA_EASEL_REMOTION_ROOT', Path.home() / '.cache/agent-studio-media/remotion')).resolve(strict=True)
    node = executable('node', os.environ.get('ORCA_EASEL_REMOTION_NODE'))
    if not node or not (root / 'node_modules/@remotion/renderer/package.json').is_file():
        raise ValueError('Restore the original SDK Remotion dependencies in the configured host runtime')
    configured = os.environ.get('ORCA_EASEL_REMOTION_BROWSER')
    candidates = ([configured] if configured else []) + [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        str(Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'),
        str(Path(os.environ.get('LOCALAPPDATA', 'C:/Users/Default/AppData/Local')) / 'Google/Chrome/Application/chrome.exe'),
        executable('google-chrome'), executable('chromium'), executable('chromium-browser')]
    if configured and not Path(configured).is_file():
        raise ValueError('Configured Remotion browser is missing; no fallback was used')
    browser = next((Path(value).resolve(strict=True) for value in candidates if value and Path(value).is_file()), None)
    if not browser:
        raise ValueError('Remotion requires an installed host Chrome/Chromium browser')
    selected = tools('MOTION')
    for key, file in {'node': Path(node).resolve(strict=True), 'browser': browser, 'driver': DRIVER,
                      'runtimeLock': root / 'package-lock.json'}.items():
        if not file.is_file():
            raise ValueError('Required pinned Remotion runtime file is missing')
        selected[key] = {'path': str(file), 'sha256': digest(file)}
    return root, selected


def execute(paths, request):
    entry = request.get('entryPoint', 'src/index.tsx')
    source, destination, files, hashes, fps, quality = prepare(paths, request, 'remotion', entry)
    composition = request.get('compositionId')
    if not isinstance(composition, str) or not re.fullmatch(r'[a-zA-Z0-9-]{1,120}', composition):
        raise ValueError('Provide a real Remotion compositionId')
    preview = destination.with_name(destination.stem + '.preview.png')
    if preview.exists() or preview.is_symlink():
        raise ValueError('Remotion preview output already exists')
    runtime_root, selected = runtime()
    destination.parent.mkdir(parents=True, exist_ok=True)
    inside(paths.workspace, destination.parent, existing=True)
    with tempfile.TemporaryDirectory(prefix='.motion-', dir=destination.parent) as temporary:
        root = Path(temporary)
        project, staged, still = root / 'project', root / destination.name, root / preview.name
        copy_source(paths, source, files, hashes, project)
        compatibility, font_assets = stock_fonts(project, source, files, paths.workspace)
        selected.update(font_assets)
        job = {'project': str(project), 'entryPoint': Path(entry).as_posix(), 'compositionId': composition,
               'fps': fps, 'quality': quality, 'runtimeRoot': str(runtime_root), 'browser': selected['browser']['path'],
               'output': str(staged), 'preview': str(still)}
        job_file = root / 'job.json'
        job_file.write_text(json.dumps(job, ensure_ascii=False))
        command = [selected['node']['path'], str(DRIVER), str(job_file)]
        raw_report = run(command, dict(os.environ), 1200, label='Remotion')
        report = json.loads(raw_report)
        raw = json.loads(run([selected['ffprobe']['path'], '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(staged)], dict(os.environ), 30))
        video = next((stream for stream in raw.get('streams', []) if stream.get('codec_type') == 'video'), None)
        # The video stream carries the composition length; a muxed AAC track adds
        # encoder padding that can stretch the container past one frame.
        duration = float((video or {}).get('duration') or raw.get('format', {}).get('duration', 0))
        expected = report['audits']['composition']
        if (not video or not staged.is_file() or not still.is_file() or not staged.stat().st_size
                or not math.isfinite(duration) or duration <= 0
                or (video['width'], video['height']) != (expected['width'], expected['height'])
                or abs(duration - expected['durationInFrames'] / expected['fps']) > 1 / expected['fps']):
            raise ValueError('Remotion output does not match its actual composition')
        from PIL import Image
        with Image.open(still) as image:
            image.load()
            if image.format != 'PNG' or image.size != (expected['width'], expected['height']):
                raise ValueError('Remotion preview does not match its actual composition')
        if any(digest(file) != hashes[str(file.relative_to(paths.workspace))] for file in files):
            raise ValueError('Remotion source changed during rendering')
        if any(digest(Path(tool['path'])) != tool['sha256'] for tool in selected.values()):
            raise ValueError('Selected Remotion runtime changed during rendering')
        publish([staged, still], [destination, preview])
    return {'kind': 'motion_video', 'renderer': 'remotion', 'status': 'passed', 'rendererVersion': report['version'],
            'inputHashes': hashes, 'runtimeTools': selected, 'executedCommands': [command],
            'audits': report['audits'], 'compatibility': compatibility, 'diagnostics': '',
            'outputInfo': {'width': video['width'], 'height': video['height'], 'durationSeconds': duration,
                           'hasAudio': any(stream.get('codec_type') == 'audio' for stream in raw['streams'])},
            'artifacts': [{'path': file.relative_to(paths.workspace).as_posix(), 'bytes': file.stat().st_size,
                           'sha256': 'sha256:' + digest(file), 'mediaType': media_type}
                          for file, media_type in [(destination, 'video/mp4'), (preview, 'image/png')]]}


def frames(paths, request):
    entry = request.get('entryPoint', 'src/index.tsx')
    source, destination, files, hashes, _fps, _quality = prepare(paths, request, 'remotion', entry)
    composition = request.get('compositionId')
    if not isinstance(composition, str) or not re.fullmatch(r'[a-zA-Z0-9-]{1,120}', composition):
        raise ValueError('Provide a real Remotion compositionId')
    requested, cuts, span = request.get('frames', []), request.get('cuts', []), request.get('span', 4)
    if (not isinstance(requested, list) or not isinstance(cuts, list) or not (requested or cuts)
            or type(span) is not int or abs(span) > 9007199254740991
            or any(type(frame) is not int or frame < 0 or frame > 9007199254740991 for frame in requested + cuts)
            or any(cut < abs(span) for cut in cuts)):
        raise ValueError('Use exact nonnegative integer frames and valid cut ± span indices')
    indices = list(dict.fromkeys(requested + [frame for cut in cuts for frame in [cut - span, cut + span]]))
    destinations = {frame: destination.with_name(f'{destination.stem}.f{frame:06d}.png') for frame in indices}
    if any(file.exists() or file.is_symlink() for file in destinations.values()):
        raise ValueError('A requested frame output already exists')
    runtime_root, selected = runtime()
    destination.parent.mkdir(parents=True, exist_ok=True)
    inside(paths.workspace, destination.parent, existing=True)
    with tempfile.TemporaryDirectory(prefix='.motion-', dir=destination.parent) as temporary:
        root = Path(temporary)
        project = root / 'project'
        copy_source(paths, source, files, hashes, project)
        compatibility, font_assets = stock_fonts(project, source, files, paths.workspace)
        selected.update(font_assets)
        staged = {frame: root / file.name for frame, file in destinations.items()}
        job = {'project': str(project), 'entryPoint': Path(entry).as_posix(), 'compositionId': composition,
               'runtimeRoot': str(runtime_root), 'browser': selected['browser']['path'],
               'frames': [{'frame': frame, 'output': str(file)} for frame, file in staged.items()]}
        job_file = root / 'job.json'
        job_file.write_text(json.dumps(job, ensure_ascii=False))
        command = [selected['node']['path'], str(DRIVER), str(job_file)]
        report = json.loads(run(command, dict(os.environ), 1200, label='Remotion exact frames'))
        expected = report['audits']['composition']
        if report['audits']['renderedFrames'] != indices or report['audits']['browserErrors']:
            raise ValueError('Remotion did not render the requested exact frames')
        from PIL import Image
        for file in staged.values():
            with Image.open(file) as image:
                image.load()
                if image.format != 'PNG' or image.size != (expected['width'], expected['height']):
                    raise ValueError('Remotion frame does not match its actual composition')
        if any(digest(file) != hashes[str(file.relative_to(paths.workspace))] for file in files):
            raise ValueError('Remotion source changed during exact frame rendering')
        if any(digest(Path(tool['path'])) != tool['sha256'] for tool in selected.values()):
            raise ValueError('Selected Remotion runtime changed during exact frame rendering')
        relative = {frame: file.relative_to(paths.workspace).as_posix() for frame, file in destinations.items()}
        pairs = [{'cut': cut, 'span': span, 'frames': [cut - span, cut + span],
                  'images': [relative[cut - span], relative[cut + span]]} for cut in cuts]
        value = {'kind': 'motion_frames', 'renderer': 'remotion', 'status': 'passed', 'rendererVersion': report['version'],
                 'inputHashes': hashes, 'runtimeTools': selected, 'executedCommands': [command],
                 'audits': report['audits'], 'compatibility': compatibility,
                 'frames': [{'frame': frame, 'imagePath': relative[frame]} for frame in indices],
                 'cutPairs': pairs, 'transitionPairs': [pair['images'] for pair in pairs]}
        manifest = root / destination.name
        manifest.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
        publish([manifest, *staged.values()], [destination, *destinations.values()])
    value['artifacts'] = [{'path': file.relative_to(paths.workspace).as_posix(), 'bytes': file.stat().st_size,
                           'sha256': 'sha256:' + digest(file), 'mediaType': media_type}
                          for file, media_type in [(destination, 'application/json'), *[(file, 'image/png') for file in destinations.values()]]]
    return value
