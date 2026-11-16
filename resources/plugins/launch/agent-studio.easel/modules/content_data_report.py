"""Original data-report calculations and offline exports under the content owner."""
import html
import json
import os
from pathlib import Path
import runpy
import re
import subprocess
import sys
import tempfile
import warnings

from content_paths import digest, inside
from content_export_files import publish

VENDOR = Path(__file__).with_name('vendor')


def execute(paths, request):
    mode = request.get('mode')
    if request['operation'] != 'data-report.run' or mode not in {'analyze', 'report'}:
        raise ValueError('Choose analyze or report mode')
    source = paths.workspace_file(request['inputPath'])
    if not source.is_file() or source.suffix.lower() not in {'.csv', '.json', '.xlsx'}:
        raise ValueError('Use an existing workspace CSV, JSON or XLSX file')
    input_hash = digest(source)
    original = runpy.run_path(str(VENDOR / 'skills/data-report/scripts/report.py'))
    df = original['load_data'](str(source))
    overview = original['analyze'](df)
    # Non-finite original statistics cannot be transported as valid JSON.
    json.dumps(overview, allow_nan=False)
    result = {'kind': 'data_report', 'mode': mode,
              'inputPath': source.relative_to(paths.workspace).as_posix(),
              'inputSha256': 'sha256:' + input_hash, 'requiresNetwork': False,
              'overview': overview, 'kpis': [], 'chartCount': 0, 'files': []}
    if digest(source) != input_hash:
        raise ValueError('Dataset changed during analysis; retry with the saved input')
    if mode == 'analyze':
        return result
    name = request.get('outputPath')
    if not isinstance(name, str) or not name or Path(name).is_absolute():
        raise ValueError('Use a relative workspace HTML output path')
    output = inside(paths.workspace, (paths.workspace / name).with_suffix('.html'))
    if output == paths.workspace or output.relative_to(paths.workspace).parts[0] == '.easel-studio':
        raise ValueError('Cannot export to module metadata')
    png = request.get('png', False)
    if not isinstance(png, bool):
        raise ValueError('PNG selection must be a boolean')
    destinations = [output, output.with_suffix('.png')] if png else [output]
    if any(p.exists() for p in destinations):
        raise ValueError('Export destination already exists; choose another filename')
    title = request.get('title', '数据报告')
    if not isinstance(title, str) or len(title) > 1000:
        raise ValueError('Report title must contain at most 1000 characters')
    selected = request.get('kpi')
    if selected is not None and (not isinstance(selected, list) or not selected
            or any(not isinstance(c, str) or c not in overview['numeric_stats'] for c in selected)):
        raise ValueError('Choose existing numeric columns for KPI')
    insights = request.get('insights', [])
    if not isinstance(insights, list) or (insights and not 3 <= len(insights) <= 5) or any(
            not isinstance(s, str) or not s.strip() or len(s) > 2000 for s in insights):
        raise ValueError('Provide three to five non-empty insights, at most 2000 characters each')
    width = request.get('width', 1080)
    if isinstance(width, bool) or not isinstance(width, int) or not 320 <= width <= 1920:
        raise ValueError('PNG width must be an integer from 320 to 1920')
    from matplotlib import font_manager
    for font in [Path('/System/Library/Fonts/STHeiti Light.ttc'),
                 Path('/System/Library/Fonts/STHeiti Medium.ttc'),
                 Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts/msyh.ttc']:
        if font.is_file():
            font_manager.fontManager.addfont(str(font))
    original['_setup_cjk_font']()
    with warnings.catch_warnings(record=True) as notices:
        warnings.simplefilter('always')
        charts = original['build_charts'](df, overview)
    if any('Glyph ' in str(n.message) and 'missing from font' in str(n.message) for n in notices):
        raise ValueError('Configured matplotlib font cannot render the dataset labels')
    kpis = original['build_kpis'](overview, selected)
    document = original['build_html'](df, overview, charts, kpis, title)
    color = request.get('mainColor')
    if color is not None:
        if not isinstance(color, str) or not re.fullmatch(r'#[a-fA-F0-9]{6}', color):
            raise ValueError('Main color must be a six-digit hex color')
        document = document.replace('</style>', ':root{--main:' + color + ';}</style>', 1)
    if insights:
        section = '<section><h2>关键洞察</h2><ul>' + ''.join('<li>' + html.escape(s) + '</li>' for s in insights) + '</ul></section>'
        document = document.replace('  <footer>', section + '\n  <footer>', 1)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.data-report-export-', dir=output.parent) as folder:
        staged_html = Path(folder) / 'report.html'
        staged_html.write_text(document, encoding='utf-8')
        staged = [staged_html]
        if png:
            staged_png = Path(folder) / 'report.png'
            command = [sys.executable, str(VENDOR / 'shared/scripts/render_card.py'),
                       '--html', str(staged_html), '--out', str(staged_png),
                       '--full-page', '--width', str(width)]
            try:
                rendered = subprocess.run(command, text=True, capture_output=True, timeout=45)
            except subprocess.TimeoutExpired as exc:
                raise ValueError('Original long-image renderer timed out') from exc
            if rendered.returncode or not staged_png.is_file():
                raise ValueError('Original long-image renderer failed: ' + rendered.stderr[-2000:])
            staged.append(staged_png)
        publish(staged, destinations)
    result.update(kpis=kpis, chartCount=len(charts), files=[
        {'path': p.relative_to(paths.workspace).as_posix(), 'byteLength': p.stat().st_size,
         'sha256': 'sha256:' + digest(p), 'mediaType': 'text/html' if p.suffix == '.html' else 'image/png'}
        for p in destinations])
    return result
