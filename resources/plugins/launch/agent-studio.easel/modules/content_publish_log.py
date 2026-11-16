"""Original record/query/stat against the existing current or legacy dataset."""
import contextlib
import io
import json
from pathlib import Path
import runpy

from content_paths import atomic_json, digest, inside
from content_publish_analysis import load, validate_events

SCRIPT = Path(__file__).with_name('vendor') / 'skills/skill-publish-log/scripts/log.py'


def execute(paths, request):
    action = request['operation'].removeprefix('publish-log.')
    if action not in {'record', 'query', 'stat'}:
        raise ValueError('Choose an original publish log operation')
    current = inside(paths.workspace, paths.workspace / 'outputs/_analytics/publish-log.json')
    legacy = inside(paths.workspace, paths.workspace / 'outputs/publish-log.json')
    dataset = current if current.exists() or not legacy.exists() else legacy
    data = load(dataset, 'entries')[1] if dataset.exists() else {'version': '1.0', 'entries': []}
    validate_events(data['entries'])
    identifiers = [entry.get('id') for entry in data['entries']]
    present_ids = [i for i in identifiers if i is not None]
    if len(set(present_ids)) != len(present_ids):
        raise ValueError('Duplicate original publish IDs; original data preserved')
    args = ['--data', str(dataset), action]
    text_fields = {'platform', 'profile', 'since', 'until', 'keyword'} if action != 'record' else {
        'platform', 'title', 'url', 'type', 'published_at', 'skill_source', 'profile', 'persona_verdict', 'tags', 'notes'}
    for field in text_fields:
        if field not in request:
            continue
        value = request[field]
        if not isinstance(value, str) or len(value) > 16000:
            raise ValueError('Publish log fields must be bounded strings')
        if field in {'since', 'until', 'published_at'}:
            from datetime import datetime
            parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
            if field == 'until' and len(value) == 10:
                value = parsed.replace(hour=23, minute=59, second=59, microsecond=999999).isoformat()
        if field == 'persona_verdict' and not value:
            continue
        args.append('--' + field.replace('_', '-') + '=' + value)
    if action == 'record':
        if any(not isinstance(i, int) or isinstance(i, bool) or i <= 0 for i in identifiers):
            raise ValueError('Recording preserves original positive numeric IDs; legacy string IDs remain readable')
        if identifiers and max(identifiers) >= 9007199254740991:
            raise ValueError('Next original ID exceeds the shared safe integer range; history preserved')
        if any(not isinstance(request.get(f), str) or not request[f].strip() for f in ['platform', 'title', 'sourceDescription']):
            raise ValueError('Record only an existing published event with platform, title and explicit evidence source')
        if len(request['sourceDescription']) > 16000 or request.get('persona_verdict', '') not in {'', 'pass', 'warn'}:
            raise ValueError('Use a bounded evidence source and original persona verdict')
        for field in ['views', 'likes', 'comments', 'shares', 'persona_score']:
            if field in request:
                number = request[field]
                if not isinstance(number, int) or isinstance(number, bool) or not 0 <= number <= 9007199254740991:
                    raise ValueError('Original metric counts must be non-negative safe integers')
                args.extend(['--' + field.replace('_', '-'), str(number)])
    else:
        if 'latest' in request and not isinstance(request['latest'], bool):
            raise ValueError('Latest must be boolean')
        option = 'limit' if action == 'query' else 'min_n'
        number = request.get(option, 100 if action == 'query' else 10)
        if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= 1000:
            raise ValueError('Use an original query/stat bound from 1–1000')
        args.extend(['--' + option.replace('_', '-'), str(number)])
        if action == 'query' and request.get('latest'):
            if request['latest'] is not True:
                raise ValueError('Latest must be boolean')
            args.append('--latest')
        if action == 'stat':
            group = request.get('by', 'platform')
            if group not in {'platform', 'type', 'month'}:
                raise ValueError('Use an original statistics grouping')
            args.extend(['--by', group])
    original = runpy.run_path(str(SCRIPT))
    main = original['main']
    main.__globals__['load'] = lambda path: data

    def write(path, value):
        validate_events(value['entries'])
        value['entries'][-1]['source_description'] = request['sourceDescription']
        if len(value['entries']) > 10000 or len(json.dumps(value, ensure_ascii=False, allow_nan=False).encode('utf-8')) > 5 * 1024 * 1024:
            raise ValueError('Publish history exceeds the existing bounded dataset; original data preserved')
        atomic_json(dataset, value)
    main.__globals__['atomic_write'] = write
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        main(args)
    result = json.loads(output.getvalue())
    if action == 'record':
        result['entry']['source_description'] = request['sourceDescription']
    return {'kind': 'publish_log', 'operation': request['operation'],
            'datasetPath': dataset.relative_to(paths.workspace).as_posix(),
            'datasetSha256': 'sha256:' + digest(dataset) if dataset.exists() else None, 'result': result}
