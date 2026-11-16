"""Original deterministic word-count and target check for workshop/native callers."""
import math

from vendor import wordcount

METRICS = {'social_count', 'cjk_chars', 'no_space_chars', 'total_chars'}


def execute(paths, request):
    text, filename = request.get('text'), request.get('path')
    if (text is None) == (filename is None):
        raise ValueError('Provide either text or a workspace file path')
    if filename is not None:
        path = paths.workspace_file(filename)
        if path.stat().st_size > 2 * 1024 * 1024:
            raise ValueError('Text file exceeds 2 MiB')
        text = path.read_text(encoding='utf-8')
    if not isinstance(text, str) or len(text) > 100000:
        raise ValueError('Text must contain at most 100000 characters')
    # Include all physical lines, including a final line without a newline.
    lines = len(text.splitlines())
    if request['operation'] == 'text.count':
        return {'kind': 'text_count', 'stats': wordcount.count(text), 'lines': lines}
    if request['operation'] != 'text.check':
        raise ValueError('Unknown text operation')
    target, tolerance = request.get('target'), request.get('tolerance', 0.05)
    metric = request.get('metric', 'social_count')
    if not isinstance(target, int) or isinstance(target, bool) or not 0 <= target <= 1000000:
        raise ValueError('Target must be an integer from 0 to 1000000')
    if not isinstance(tolerance, (int, float)) or isinstance(tolerance, bool) or not math.isfinite(tolerance) or not 0 <= tolerance <= 1:
        raise ValueError('Tolerance must be a finite fraction from 0 to 1')
    if metric not in METRICS:
        raise ValueError('Unknown word-count metric')
    result = wordcount.check(text, target, tolerance, metric)
    return {'kind': 'text_check', 'check': result, 'lines': lines,
            'exitCode': 0 if result['pass'] else 1}
