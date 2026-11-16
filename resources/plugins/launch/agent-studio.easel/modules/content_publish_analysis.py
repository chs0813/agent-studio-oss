"""Original publish analysis with explicit sources, source coverage and time interpretation."""
import contextlib
import hashlib
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import runpy
import tempfile
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from content_export_files import publish
from content_paths import component, digest, inside
from tracking_inputs import count, output_file

VENDOR = Path(__file__).with_name('vendor')
SCRIPT = 'skills/skill-publish-analytics/scripts/analyze.py'
MODES = {'time', 'tags', 'types', 'growth', 'all'}
METRICS = ('views', 'likes', 'comments', 'shares')


def source_file(paths, request, key, current, legacy, optional=False):
    if key in request:
        return paths.workspace_file(request[key])
    current = inside(paths.workspace, paths.workspace / current)
    legacy = inside(paths.workspace, paths.workspace / legacy)
    selected = current if current.exists() else legacy
    if optional and not selected.exists():
        return None
    return paths.workspace_file(selected.relative_to(paths.workspace).as_posix())


def load(path, key):
    if not path.is_file() or path.suffix.lower() != '.json' or path.stat().st_size > 5 * 1024 * 1024:
        raise ValueError('Use a supported workspace JSON dataset, at most 5 MB')
    raw = path.read_bytes()
    data = json.loads(raw)
    json.dumps(data, allow_nan=False)
    rows = data.get(key) if isinstance(data, dict) else None
    if not isinstance(rows, list) or len(rows) > 10000 or any(not isinstance(row, dict) for row in rows):
        raise ValueError('Provide a bounded original ' + key + ' array')
    return raw, data, rows


def validate_events(rows):
    for row in rows:
        identifier = row.get('id')
        if identifier is not None and not (isinstance(identifier, str) or
                isinstance(identifier, int) and not isinstance(identifier, bool) and 0 < identifier <= 9007199254740991):
            raise ValueError('Original event ID must remain a string or positive safe integer')
        for name in ('title', 'profile', 'platform', 'type', 'published_at'):
            if name in row and row[name] is not None and not isinstance(row[name], str):
                raise ValueError('Original event text fields must be strings')
        if row.get('platform') is None and 'platform' in row:
            raise ValueError('Omit unknown platform rather than mixing null with platform names')
        tags = row.get('tags', [])
        if not isinstance(tags, list) or len(tags) > 100 or any(not isinstance(t, str) or len(t) > 512 for t in tags):
            raise ValueError('Use a bounded original tag array')
        metrics = row.get('initial_metrics', {})
        if not isinstance(metrics, dict):
            raise ValueError('Original initial_metrics must be an object')
        for name in METRICS:
            if metrics.get(name) is not None:
                count(metrics[name])


