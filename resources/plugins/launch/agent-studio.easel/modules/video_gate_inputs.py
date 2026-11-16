"""Workspace and geometry boundaries before invoking pristine video gate logic."""
import json
import math
from pathlib import Path

from content_paths import inside


def number(value, minimum=0, maximum=None):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError('Gate values must be finite numbers')
    if (minimum is not None and value < minimum) or (maximum is not None and value > maximum):
        raise ValueError('Gate value is outside its valid range')


def file(paths, value, existing=True):
    if not isinstance(value, str) or not value or len(value) > 4096 or Path(value).is_absolute():
        raise ValueError('Gate inputs must be workspace-relative paths')
    target = inside(paths.workspace, paths.workspace / value, existing=existing)
    if target.exists() and not target.is_file():
        raise ValueError('Gate input must be a regular file')
    return target


def image_file(paths, value):
    from PIL import Image
    target = file(paths, value)
    with Image.open(target) as image:
        if image.width * image.height > 25_000_000:
            raise ValueError('Gate frame exceeds 25 megapixels')
        image.verify()
    return target


def prepare(paths, request):
    if request.get('operation') != 'videogates.run' or set(request) - {
            'operation', 'outputPath', 'audioPath', 'manifestPath', 'projectPath', 'frames', 'designApproval',
            'timelinePath', 'layoutPath', 'duplicationPath', 'referencePath', 'matchPath',
            'clipsPath', 'matchSheet', 'transitionPairs', 'transitionThreshold', 'frameRecordId', 'frameChecksPath', 'audioSync'}:
        raise ValueError('Unknown video gate operation or field')
    if 'designApproval' in request:
        source = request['designApproval']
        if (not isinstance(source, dict) or set(source) != {'workflowRunId', 'nodeId'}
                or any(not isinstance(v, str) or not v.strip() or len(v) > 200 for v in source.values())
                or 'manifestPath' not in request):
            raise ValueError('Design approval requires a manifest and an original workflow task address')
    if 'transitionThreshold' in request:
        number(request['transitionThreshold'], None)
        if not request.get('transitionPairs'):
            raise ValueError('Transition threshold requires actual transition pairs')
    from video_gate_record_frames import expand
    request, record_authority, missing_frames = expand(paths, request, file)
    destination = file(paths, request.get('outputPath'), existing=False)
    if Path(request['outputPath']).parts[:1] != ('outputs',) or destination.suffix != '.json':
        raise ValueError('Gate report must be a new outputs JSON file')
    if destination.exists() or destination.is_symlink():
        raise ValueError('Gate report already exists')
    authority = record_authority
    manifest = None
    project = paths.workspace
    if 'manifestPath' in request:
        manifest = file(paths, request['manifestPath'])
        if manifest.stat().st_size > 1024 * 1024:
            raise ValueError('Gate manifest exceeds 1 MiB')
        authority.append(manifest)
        project_value = request.get('projectPath', manifest.parent.relative_to(paths.workspace).as_posix())
        if not isinstance(project_value, str) or Path(project_value).is_absolute():
            raise ValueError('Gate project must be workspace-relative')
        project = inside(paths.workspace, paths.workspace / project_value, existing=True)
        if not project.is_dir():
            raise ValueError('Gate project must be a directory')
        data = json.loads(manifest.read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            raise ValueError('Gate manifest must be an object')
        for key in ['materials', 'animations', 'transitions', 'sfx']:
            if key in data and (not isinstance(data[key], list) or len(data[key]) > 100):
                raise ValueError('Gate manifest lists must contain at most 100 items')
        references = [data['source']] if data.get('source') else []
        for item in data.get('sfx', []):
            if not isinstance(item, dict):
                raise ValueError('Gate sound effects must be objects')
            if item.get('file'):
                references.append(item['file'])
            for key in ['at', 'volume']:
                if key in item:
                    number(item[key])
        for value in references:
            if not isinstance(value, str) or Path(value).is_absolute():
                raise ValueError('Gate asset must be project-relative')
            asset = inside(paths.workspace, project / value)
            if asset.exists():
                if not asset.is_file():
                    raise ValueError('Gate assets must be regular files')
                authority.append(asset)
    elif 'projectPath' in request:
        raise ValueError('A gate project requires a manifest')
    audio = file(paths, request['audioPath']) if 'audioPath' in request else None
    if audio:
        authority.append(audio)
    frames = request.get('frames', [])
    if not isinstance(frames, list) or len(frames) > 100 or 'frames' in request and not frames and not missing_frames:
        raise ValueError('Provide frames within the existing 100-assertion report budget')
    prepared_frames = []
    count = len(missing_frames)
    for frame in frames:
        from PIL import Image
        if not isinstance(frame, dict) or set(frame) != {'imagePath', 'checks'}:
            raise ValueError('Frame requires imagePath and checks')
        image = image_file(paths, frame['imagePath'])
        authority.append(image)
        prepared_frames.append((frame, image))
        with Image.open(image) as decoded:
            width, height = decoded.size
            if width * height > 25_000_000:
                raise ValueError('Gate frame exceeds 25 megapixels')
            decoded.verify()
        checks = frame['checks']
        if not isinstance(checks, list) or not checks:
            raise ValueError('Provide actual frame assertions; human review is not an automatic pass')
        count += len(checks)
        if count > 100:
            raise ValueError('At most 100 frame assertions per report')
        for check in checks:
            if not isinstance(check, dict) or set(check) - {'name', 'region', 'type', 'min', 'max', 'target', 'dist'}:
                raise ValueError('Unknown frame assertion field')
            if not isinstance(check.get('name'), str) or not 1 <= len(check['name']) <= 160:
                raise ValueError('Frame assertion needs a bounded name')
            region = check.get('region')
            if not isinstance(region, list) or len(region) != 4 or any(type(v) is not int for v in region):
                raise ValueError('Frame region requires four integer coordinates')
            x1, y1, x2, y2 = region
            if not (0 <= x1 < x2 <= width and 0 <= y1 < y2 <= height):
                raise ValueError('Frame region is outside the decoded image')
            number(check.get('min'))
            if check.get('type') == 'color':
                target = check.get('target')
                if not isinstance(target, list) or len(target) != 3:
                    raise ValueError('Color assertion needs an RGB target')
                for value in target:
                    number(value, 0, 255)
                number(check.get('dist', 80), 0)
                number(check.get('max', 10 ** 9), check['min'])
            elif check.get('type') not in {'variance', 'bright'} or set(check) & {'max', 'target', 'dist'}:
                raise ValueError('Unknown frame assertion type or color-only fields')
    from video_gate_declarations import prepare as declarations
    extra, extra_authority = declarations(paths, request)
    if 'audioSync' in request:
        from video_gate_sync import prepare as sync
        extra['audioSync'], sync_authority = sync(paths, request['audioSync'])
        extra_authority.extend(sync_authority)
    if missing_frames:
        extra['frameConfigFailures'] = missing_frames
    authority.extend(extra_authority)
    if not (manifest or audio or frames or extra):
        raise ValueError('Select at least one actual video quality gate')
    if destination in authority:
        raise ValueError('Gate report may not replace an input')
    return destination, authority, manifest, project, audio, prepared_frames, extra
