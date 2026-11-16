"""Tracking request and storage boundaries; no independent business store."""
from datetime import date
import json
from pathlib import Path

from content_paths import component, digest, inside

OPTIONS = {'snapshot': {'date', 'followers', 'totalLikes', 'totalPosts', 'postsPath'},
           'trend': {'metric', 'since', 'until'}, 'lifecycle': {'metric', 'postTitle'},
           'export-followers': {'followerPath'}}
COUNTS = {'followers', 'total_likes', 'total_posts', 'likes', 'collects', 'comments', 'shares'}


def calendar_date(value):
    if not isinstance(value, str) or len(value) != 10 or date.fromisoformat(value).isoformat() != value:
        raise ValueError('Use an actual YYYY-MM-DD date')
    return value


def count(value):
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 9007199254740991:
        raise ValueError('Observed counts must be non-negative safe integers')


def check_counts(value):
    if isinstance(value, dict):
        for key, item in value.items():
            if key in COUNTS and item is not None:
                count(item)
            elif isinstance(item, (dict, list)):
                check_counts(item)
    elif isinstance(value, list):
        for item in value:
            check_counts(item)


def output_file(paths, name):
    if not isinstance(name, str) or not name.startswith('outputs/') or '\\' in name or ':' in name or '\0' in name:
        raise ValueError('Use a relative outputs JSON report path')
    parts = name.split('/')
    if any(p in {'', '.', '..'} for p in parts) or len(parts) < 2 or not name.endswith('.json'):
        raise ValueError('Use a relative outputs JSON report path')
    if parts[1].startswith(('.', '_')) or parts[1] == 'production-records':
        raise ValueError('Report cannot export into calendar, analytics or receipt metadata')
    path = inside(paths.workspace / 'outputs', paths.workspace / name)
    if path.exists():
        raise ValueError('Export destination already exists; choose another filename')
    return path


def validate(paths, request):
    mode = request.get('mode')
    if mode not in OPTIONS or request.get('operation') != 'tracking.run':
        raise ValueError('Choose snapshot, trend, lifecycle or export-followers')
    common = {'operation', 'mode', 'profile', 'platform', 'outputPath', 'sourceDescription'}
    if set(request) - common - OPTIONS[mode]:
        raise ValueError('Unexpected tracking parameter')
    source = request.get('sourceDescription')
    if not isinstance(source, str) or not source.strip() or len(source) > 2000:
        raise ValueError('Provide a non-empty source description')
    for name in ('profile', 'platform'):
        if name in request and component(request[name]) != request[name]:
            raise ValueError('Use a canonical profile/platform name')
    output = output_file(paths, request.get('outputPath'))
    follower = output_file(paths, request.get('followerPath')) if mode == 'export-followers' else None
    if follower == output:
        raise ValueError('Use separate report and follower export filenames')
    for name in ('date', 'since', 'until'):
        if name in request:
            calendar_date(request[name])
    if request.get('since', '') > request.get('until', '9999-12-31'):
        raise ValueError('Date range must be ascending')
    if mode == 'snapshot':
        component(request.get('platform'))
        if not any(k in request for k in ('followers', 'totalLikes', 'totalPosts', 'postsPath')):
            raise ValueError('Provide observed account counts or post snapshots')
        for name in ('followers', 'totalLikes', 'totalPosts'):
            if name in request:
                count(request[name])
    if mode == 'lifecycle':
        title = request.get('postTitle')
        if not isinstance(title, str) or not title.strip() or len(title) > 500:
            raise ValueError('Provide a post title or identifier')
    metric = request.get('metric', 'followers' if mode == 'trend' else 'likes')
    if mode in {'trend', 'lifecycle'} and metric not in (
            {'followers', 'total_likes', 'total_posts'} if mode == 'trend' else {'likes', 'collects', 'comments', 'shares'}):
        raise ValueError('Choose an original tracking metric')
    return output, follower


def inspect_snapshots(paths, roots, profile=None):
    hashes = {}
    for root in roots:
        selected = inside(paths.workspace, root / profile if profile else root)
        if not selected.exists():
            continue
        if profile is None:
            for entry in selected.iterdir():
                if entry.is_dir():
                    inside(paths.workspace, entry)
        for path in selected.rglob('*.json'):
            inside(paths.workspace, path, existing=True)
            if len(hashes) >= 10000 or path.stat().st_size > 1024 * 1024:
                raise ValueError('Snapshot collection exceeds the bounded tracking input budget')
            data = json.loads(path.read_text(encoding='utf-8'))
            if not isinstance(data, dict):
                raise ValueError('Snapshot must be an object')
            calendar_date(data.get('date'))
            component(data.get('platform'))
            check_counts(data)
            json.dumps(data, allow_nan=False)
            if not isinstance(data.get('account_metrics', {}), dict) or not isinstance(data.get('post_snapshots', []), list):
                raise ValueError('Snapshot account metrics and post snapshots have invalid shapes')
            hashes[path.relative_to(paths.workspace).as_posix()] = digest(path)
    return hashes
