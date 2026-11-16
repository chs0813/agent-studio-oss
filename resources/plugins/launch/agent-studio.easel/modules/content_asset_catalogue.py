"""Original Easel detection/search semantics using the existing workspace asset owner."""
import hashlib
import mimetypes
import re
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

from content_paths import atomic_json, digest, inside, page, read_json
from vendor import assets as original


def metadata(relative, path, name):
    detected = str(Path(relative).with_name(name))
    return {'assetType': original.detect_type(detected),
            'platform': original.detect_platform(detected),
            'date': original.detect_date(detected, path.stat().st_mtime)}


def scan(paths, index_path, data, asset_kind, persist=True):
    root = inside(paths.workspace, paths.workspace / 'outputs')
    if not root.exists() and not persist:
        return []
    if not root.is_dir():
        raise ValueError('Asset outputs directory does not exist')
    legacy_tags = read_json(inside(root, root / 'tags.json'), {})
    if not isinstance(legacy_tags, dict):
        raise ValueError('Original asset tag data is invalid; metadata was preserved')
    records = {item['path']: dict(item) for item in data['assets']}
    found, seen = [], set()
    for raw in original.iter_files(str(root)):
        path = inside(root, Path(raw), existing=True)
        if not path.is_file():
            continue
        relative = path.relative_to(paths.workspace).as_posix()
        if relative in seen:
            continue
        seen.add(relative)
        prior = records.get(relative)
        sha = 'sha256:' + digest(path)
        if prior and prior['origin'] == 'upload' and sha != prior['sha256']:
            raise ValueError('Stored asset changed since import; original metadata was preserved')
        identifier = hashlib.sha256(('output:' + relative).encode()).hexdigest()[:32]
        if not prior and any(item['id'] == identifier for item in records.values()):
            raise ValueError('Asset id conflicts with retained metadata')
        record = prior or {
            'id': identifier, 'name': path.name, 'path': relative, 'kind': asset_kind(path),
            'mediaType': mimetypes.guess_type(path.name)[0] or 'application/octet-stream',
            'archived': False, 'createdAt': datetime.fromtimestamp(
                path.stat().st_mtime, timezone.utc).isoformat(), 'origin': 'output'}
        record.update(metadata(path.relative_to(root), path, record['name']))
        tags = record.get('tags', legacy_tags.get(path.relative_to(root).as_posix(), []))
        record.update({'sha256': sha, 'byteLength': path.stat().st_size,
                       'tags': sorted(set(validate_tags(tags)))})
        records[relative] = record
        found.append(record)
    found.sort(key=lambda e: (e['date'], e['path']), reverse=True)
    # Missing entries retain their identity/history; queries expose only actual output files.
    if persist:
        atomic_json(index_path, {**data, 'assets': list(records.values())})
    return found


def validate_tags(values):
    if (not isinstance(values, list) or len(values) > 50
            or any(not isinstance(v, str) or not v.strip() or len(v) > 160 or ',' in v for v in values)):
        raise ValueError('Tags must contain up to 50 nonempty strings (160 characters each)')
    return [v.strip() for v in values]


def filtered(paths, records, request):
    date = request.get('date')
    if date and date not in ('today', 'this-week', 'this-month'):
        if not isinstance(date, str) or not re.fullmatch(r'20\d{2}-\d{2}(-\d{2})?', date):
            raise ValueError('Invalid asset date filter')
        datetime.strptime(date, '%Y-%m-%d' if len(date) == 10 else '%Y-%m')
    for field in ('since', 'until'):
        bound = request.get(field)
        if bound is not None:
            if not isinstance(bound, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', bound):
                raise ValueError('Invalid asset date range')
            datetime.strptime(bound, '%Y-%m-%d')
    platform, asset_type, query = (request.get(k) for k in ('platform', 'assetType', 'query'))
    if platform and platform not in original.PLATFORMS + ['unknown']:
        raise ValueError('Invalid asset platform')
    if asset_type and asset_type not in set(original.EXT_TYPE.values()) | {v for _, v in original.TYPE_HINTS}:
        raise ValueError('Invalid asset type')
    if query is not None and (not isinstance(query, str) or len(query) > 1600):
        raise ValueError('Invalid asset search text')
    tags = validate_tags(request.get('tags', []))
    entries = [{**e, 'type': e['assetType']} for e in records
               if e['archived'] == request.get('archived', False)]
    selected = original.filter_entries(entries, SimpleNamespace(
        root=str(paths.workspace), platform=platform, type=asset_type,
        date=date, since=request.get('since'), until=request.get('until'),
        query=query, tag=','.join(tags)))
    return [{k: v for k, v in e.items() if k != 'type'} for e in selected]


def report(records):
    types, platforms, dates = {}, {}, {}
    for item in records:
        category, platform, date = item['assetType'], item['platform'], item['date']
        types[category] = types.get(category, 0) + 1
        group = platforms.setdefault(platform, {'count': 0, 'latest': date})
        group['count'] += 1
        group['latest'] = max(group['latest'], date)
        dates[date] = dates.get(date, 0) + 1
    return {'kind': 'asset_report', 'total': len(records),
            'byteLength': sum(e['byteLength'] for e in records),
            'types': types, 'platforms': platforms,
            'dates': {d: dates[d] for d in sorted(dates, reverse=True)[:14]}}


def execute(paths, request, index_path, data, asset_kind):
    operation = request['operation']
    if operation == 'assets.tag':
        add, remove = (validate_tags(request.get(k, [])) for k in ('add', 'remove'))
        item = next((e for e in data['assets'] if e['id'] == request.get('id')), None)
        if not item:
            raise ValueError('Scan or import the asset before tagging it')
        path = paths.workspace_file(item['path'])
        if 'sha256:' + digest(path) != item['sha256']:
            raise ValueError('Asset bytes changed; metadata was preserved')
        item['tags'] = sorted((set(item.get('tags', [])) | set(add)) - set(remove))
        atomic_json(index_path, data)
        return {'kind': 'asset', 'entry': item}
    if operation == 'assets.scan' or any('assetType' not in e for e in data['assets']) or not data['assets']:
        records = scan(paths, index_path, data, asset_kind, persist=operation == 'assets.scan')
    else:
        records = []
        root = inside(paths.workspace, paths.workspace / 'outputs')
        for item in data['assets']:
            path = inside(root, paths.workspace / item['path'])
            if path.is_file():
                records.append(item)
    records.sort(key=lambda e: (e['date'], e['path']), reverse=True)
    records = filtered(paths, records, request)
    if operation == 'assets.report':
        return report(records)
    selection = read_json(paths.selection, {}).get('assets', [])
    return {'kind': 'assets', 'selected': selection,
            **page(records, request.get('offset', 0))}
