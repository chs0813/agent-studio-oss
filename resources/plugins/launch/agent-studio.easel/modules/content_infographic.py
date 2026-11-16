"""Both original infographic modes through the existing locked workspace owner."""
import hashlib
from pathlib import Path
import tempfile

from content_paths import digest, inside
from content_export_files import publish
from content_infographic_gif import number, render as render_gif
from content_infographic_static import build_html, render_svg


def execute(paths, request):
    mode = request.get('mode')
    if request['operation'] != 'infographic.render' or mode not in {'static', 'gif'}:
        raise ValueError('Choose static or gif infographic mode')
    source = paths.workspace_file(request['inputPath'])
    suffixes = {'.dsl', '.txt'} if mode == 'static' else {'.json'}
    if source.suffix.lower() not in suffixes or not source.is_file() or source.stat().st_size > 2 * 1024 * 1024:
        raise ValueError('Use a workspace DSL text or GIF JSON file of at most 2 MiB')
    name = request.get('outputPath')
    if not isinstance(name, str) or not name or Path(name).is_absolute():
        raise ValueError('Use a relative workspace output path')
    output = inside(paths.workspace, (paths.workspace / name).with_suffix('.html' if mode == 'static' else '.gif'))
    if output == paths.workspace or output.relative_to(paths.workspace).parts[0] == '.easel-studio':
        raise ValueError('Cannot export to module metadata')
    svg = request.get('svg', False)
    if not isinstance(svg, bool) or (mode == 'gif' and svg):
        raise ValueError('SVG selection must be a boolean for static mode')
    destinations = [output, output.with_suffix('.svg')] if svg else [output]
    if any(p.exists() for p in destinations):
        raise ValueError('Export destination already exists; choose another filename')
    width = number(request, 'width', 1200 if mode == 'static' else 900, 200, 1920, True)
    height = number(request, 'height', 800, 128, 1920, True) if mode == 'static' or 'height' in request else None
    title = request.get('title', '信息图')
    if not isinstance(title, str) or len(title) > 1000:
        raise ValueError('Infographic title must contain at most 1000 characters')
    body = source.read_bytes()
    output.parent.mkdir(parents=True, exist_ok=True)
    animation = None
    with tempfile.TemporaryDirectory(prefix='.infographic-export-', dir=output.parent) as folder:
        temporary = Path(folder)
        if mode == 'static':
            rendered = temporary / 'infographic.html'
            rendered.write_text(build_html(body.decode('utf-8'), title, width, height), encoding='utf-8')
            staged = [rendered]
            if svg:
                vector = temporary / 'infographic.svg'
                render_svg(rendered, vector, width, height)
                staged.append(vector)
        else:
            rendered, animation = render_gif(source, temporary, request, width, height)
            staged = [rendered]
        publish(staged, destinations)
    result = {'kind': 'infographic_export', 'mode': mode, 'inputPath': source.relative_to(paths.workspace).as_posix(),
              'inputSha256': 'sha256:' + hashlib.sha256(body).hexdigest(), 'requiresNetwork': mode == 'static',
              'files': [{'path': p.relative_to(paths.workspace).as_posix(), 'byteLength': p.stat().st_size,
                         'sha256': 'sha256:' + digest(p), 'mediaType': {'.html':'text/html','.svg':'image/svg+xml','.gif':'image/gif'}[p.suffix]}
                        for p in destinations]}
    if animation:
        result['animation'] = animation
    return result
