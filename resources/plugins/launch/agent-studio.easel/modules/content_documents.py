"""Original MD export with workspace images, CSP and atomic publication."""
import base64
import hashlib
import html
from html.parser import HTMLParser
import mimetypes
import os
from pathlib import Path
import tempfile
from urllib.parse import unquote, urlsplit
from urllib.request import url2pathname

from content_paths import digest, inside
from content_rss_sources import http_url
from vendor import doc_convert

CSP = "default-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'; img-src data: https: http:; style-src 'unsafe-inline'; font-src data: https:;"


class ImageEmbedder(HTMLParser):
    def __init__(self, paths, source):
        super().__init__(convert_charrefs=False)
        self.paths, self.source, self.parts = paths, source, []
        self.images, self.embedded = 0, 0

    def image(self, value):
        self.images += 1
        absolute = Path(value).is_absolute()
        parsed = urlsplit('') if absolute else urlsplit(value)
        if parsed.scheme in {'http', 'https'} or (not parsed.scheme and parsed.netloc):
            return http_url('https:' + value if not parsed.scheme else value)
        if parsed.scheme == 'data':
            if not value.lower().startswith('data:image/'):
                raise ValueError('Only image data URLs can be rendered')
            return value
        if parsed.scheme and parsed.scheme != 'file':
            raise ValueError('Document image must be HTTP(S), image data or a workspace file')
        if parsed.netloc and parsed.netloc != 'localhost':
            raise ValueError('Remote file image paths are not allowed')
        name = value if absolute else url2pathname(parsed.path) if parsed.scheme == 'file' else unquote(parsed.path)
        path = Path(name)
        if not path.is_absolute():
            path = self.source.parent / path
        path = inside(self.paths.workspace, path, existing=True)
        relative = path.relative_to(self.paths.workspace).parts
        if not relative or relative[0] == '.easel-studio':
            raise ValueError('Document images cannot read module metadata')
        media = mimetypes.guess_type(path.name)[0]
        if not media or not media.startswith('image/') or not path.is_file() or path.stat().st_size > 2 * 1024 * 1024:
            raise ValueError('Use an image file of at most 2 MiB in the workspace')
        self.embedded += 1
        return 'data:' + media + ';base64,' + base64.b64encode(path.read_bytes()).decode('ascii')

    def tag(self, name, attrs, closing=False):
        values = []
        for key, value in attrs:
            if name == 'img' and key == 'src' and value is not None:
                value = self.image(value)
            values.append(key if value is None else key + '="' + html.escape(value, quote=True) + '"')
        self.parts.append('<' + name + (' ' + ' '.join(values) if values else '') + (' />' if closing else '>'))

    def handle_starttag(self, name, attrs):
        self.tag(name, attrs)

    def handle_startendtag(self, name, attrs):
        self.tag(name, attrs, True)

    def handle_endtag(self, name):
        self.parts.append('</' + name + '>')

    def handle_data(self, value):
        self.parts.append(value)

    def handle_entityref(self, value):
        self.parts.append('&' + value + ';')

    def handle_charref(self, value):
        self.parts.append('&#' + value + ';')

    def handle_decl(self, value):
        self.parts.append('<!' + value + '>')

    def handle_comment(self, value):
        self.parts.append('<!--' + value + '-->')


def execute(paths, request):
    if request['operation'] != 'documents.convert':
        raise ValueError('Unknown document operation')
    source = paths.workspace_file(request['inputPath'])
    if source.suffix.lower() not in {'.md', '.markdown'} or not source.is_file() or source.stat().st_size > 2 * 1024 * 1024:
        raise ValueError('Use a Markdown file of at most 2 MiB in the workspace')
    output_name = request.get('outputPath')
    if not isinstance(output_name, str) or not output_name or Path(output_name).is_absolute():
        raise ValueError('Use a relative workspace output path')
    output = inside(paths.workspace, paths.workspace / output_name)
    if output == paths.workspace or output.relative_to(paths.workspace).parts[0] == '.easel-studio':
        raise ValueError('Cannot export to module metadata')
    if output.exists():
        raise ValueError('Export destination already exists; choose another filename')
    kind = request.get('format') or output.suffix.lower().lstrip('.')
    if kind not in {'html', 'pdf', 'png'}:
        raise ValueError('Use HTML, PDF or PNG output')
    width, page_width = request.get('width', 800), request.get('pageWidth', 760)
    if any(not isinstance(value, int) or isinstance(value, bool) or not 320 <= value <= 4096 for value in [width, page_width]):
        raise ValueError('Width and page width must be 320–4096 pixels')
    source_bytes = source.read_bytes()
    markdown = source_bytes.decode('utf-8').replace('\r\n', '\n').replace('\r', '\n')
    title = request.get('title') or (markdown.strip().splitlines()[0].lstrip('# ').strip() if markdown.strip() else source.stem)
    if not isinstance(title, str) or len(title) > 1000:
        raise ValueError('Document title must contain at most 1000 characters')
    try:
        document = doc_convert.md_to_html(markdown, html.escape(title), width if kind == 'png' else page_width)
    except SystemExit as error:
        raise ValueError('Document HTML requires markdown in the execution host Python (ORCA_MEDIA_PYTHON)') from error
    parser = ImageEmbedder(paths, source)
    parser.feed(document)
    parser.close()
    document = ''.join(parser.parts)
    document = document.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + html.escape(CSP, quote=True) + '">', 1)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.document-export-', dir=output.parent) as temporary:
        temporary = Path(temporary)
        rendered = temporary / ('output.' + kind)
        if kind == 'html':
            rendered.write_text(document, encoding='utf-8')
        else:
            intermediate = temporary / 'document.html'
            intermediate.write_text(document, encoding='utf-8')
            try:
                ready = doc_convert._render(intermediate, rendered, kind, width)
            except SystemExit as error:
                raise ValueError('PDF/PNG requires playwright and its existing Chromium on the execution host Python') from error
            except Exception as error:
                if "Executable doesn't exist" in str(error):
                    raise ValueError('The configured Python cannot find its existing Chromium; set PLAYWRIGHT_BROWSERS_PATH to the execution host browser cache') from error
                raise ValueError('Document rendering failed: ' + str(error).splitlines()[0]) from error
            if not ready or not rendered.is_file() or not rendered.stat().st_size:
                raise ValueError('Document rendering failed; no export was published')
        with rendered.open('r+b') as stream:
            os.fsync(stream.fileno())
        os.link(rendered, output)
    return {'kind': 'document_export', 'format': kind, 'inputPath': source.relative_to(paths.workspace).as_posix(),
            'inputSha256': 'sha256:' + hashlib.sha256(source_bytes).hexdigest(),
            'file': {'path': output.relative_to(paths.workspace).as_posix(), 'byteLength': output.stat().st_size,
                     'sha256': 'sha256:' + digest(output), 'mediaType': {'html': 'text/html', 'pdf': 'application/pdf', 'png': 'image/png'}[kind]},
            'width': width, 'pageWidth': page_width, 'deviceScaleFactor': 2 if kind == 'png' else 1,
            'images': parser.images, 'embeddedImages': parser.embedded}