def execute(paths, request):
    mode = request.get('mode')
    if request.get('operation') != 'publish-analysis.run' or mode not in MODES:
        raise ValueError('Choose time, tags, types, growth or original all (A+B+C)')
    if set(request) - {'operation', 'mode', 'inputPath', 'followerPath', 'profile', 'timeZone', 'outputPath', 'sourceDescription'}:
        raise ValueError('Unexpected publish analysis parameter')
    description = request.get('sourceDescription')
    if not isinstance(description, str) or not description.strip() or len(description) > 2000:
        raise ValueError('Provide a non-empty source description')
    profile = request.get('profile')
    if 'profile' in request and component(profile) != profile:
        raise ValueError('Use a canonical profile name')
    if 'followerPath' in request and mode != 'growth':
        raise ValueError('followerPath applies only to original growth mode')
    zone_name = request.get('timeZone')
    zone = None
    if 'timeZone' in request:
        if not isinstance(zone_name, str) or not zone_name or len(zone_name) > 100:
            raise ValueError('Provide a valid timeZone')
        try:
            zone = timezone.utc if zone_name == 'UTC' else ZoneInfo(zone_name)
        except (ZoneInfoNotFoundError, ValueError) as error:
            raise ValueError('timeZone unavailable in selected host Python') from error
    output = output_file(paths, request.get('outputPath'))
    source = source_file(paths, request, 'inputPath', 'outputs/_analytics/publish-log.json', 'outputs/publish-log.json')
    raw, data, rows = load(source, 'entries')
    validate_events(rows)
    entries = [row for row in rows if row.get('profile') == profile] if profile else rows
    follower = source_file(paths, request, 'followerPath', 'outputs/_analytics/follower-log.json',
                           'outputs/follower-log.json', optional=True) if mode == 'growth' else None
    follower_raw, follower_data, snaps = load(follower, 'snapshots') if follower else (None, None, [])
    for snap in snaps:
        if snap.get('followers') is not None:
            count(snap['followers'])
        for name in ('recorded_at', 'platform', 'profile'):
            if snap.get(name) is not None and not isinstance(snap[name], str):
                raise ValueError('Original snapshot identity and date must be text')
    if mode == 'growth':
        for entry in entries:
            accounts = {s.get('profile') for s in snaps if s.get('platform') == entry.get('platform')}
            if not entry.get('profile') and len(accounts) > 1:
                raise ValueError('Growth requires event profile when platform contains multiple accounts')
    original = runpy.run_path(str(VENDOR / SCRIPT))
    main = original['main']
    namespace = main.__globals__
    parse_date = namespace['_parse_dt']

    def written_aware(value):
        # The original parser now gives naive input its own +08:00 zone, so read the
        # zone the user actually wrote from the raw value.
        try:
            return datetime.fromisoformat(str(value)).tzinfo is not None
        except ValueError:
            return None

    values = [r.get('published_at') for r in entries]
    if mode == 'growth':
        values += [s.get('recorded_at') for s in snaps]
    awareness = {written_aware(v) for v in values if v and parse_date(v) is not None} - {None}
    if len(awareness) > 1 and zone is None:
        raise ValueError('Provide timeZone to combine aware timestamps with calendar-date snapshots')
    if zone is not None:
        def normalized(value):
            parsed = parse_date(value)
            if parsed is None:
                return None
            if written_aware(value) is False:
                # Keep the written wall-clock time and place it in the requested zone.
                parsed = parsed.replace(tzinfo=zone)
            return parsed.astimezone(timezone.utc if mode == 'growth' else zone)
        namespace['_parse_dt'] = normalized
    input_hash = hashlib.sha256(raw).hexdigest()
    follower_hash = hashlib.sha256(follower_raw).hexdigest() if follower_raw is not None else None
    limitations = []
    if mode != 'growth' and any(any(row.get('initial_metrics', {}).get(k) is None for k in METRICS) for row in entries):
        limitations.append('Original proxy score gives missing metrics zero contribution; this is not an observed zero. Read metric_coverage before interpreting rankings.')
    if any(parse_date(row.get('published_at')) is None for row in entries):
        limitations.append('Original time/growth analysis omits events without parseable published_at.')
    if mode == 'growth' and follower is None:
        limitations.append('Growth skipped: no follower snapshot dataset is available.')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.publish-analysis-', dir=output.parent) as folder:
        temp = Path(folder)
        events = temp / 'events.json'
        events.write_bytes(raw)
        args = ['--data', str(events)]
        if profile:
            args += ['--profile=' + profile]
        follower_copy = temp / 'followers.json'
        if follower_raw is not None:
            follower_copy.write_bytes(follower_raw)
        args += ['--follower-log', str(follower_copy), mode]
        stdout = io.StringIO()
        try:
            with contextlib.redirect_stdout(stdout):
                main(args)
        except (SystemExit, TypeError, AttributeError) as error:
            raise ValueError('Original publish analysis refused dataset: ' + str(error)) from error
        analysis = json.loads(stdout.getvalue())
        if digest(source) != input_hash or (follower and digest(follower) != follower_hash):
            raise ValueError('Source dataset changed during analysis')
        report = {'kind': 'publish_analysis_report', 'mode': mode,
                  'inputPath': source.relative_to(paths.workspace).as_posix(), 'inputSha256': 'sha256:' + input_hash,
                  'followerPath': follower.relative_to(paths.workspace).as_posix() if follower else None,
                  'followerSha256': 'sha256:' + follower_hash if follower_hash else None,
                  'profile': profile, 'timeZone': zone_name, 'requiresNetwork': False,
                  'sourceDescription': description, 'analysis': analysis, 'limitations': limitations,
                  'sourceHashes': {SCRIPT: digest(VENDOR / SCRIPT),
                                   'shared/scripts/social_stats.py': digest(VENDOR / 'shared/scripts/social_stats.py')}}
        text = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
        if len(text.encode('utf-8')) > 2 * 1024 * 1024 - 32 * 1024:
            raise ValueError('Publish analysis exceeds the shared response budget')
        staged = temp / 'report.json'
        staged.write_text(text, encoding='utf-8')
        publish([staged], [output])
    report['artifacts'] = [{'path': output.relative_to(paths.workspace).as_posix(),
                            'sha256': 'sha256:' + digest(output), 'bytes': output.stat().st_size,
                            'mediaType': 'application/json'}]
    return report
