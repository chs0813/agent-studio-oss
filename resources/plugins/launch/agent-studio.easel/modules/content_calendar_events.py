"""Original calendar operations bound to the existing schedule writer."""
from contextlib import contextmanager
from pathlib import Path

from vendor import calendar_ops

LUNAR = Path(__file__).with_name('vendor') / 'skills/skill-event-calendar/scripts/lunar.py'


@contextmanager
def owner(paths, read, write):
    originals = {name: getattr(calendar_ops, name) for name in ['load', 'atomic_write', '_locate_lunar', '_forward_publish_log']}
    calendar_ops.load = lambda path: read(paths, 'schedule')
    calendar_ops.atomic_write = lambda path, items: write(paths, 'schedule', items)
    calendar_ops._locate_lunar = lambda: LUNAR
    try:
        yield
    finally:
        for name, value in originals.items():
            setattr(calendar_ops, name, value)


def execute(paths, request, read, write, calendar_call, date_valid):
    operation = request['operation']
    with owner(paths, read, write):
        if operation == 'schedule.recordPublish':
            return record_publish(paths, request, read)
        elif operation == 'schedule.seedHolidays':
            year = request.get('year')
            if not isinstance(year, int) or isinstance(year, bool) or not 1900 <= year <= 2100:
                raise ValueError('Original lunar calendar supports years 1900–2100')
            result = calendar_call(calendar_ops.cmd_seed_holidays, data='', year=year)
        elif operation == 'schedule.importEvents':
            events = request.get('events')
            if not isinstance(events, list) or not 1 <= len(events) <= 1000:
                raise ValueError('Provide 1–1000 original calendar events')
            for event in events:
                if (not isinstance(event, dict) or not isinstance(event.get('title'), str)
                        or not event['title'].strip() or not date_valid(event.get('date', ''))
                        or any(not isinstance(value, str) or len(value) > 16000 for value in event.values())
                        or set(event) - {'title', 'date', 'end_date', 'platform', 'time', 'note', 'event_type'}
                        or event.get('end_date') and (not date_valid(event['end_date']) or event['end_date'] < event['date'])):
                    raise ValueError('Use valid original event fields and calendar dates')
            items = read(paths, 'schedule')
            added = calendar_ops._merge_events(items, events)
            if added:
                write(paths, 'schedule', items)
            result = {'ok': True, 'added': added, 'total': len(items)}
        elif operation == 'schedule.upcoming':
            days = request.get('days', 14)
            kind = request.get('itemKind')
            if not isinstance(days, int) or isinstance(days, bool) or not 1 <= days <= 365 or kind not in (None, 'content', 'event'):
                raise ValueError('Use 1–365 days and an original calendar kind')
            result = calendar_call(calendar_ops.cmd_upcoming, data='', days=days, kind=kind)
            return {'kind': 'planning_items', 'category': 'schedule', 'items': result['items'],
                    'total': result['count'], 'nextOffset': None}
        else:
            raise ValueError('Unknown original calendar operation')
    return {'kind': 'calendar_update', 'operation': operation, 'result': result}


def record_publish(paths, request, read):
    """Original best-effort success callback; no platform publishing or retry scheduler."""
    from content_publish_log import execute as log_execute
    import os

    fields = {'operation', 'platform', 'title', 'url', 'type', 'tags', 'note', 'source', 'sourceDescription', 'forwardLog'}
    strings = fields - {'forwardLog'}
    if (set(request) - fields or any(not isinstance(request[f], str) or len(request[f]) > 16000 for f in strings & request.keys())
            or any(not isinstance(request.get(f), str) or not request[f].strip() for f in ['platform', 'title', 'sourceDescription'])
            or request.get('source', 'chat') not in calendar_ops.SOURCES
            or not isinstance(request.get('forwardLog', True), bool)):
        raise ValueError('Use original bounded callback fields and explicit evidence of an existing publication')
    log = {'status': 'skipped'}

    def forward(platform, title, url, ptype, tags, source, profile=''):
        try:
            receipt = log_execute(paths, {'operation': 'publish-log.record', 'platform': platform,
                'title': title, 'url': url, 'type': ptype, 'tags': tags, 'skill_source': source,
                **({'profile': profile} if profile else {}),
                'sourceDescription': request['sourceDescription']})
            log.update(status='recorded', receipt=receipt)
        except Exception as error:
            # Original forwarding is best-effort; expose failure without replaying the calendar append.
            log.update(status='failed', error=str(error)[:1000])

    calendar_ops._forward_publish_log = forward
    ok = calendar_ops.record_publish(request['platform'], request['title'], url=request.get('url', ''),
        ptype=request.get('type', ''), tags=request.get('tags', ''),
        note=request.get('note', request['sourceDescription']), source=request.get('source', 'chat'),
        data_path=paths.workspace / 'outputs/_schedule.json', forward_log=request.get('forwardLog', True))
    result = {'ok': ok, 'skipped': not ok and os.environ.get('EASEL_CALENDAR_AUTORECORD') == '0',
              'entry': read(paths, 'schedule')[-1] if ok else None, 'publicationLog': log}
    return {'kind': 'calendar_update', 'operation': request['operation'], 'result': result}
