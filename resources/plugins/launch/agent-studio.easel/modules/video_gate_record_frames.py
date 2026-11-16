"""Map original checks.json frame indices to verified existing production exports."""
import json

from content_paths import digest, inside
from content_production_results import read


def expand(paths, request, file):
    identifier, config = request.get('frameRecordId'), request.get('frameChecksPath')
    if identifier is None and config is None:
        return request, [], []
    if identifier is None or config is None:
        raise ValueError('Original frame checks require frameRecordId and frameChecksPath together')
    record = read(paths, identifier)
    value = record.get('value')
    if record['operation'] != 'motion.frames' or not isinstance(value, dict) or value.get('kind') != 'motion_frames':
        raise ValueError('Frame checks require an actual motion.frames production record')
    record_file = file(paths, f'outputs/production-records/{identifier}.json')
    config_file = file(paths, config)
    if config_file.stat().st_size > 1024 * 1024:
        raise ValueError('Original frame checks exceed 1 MiB')
    checks = json.loads(config_file.read_text(encoding='utf-8'))
    if not isinstance(checks, list) or not 1 <= len(checks) <= 100:
        raise ValueError('Provide 1-100 original frame checks per report; split larger check files')
    authority, images = [record_file, config_file], set()
    artifacts = value.get('artifacts')
    frames = value.get('frames')
    if not isinstance(artifacts, list) or not isinstance(frames, list) or not frames:
        raise ValueError('Recorded frame exports are missing')
    for artifact in artifacts:
        if not isinstance(artifact, dict):
            raise ValueError('Recorded frame artifact is malformed')
        target = file(paths, artifact.get('path'))
        inside(inside(paths.workspace, paths.workspace / 'outputs'), target, existing=True)
        if artifact.get('bytes') != target.stat().st_size or artifact.get('sha256') != 'sha256:' + digest(target):
            raise ValueError('Recorded frame artifact changed after export')
        authority.append(target)
        if artifact.get('mediaType') == 'image/png':
            images.add(artifact['path'])
    mapping = {}
    for frame in frames:
        if (not isinstance(frame, dict) or type(frame.get('frame')) is not int or frame['frame'] < 0
                or frame.get('imagePath') not in images or frame['frame'] in mapping):
            raise ValueError('Recorded frame indices do not match their artifacts')
        mapping[frame['frame']] = frame['imagePath']
    grouped, failures = {}, []
    for check in checks:
        if not isinstance(check, dict):
            raise ValueError('Original frame checks must be objects')
        index = check.get('frame', frames[0]['frame'])
        if type(index) is not int or index < 0:
            raise ValueError('Original check frame must be a nonnegative integer')
        if index not in mapping:
            failures.append({'gate': 'frame', 'inputPath': config, 'passed': False,
                             'report': f'Frame {index} was not rendered in the selected production record'})
            continue
        assertion = {key: val for key, val in check.items() if key != 'frame'}
        assertion.setdefault('name', '?')
        grouped.setdefault(mapping[index], []).append(assertion)
    result = {**request, 'frames': [*request.get('frames', []),
              *[{'imagePath': path, 'checks': checks} for path, checks in grouped.items()]]}
    # Missing frames remain failed gate rows, never silently mapped to another frame.
    return result, authority, failures
