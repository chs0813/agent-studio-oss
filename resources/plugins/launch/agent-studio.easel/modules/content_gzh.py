"""Original公众号 validation/preview with existing workspace, image and publication owners."""
import html
import importlib.util
import re
from pathlib import Path

from content_documents import ImageEmbedder
from content_paths import digest, inside, publish_text

ROOT = Path(__file__).with_name('vendor') / 'skills' / 'gzh-design'
CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https: http:; base-uri 'none'; form-action 'none';"


def original_script(name):
    path = ROOT / 'scripts' / (name + '.py')
    spec = importlib.util.spec_from_file_location('easel_gzh_' + name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class PreviewImages(ImageEmbedder):
    def tag(self, name, attrs, closing=False):
        if name in {'iframe', 'object', 'embed', 'form', 'input', 'button', 'base', 'meta', 'link', 'svg', 'math'}:
            raise ValueError('Active content is not allowed in the公众号 body')
        for key, value in attrs:
            target = re.sub(r'[\x00-\x20\x7f]', '', value or '').lower()
            if key.lower().startswith('on') or (key.lower() in {'href', 'xlink:href'} and
                    target.startswith(('javascript:', 'vbscript:', 'file:', 'data:'))):
                raise ValueError('Active content is not allowed in the公众号 body')
        super().tag(name, attrs, closing)


def execute(paths, request):
    if request['operation'] != 'gzh.run' or request.get('mode') not in {'validate', 'preview'}:
        raise ValueError('Use gzh.run validate or preview')
    mode = request['mode']
    source = paths.workspace_file(request['inputPath'])
    if not source.is_file() or source.suffix.lower() != '.html' or source.stat().st_size > 2 * 1024 * 1024:
        raise ValueError('Use an HTML body file of at most 2 MiB in the workspace')
    body = source.read_text(encoding='utf-8').strip()
    errors, warnings, leaf_count = original_script('validate_gzh_html').validate(body, str(source))
    if not body.lower().startswith('<section') or not body.lower().endswith('</section>'):
        errors.append('公众号正文必须为纯 section 片段，不带文档外壳')
    parser = PreviewImages(paths, source)
    parser.feed(body)
    parser.close()
    result = {'kind': 'gzh', 'mode': mode, 'inputPath': str(source.relative_to(paths.workspace)),
              'inputSha256': 'sha256:' + digest(source), 'valid': not errors and not warnings,
              'errors': errors, 'warnings': warnings, 'spanLeafCount': leaf_count,
              'images': parser.images, 'embeddedImages': parser.embedded, 'files': [],
              'sourceHashes': {name: 'sha256:' + digest(ROOT / name) for name in
                  ['scripts/validate_gzh_html.py', 'scripts/wrap_preview.py', 'assets/preview-template.html']}}
    if mode == 'validate':
        return result
    if not result['valid']:
        raise ValueError('Fix all original公众号 ERROR and WARNING before preview: ' + '; '.join(errors + warnings))
    output_name = request.get('outputPath')
    if not isinstance(output_name, str) or not output_name or Path(output_name).is_absolute():
        raise ValueError('Use a relative workspace preview output path')
    output = inside(paths.workspace, paths.workspace / output_name)
    if output.suffix.lower() != '.html' or output.relative_to(paths.workspace).parts[0] == '.easel-studio':
        raise ValueError('Preview must be an HTML file outside module metadata')
    if output.exists():
        raise ValueError('Preview destination already exists; choose another filename')
    # Keep the original wrapper/template; the shared embedder first confines local images to this workspace.
    wrapper = original_script('wrap_preview')
    content = wrapper._inline_images(''.join(parser.parts), str(source.parent))
    preview = (ROOT / 'assets/preview-template.html').read_text(encoding='utf-8')
    preview = preview.replace('{{TITLE}}', html.escape(source.stem)).replace('<!--GZH_CONTENT-->', content)
    preview = preview.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="'
                              + html.escape(CSP, quote=True) + '">', 1)
    publish_text(output, preview)
    result['files'] = [{'path': str(output.relative_to(paths.workspace)), 'byteLength': output.stat().st_size,
                        'sha256': 'sha256:' + digest(output), 'mediaType': 'text/html'}]
    return result
