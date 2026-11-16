"""Bounded report views over existing frozen publication inputs and results."""
from datetime import datetime, timezone
import os
import re

from content_paths import inside, read_json


def list_reports(paths):
    from content_publication import read_result
    root = inside(paths.workspace, paths.workspace / 'outputs' / 'publication-inputs')
    candidates, truncated, unreadable = [], False, 0
    if root.is_dir():
        with os.scandir(root) as entries:
            for index, entry in enumerate(entries):
                if index >= 1000:
                    truncated = True
                    break
                if re.fullmatch(r'[a-f0-9]{32}\.json', entry.name) and entry.is_file(follow_symlinks=False):
                    try:
                        result = paths.workspace_file('outputs/publication-results/' + entry.name)
                        if result.is_file():
                            candidates.append((result.stat().st_mtime, entry.name))
                    except (ValueError, OSError):
                        unreadable += 1
    reports = []
    for _, name in sorted(candidates, reverse=True):
        snapshot = 'outputs/publication-inputs/' + name
        try:
            state = read_json(paths.workspace_file(snapshot), None)
            if not isinstance(state, dict) or state.get('mode') != 'readback':
                continue
            result_name = 'outputs/publication-results/' + name
            result = paths.workspace_file(result_name)
            if not result.is_file():
                continue
            value = read_result(paths, {'snapshotPath': snapshot})
            observed = datetime.fromtimestamp(result.stat().st_mtime, timezone.utc).isoformat().replace('+00:00', 'Z')
            reports.append({'platforms': state['draft']['platforms'], 'recordedAt': observed,
                            'preview': value['report'][:4000], 'snapshotPath': snapshot,
                            'resultPath': value['resultPath'], 'inputSha256': value['inputSha256']})
            if len(reports) == 14:
                break
        except (ValueError, OSError, KeyError, TypeError):
            unreadable += 1
    return {'kind': 'publication_reports', 'items': reports, 'truncated': truncated, 'unreadable': unreadable}
