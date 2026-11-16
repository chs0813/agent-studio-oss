"""Original markmap exports, staged together through the workspace content owner."""
import hashlib
import html
from pathlib import Path
import re
import tempfile

from content_paths import digest, inside
from content_export_files import publish
from vendor import mindmap

BACKGROUND = re.compile(r'(?:#[a-fA-F0-9]{3,8}|[a-zA-Z]{1,30}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s+-]+\))\Z')
CDN = 'https://cdn.jsdelivr.net https://unpkg.com'
CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; script-src " + CDN + "; style-src 'unsafe-inline' " + CDN + "; connect-src " + CDN + "; img-src data: https: http:; font-src data: " + CDN + ';'


def execute(paths, request):
    if request['operation'] != 'mindmap.render':
        raise ValueError('Unknown mindmap operation')
    source = paths.workspace_file(request['inputPath'])
    if source.suffix.lower() not in {'.md', '.markdown'} or not source.is_file() or source.stat().st_size > 2 * 1024 * 1024:
        raise ValueError('Use a Markdown outline of at most 2 MiB in the workspace')
    name = request.get('outputPath')
    if not isinstance(name, str) or not name or Path(name).is_absolute():
        raise ValueError('Use a relative workspace output path')
    output = inside(paths.workspace, (paths.workspace / name).with_suffix('.html'))
    if output == paths.workspace or output.relative_to(paths.workspace).parts[0] == '.easel-studio':
        raise ValueError('Cannot export to module metadata')
    png = request.get('png', False)
    if not isinstance(png, bool):
        raise ValueError('PNG selection must be a boolean')
    destinations = [output, output.with_suffix('.png')] if png else [output]
    if any(path.exists() for path in destinations):
        raise ValueError('Export destination already exists; choose another filename')
    background = request.get('background', '#ffffff')
    if not isinstance(background, str) or len(background) > 80 or not BACKGROUND.fullmatch(background):
        raise ValueError('Use a CSS color name, hex, RGB or HSL background')
    body = source.read_bytes()
    markdown = body.decode('utf-8').replace('\r\n', '\n').replace('\r', '\n')
    if not markdown.strip():
        raise ValueError('Markdown outline is empty')
    title = request.get('title') or markdown.strip().splitlines()[0].lstrip('# ').strip()
    if not isinstance(title, str) or len(title) > 1000:
        raise ValueError('Mindmap title must contain at most 1000 characters')
    # HTML script closing tags are case-insensitive; keep outline text inside its data template.
    markdown = re.sub(r'</script(?=[\s>])', lambda _: '<\\/script', markdown, flags=re.IGNORECASE)
    document = mindmap.build_html(markdown, title=html.escape(title), bg=background)
    document = document.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + html.escape(CSP, quote=True) + '">', 1)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.mindmap-export-', dir=output.parent) as temporary:
        temporary = Path(temporary)
        staged = [temporary / 'mindmap.html']
        staged[0].write_text(document, encoding='utf-8')
        if png:
            image = temporary / 'mindmap.png'
            if not mindmap._render_png(staged[0], image) or not image.is_file() or not image.stat().st_size:
                raise ValueError('Mindmap PNG rendering failed; playwright, existing Chromium and markmap CDN access are required. No export was published')
            staged.append(image)
        publish(staged, destinations)
    return {'kind': 'mindmap_export', 'inputPath': source.relative_to(paths.workspace).as_posix(),
            'inputSha256': 'sha256:' + hashlib.sha256(body).hexdigest(), 'requiresNetwork': True,
            'files': [{'path': path.relative_to(paths.workspace).as_posix(), 'byteLength': path.stat().st_size,
                       'sha256': 'sha256:' + digest(path), 'mediaType': 'text/html' if path.suffix == '.html' else 'image/png'}
                      for path in destinations]}
