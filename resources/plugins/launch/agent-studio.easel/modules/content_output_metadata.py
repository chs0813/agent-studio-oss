"""Original project display metadata for an existing asset; no scan or registry."""
import json
from pathlib import Path

from content_paths import inside

MEDIA_EXTENSIONS = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg',
                    '.mp4', '.mov', '.webm', '.m4v'}


def project_metadata(paths, asset_path):
    relative = Path(asset_path)
    if (len(relative.parts) < 2 or relative.parts[0] != 'outputs'
            or relative.parts[1].startswith(('.', '_')) or relative.parts[1] == 'analytics'):
        return None
    root = inside(paths.workspace, paths.workspace / 'outputs')
    project = inside(root, root / relative.parts[1])
    try:
        source = inside(root, project / '.easel.json')
        data = json.loads(source.read_text(encoding='utf-8'))
    except (OSError, UnicodeError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    meta = {key: data[key] for key in ('title', 'summary', 'platform', 'kind', 'status')
            if isinstance(data.get(key), str) and data[key]}
    for key in ('tags', 'deliverables'):
        values = data.get(key)
        if isinstance(values, list) and values and all(isinstance(v, str) for v in values):
            meta[key] = values
    if not meta:
        return None

    def reference(name):
        if not isinstance(name, str) or not name:
            return None
        try:
            path = inside(root, project / name)
            return path.relative_to(paths.workspace).as_posix() if path.is_file() else None
        except (OSError, ValueError):
            return None

    meta['path'] = project.relative_to(paths.workspace).as_posix()
    meta['deliverablePaths'] = [path for name in meta.get('deliverables', [])
                              if (path := reference(name))]
    cover = reference(data.get('cover'))
    if not cover:
        for name in meta.get('deliverables', []):
            if Path(name).suffix.lower() in MEDIA_EXTENSIONS:
                cover = reference(name)
                if cover:
                    break
    if cover:
        meta['cover'] = cover
    return meta


def execute(paths, request):
    if request['operation'] != 'outputs.project':
        raise ValueError('Unknown output metadata operation')
    return {'kind': 'asset_project', 'project': project_metadata(paths, request['path'])}
