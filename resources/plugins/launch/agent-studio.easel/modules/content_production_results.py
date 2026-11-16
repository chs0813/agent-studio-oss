"""Completed domain results, persisted in the owning workspace; no execution scheduler."""
import json
import re
import uuid
from datetime import datetime, timezone

from content_paths import inside, page, publish_text

ID = re.compile(r'^[a-f0-9]{32}$')
OPERATIONS = {'videogates.run', 'motion.render', 'motion.frames', 'clipify.run', 'shortvideo.run', 'image.generate', 'image.remove-bg', 'aivideo.generate', 'script.run', 'batch.run', 'xhs.run', 'tts.run', 'music.run', 'attribution.run', 'tracking.run', 'publish-analysis.run'}


def directory(paths):
    return inside(paths.workspace, paths.workspace / 'outputs' / 'production-records')


def record(paths, request, value):
    record_id = uuid.uuid4().hex
    target = inside(paths.workspace, directory(paths) / (record_id + '.json'))
    value['recordPath'] = target.relative_to(paths.workspace).as_posix()
    result = {'id': record_id, 'operation': request['operation'],
              'createdAt': datetime.now(timezone.utc).isoformat(),
              'title': str(request.get('topic') or request.get('prompt') or request['operation'])[:160],
              'value': value}
    publish_text(target, json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    return value


def read(paths, record_id):
    if not isinstance(record_id, str) or not ID.fullmatch(record_id):
        raise ValueError('Invalid production record id')
    target = inside(paths.workspace, directory(paths) / (record_id + '.json'), existing=True)
    if not target.is_file() or target.stat().st_size > 4 * 1024 * 1024:
        raise ValueError('Production receipt is not a bounded file')
    result = json.loads(target.read_text(encoding='utf-8'))
    if result.get('id') != record_id or result.get('operation') not in OPERATIONS:
        raise ValueError('Invalid production receipt')
    return result


def execute(paths, request):
    operation = request['operation']
    if operation == 'production.get' and set(request) == {'operation', 'id'}:
        return {'kind': 'production_record', 'record': read(paths, request['id'])}
    if operation != 'production.list' or set(request) - {'operation', 'offset'}:
        raise ValueError('Unknown production records operation or field')
    root = directory(paths)
    files = sorted((p for p in root.glob('*.json') if ID.fullmatch(p.stem)),
                   key=lambda p: (p.stat().st_mtime_ns, p.name), reverse=True) if root.exists() else []
    selected = page(files, request.get('offset', 0))
    items = []
    for file in selected['items']:
        result = read(paths, file.stem)
        items.append({key: result[key] for key in ('id', 'operation', 'createdAt', 'title')})
    items.sort(key=lambda item: item['createdAt'], reverse=True)
    return {'kind': 'production_records', 'items': items,
            'total': selected['total'], 'nextOffset': selected['nextOffset']}
