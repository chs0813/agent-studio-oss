"""Original offline statistics, published through the existing content and receipt owners."""
import csv
import io
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile

from content_export_files import publish
from content_paths import digest, inside

VENDOR = Path(__file__).with_name('vendor')
SCRIPTS = {
    'roi': 'skills/roi-calculator/scripts/calc.py',
    'score': 'skills/skill-post-scorer/scripts/score.py',
    'postmortem': 'skills/skill-content-postmortem/scripts/aggregate.py',
    'comments': 'skills/skill-comment-insights/scripts/comment_insights.py',
    'review': 'skills/skill-social-performance-review/scripts/review.py'}
ROI_FIELDS = ('ad_spend', 'impressions', 'clicks', 'engagements', 'conversions',
              'avg_order_value', 'production_cost')
NUMERIC = set(ROI_FIELDS) | {'likes', 'comments', 'views', 'shares',
           'saves', 'collects', 'reactions', '点赞', '评论', 'reach', 'followers',
           'followers_change', 'engagement_rate_avg'}
OPTIONS = {'roi': set(), 'score': {'topPct'},
           'postmortem': {'topPct', 'metric', 'threshold', 'dimensions', 'cross'},
           'comments': {'column', 'top'}, 'review': set()}


def number(value, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError('Metric must be a finite number: ' + label)
    try:
        finite = math.isfinite(value)
    except OverflowError:
        finite = False
    if not finite:
        raise ValueError('Metric must be a finite number: ' + label)
    return value


def check_numbers(value, fields):
    if isinstance(value, dict):
        for key, item in value.items():
            if key in fields and item is not None:
                number(item, key)
            elif isinstance(item, (dict, list)):
                check_numbers(item, fields)
    elif isinstance(value, list):
        for item in value:
            check_numbers(item, fields)


def validate_data(data, mode, request):
    fields = set(ROI_FIELDS) if mode == 'roi' else NUMERIC
    check_numbers(data, fields)
    if isinstance(data, dict):
        keys = {'roi': ('campaigns',), 'score': ('posts', 'items'),
                'postmortem': ('items', 'contents'), 'review': ('posts',)}[mode]
        if mode == 'roi' and 'campaigns' not in data:
            if not any(data.get(k) is not None for k in ROI_FIELDS):
                raise ValueError('Provide observed campaign metrics')
            rows = [data]
        else:
            rows = next((data[k] for k in keys if data.get(k)), [])
    else:
        rows = data
    if mode == 'review' and not isinstance(data, dict):
        raise ValueError('Monthly review requires an object containing posts')
    if not isinstance(rows, list) or not rows or len(rows) > 10000 or any(not isinstance(r, dict) for r in rows):
        raise ValueError('Provide one to 10000 observed records')
    required = []
    if mode == 'score':
        required = [('likes', 'reactions', '点赞'), ('comments', '评论')]
    elif mode == 'review':
        required = [(k,) for k in ('views', 'likes', 'comments', 'shares', 'saves')]
    elif mode == 'postmortem':
        metric = request.get('metric')
        required = [(metric,)] if metric and metric != 'engagement_score' else [
            (k,) for k in ('views', 'likes', 'comments', 'shares', 'collects')]
    # The original score scripts use zero for missing counts; reject unknown observations instead.
    for row in rows:
        for names in required:
            value = next((row[k] for k in names if row.get(k) is not None), None)
            if value is None:
                raise ValueError('Missing observed metric: ' + names[0])
            number(value, names[0])


def command(script, mode, request, source, output):
    args = [sys.executable, '-B', *([] if mode == 'comments' else ['-S']), str(script)]
    if mode == 'roi':
        data = json.loads(source.read_bytes())
        if isinstance(data, dict) and 'campaigns' not in data:
            args += ['single']
            if data.get('name') is not None:
                if not isinstance(data['name'], str):
                    raise ValueError('Campaign name must be a string')
                args += ['--name=' + data['name']]
            for name in ROI_FIELDS:
                if data.get(name) is not None:
                    args += ['--' + name.replace('_', '-'), str(data[name])]
            return args
        return args + ['multi', '--file', str(source)]
    if mode == 'comments':
        args += ['analyze', '--input', str(source), '--output', str(output)]
        if 'column' in request:
            column = request['column']
            if not isinstance(column, str) or not column.strip() or len(column) > 128:
                raise ValueError('Provide a comment column name')
            args += ['--column', column]
        if 'top' in request:
            top = request['top']
            if isinstance(top, bool) or not isinstance(top, int) or not 1 <= top <= 100:
                raise ValueError('Comment keyword top must be an integer from 1 to 100')
            args += ['--top', str(top)]
        return args
    args += (['top'] if mode == 'score' else ['score'] if mode == 'review' else []) + ['--input', str(source)]
    if 'topPct' in request:
        value = number(request['topPct'], 'topPct')
        if not 0 < value <= 100:
            raise ValueError('Top percent must be greater than zero and at most 100')
        args += ['--top-pct', str(value)]
    if 'threshold' in request:
        args += ['--threshold', str(number(request['threshold'], 'threshold'))]
    if 'metric' in request:
        metric = request['metric']
        if not isinstance(metric, str) or not metric or len(metric) > 128:
            raise ValueError('Provide a metric field name')
        args += ['--metric', metric]
    for name, flag, size in [('dimensions', '--dims', 10), ('cross', '--cross', 2)]:
        if name in request:
            fields = request[name]
            if not isinstance(fields, list) or not 1 <= len(fields) <= size or any(
                    not isinstance(f, str) or not f.strip() or len(f) > 128 or ',' in f for f in fields):
                raise ValueError('Provide bounded dimension field names')
            if name == 'cross' and len(fields) != 2:
                raise ValueError('Cross analysis requires exactly two dimensions')
            args += [flag, ','.join(fields)]
    return args


def execute(paths, request):
    mode = request.get('mode')
    if request['operation'] != 'attribution.run' or mode not in SCRIPTS:
        raise ValueError('Choose roi, score, postmortem, comments or review')
    allowed = {'operation', 'mode', 'inputPath', 'outputPath', 'sourceDescription', 'account', 'period'} | OPTIONS[mode]
    if set(request) - allowed:
        raise ValueError('Unexpected attribution parameter')
    for name in ('sourceDescription', 'account', 'period'):
        value = request.get(name)
        if name == 'sourceDescription' or value is not None:
            if not isinstance(value, str) or not value.strip() or len(value) > 2000:
                raise ValueError('Provide a non-empty source description and valid source metadata')
    source = paths.workspace_file(request['inputPath'])
    suffixes = {'.json', '.csv', '.txt'} if mode == 'comments' else {'.json'}
    if not source.is_file() or source.suffix.lower() not in suffixes or source.stat().st_size > 5 * 1024 * 1024:
        raise ValueError('Use an existing supported workspace dataset, at most 5 MB')
    input_hash = digest(source)
    raw = source.read_bytes()
    if mode != 'comments':
        data = json.loads(raw)
        validate_data(data, mode, request)
    elif source.suffix.lower() == '.json':
        data = json.loads(raw)
        rows = data.get('comments', data.get('data', [])) if isinstance(data, dict) else data
        if not isinstance(rows, list) or not rows or len(rows) > 10000:
            raise ValueError('Provide one to 10000 observed comments')
        for row in rows:
            value = row
            if isinstance(row, dict):
                value = row.get(request.get('column', 'content')) or row.get('text') or row.get('comment') or ''
            if not isinstance(value, str):
                raise ValueError('Observed comment text must be a string')
    elif source.suffix.lower() == '.csv':
        columns = csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))).fieldnames or []
        if request.get('column', 'content') not in columns:
            raise ValueError('Comment column is missing; specify the actual text column')
    output_name = request.get('outputPath')
    if not isinstance(output_name, str) or not output_name.startswith('outputs/') or Path(output_name).suffix.lower() != '.json':
        raise ValueError('Use a relative outputs JSON report path')
    output = inside(paths.workspace, paths.workspace / output_name)
    inside(paths.workspace / 'outputs', output)
    relative = output.relative_to(paths.workspace)
    if relative.parts[0] != 'outputs' or relative.parts[1].startswith(('.', '_')) or relative.parts[1] == 'production-records':
        raise ValueError('Report cannot export into calendar or receipt metadata')
    if output.exists():
        raise ValueError('Export destination already exists; choose another filename')
    script = VENDOR / SCRIPTS[mode]
    source_hashes = {SCRIPTS[mode]: digest(script)}
    if mode != 'comments':
        source_hashes['shared/scripts/social_stats.py'] = digest(VENDOR / 'shared/scripts/social_stats.py')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.attribution-', dir=output.parent) as folder:
        snapshot = Path(folder) / ('input' + source.suffix)
        snapshot.write_bytes(raw)
        analyzed = Path(folder) / 'analysis.json'
        try:
            run = subprocess.run(command(script, mode, request, snapshot, analyzed),
                                 capture_output=True, text=True, timeout=60 if mode == 'comments' else 20)
        except subprocess.TimeoutExpired as exc:
            raise ValueError('Original offline attribution timed out') from exc
        if run.returncode:
            if mode == 'comments' and 'ModuleNotFoundError' in run.stderr:
                raise ValueError('Comment analysis requires SnowNLP and jieba in the selected host Python')
            raise ValueError('Original attribution failed: ' + run.stderr[-1500:])
        analysis = json.loads(analyzed.read_text() if mode == 'comments' else run.stdout)
        if digest(source) != input_hash:
            raise ValueError('Dataset changed during analysis; retry with the saved input')
        report = {'kind': 'attribution_report', 'mode': mode, 'inputPath': source.relative_to(paths.workspace).as_posix(),
                  'inputSha256': 'sha256:' + input_hash, 'sourceDescription': request['sourceDescription'],
                  'account': request.get('account'), 'period': request.get('period'),
                  'requiresNetwork': False, 'sourceHashes': source_hashes, 'analysis': analysis,
                  'limitations': ['SnowNLP 情感基线 + 规则词表修正、jieba 分词仅供初筛，不替代完整语义判断或自动回复。'] if mode == 'comments' else []}
        text = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
        # The public subprocess envelope is bounded to 2 MB; leave room for owner/artifact metadata.
        if len(text.encode('utf-8')) > 2 * 1024 * 1024 - 32 * 1024:
            raise ValueError('Report exceeds the shared output budget; narrow the dataset')
        staged = Path(folder) / 'report.json'
        staged.write_text(text, encoding='utf-8')
        publish([staged], [output])
    report['artifacts'] = [{'path': output.relative_to(paths.workspace).as_posix(),
                            'sha256': 'sha256:' + digest(output), 'bytes': output.stat().st_size,
                            'mediaType': 'application/json'}]
    return report
