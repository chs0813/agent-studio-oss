"""Original material inventory through the existing content and production owners."""
import contextlib
import io
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
import uuid

from content_export_files import publish
from content_paths import digest, inside
from material_intake_runtime import bind, image_checked, media_checked
from video_runtime import tools

ORIGINAL = Path(__file__).with_name('vendor') / 'skills/xhs-note-creator/scripts/analyze_material.py'


def execute(paths, request):
    if request.get('operation') != 'xhs.run' or request.get('mode') != 'materials' or set(request) - {
        'operation', 'mode', 'materialPaths', 'outputDirectory', 'framesPerVideo'}:
        raise ValueError('Use registered material intake inputs')
    names = request.get('materialPaths')
    if not isinstance(names, list) or not 1 <= len(names) <= 50:
        raise ValueError('Use 1-50 workspace materials, matching the existing import batch')
    samples = request.get('framesPerVideo', 6)
    if type(samples) is not int or not 0 <= samples <= 300:
        raise ValueError('Use an integer frame count from 0 to 300; zero keeps metadata only')
    sources = []
    for name in names:
        if not isinstance(name, str) or not name or Path(name).is_absolute() or '\\' in name or ':' in name or '..' in name.split('/'):
            raise ValueError('Use relative workspace material paths')
        source = paths.workspace_file(name)
        if not source.is_file():
            raise ValueError('Use existing workspace material files')
        sources.append(source)
    output = request.get('outputDirectory', 'outputs/material-intake-' + uuid.uuid4().hex)
    if not isinstance(output, str) or not output.startswith('outputs/') or '\\' in output or ':' in output or '..' in output.split('/'):
        raise ValueError('Use a new workspace outputs directory')
    candidate = paths.workspace / output
    if candidate.is_symlink():
        raise ValueError('Material output already exists; retain its inventory')
    destination = inside(paths.workspace, candidate)
    if destination.relative_to(paths.workspace).parts[0] != 'outputs':
        raise ValueError('Material output must remain in the actual outputs directory')
    if destination.exists() or destination.is_symlink():
        raise ValueError('Material output already exists; retain its inventory')
    hashes = {source.relative_to(paths.workspace).as_posix(): digest(source) for source in sources}
    original = runpy.run_path(str(ORIGINAL))
    if sum(original['classify'](source) == 'video' for source in sources) * samples > 300:
        raise ValueError('This inventory retains at most 300 total frames; split the source batch instead of losing frames')
    selected = tools() if any(original['classify'](source) in {'video', 'audio'} for source in sources) else {}
    with tempfile.TemporaryDirectory(prefix='material-intake-', dir=paths.root) as temporary:
        staging = Path(temporary)
        manifest = staging / 'materials.json'
        observed, probe = bind(original, selected, sources, [*[str(p) for p in sources], '--out', str(manifest),
                                  '--frames-dir', str(staging / 'frames'), '--frames-per-video', str(samples)])
        with contextlib.redirect_stdout(io.StringIO()):
            if original['main']() != 0:
                raise ValueError('Original material analysis failed')
        materials = json.loads(manifest.read_text(encoding='utf-8'))['materials']
        frame_files = []
        for material, source in zip(materials, sources):
            material['path'] = source.relative_to(paths.workspace).as_posix()
            kind = material['kind']
            try:
                if kind == 'image':
                    image_checked(source)
                elif kind == 'audio':
                    probe(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=width,height,codec_type',
                           '-of', 'json', str(source)])
                    media_checked(observed[str(source)], source, 'audio')
                elif kind == 'unknown':
                    raise ValueError('Unsupported material kind; content has not been analysed')
                if 'error' in material or 'note' in material:
                    raise ValueError('Original material metadata is unavailable')
                frames = [inside(staging, Path(name), existing=True) for name in material.get('frames', [])]
                if kind == 'video' and len(frames) != samples:
                    raise ValueError(f'Original video intake did not deliver all {samples} requested frames: ' +
                                     '\n'.join(observed.get('frameErrors', {}).get(str(source), []))[:600])
                for frame in frames:
                    image_checked(frame, frame=True)
                frame_files.extend(frames)
                if 'frames' in material:
                    material['frames'] = [(destination / frame.relative_to(staging)).relative_to(paths.workspace).as_posix()
                                           for frame in frames]
            except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as error:
                material['error'] = str(error)[:1000]
                material.pop('frames', None)
        if any(digest(paths.workspace / name) != sha for name, sha in hashes.items()):
            raise ValueError('Material source changed during intake')
        manifest.write_text(json.dumps({'materials': materials}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        staged = [manifest, *frame_files]
        targets = [destination / source.relative_to(staging) for source in staged]
        destination.mkdir(parents=True, exist_ok=False)
        try:
            for target in targets:
                target.parent.mkdir(parents=True, exist_ok=True)
                inside(paths.workspace, target.parent, existing=True)
            publish(staged, targets)
        except Exception:
            for folder in sorted([p for p in destination.rglob('*') if p.is_dir()], key=lambda p: len(p.parts), reverse=True) + [destination]:
                if not any(folder.iterdir()):
                    folder.rmdir()
            raise
    return {'kind': 'material_inventory', 'status': 'partial' if any('error' in m for m in materials) else 'prepared',
            'analysisStatus': 'unverified', **({'framesPerVideo': samples} if 'framesPerVideo' in request else {}), 'materials': materials,
            'outputDirectory': destination.relative_to(paths.workspace).as_posix(),
            'artifacts': [{'path': p.relative_to(paths.workspace).as_posix(), 'bytes': p.stat().st_size,
                           'sha256': 'sha256:' + digest(p), 'mediaType': 'application/json' if p.suffix == '.json' else 'image/jpeg'} for p in targets],
            'inputHashes': hashes, 'sourceHashes': {'analyze_material.py': digest(ORIGINAL),
                **{name: digest(Path(__file__).with_name(name)) for name in ['content_material_intake.py', 'material_intake_runtime.py']}},
            'runtimeTools': selected}
