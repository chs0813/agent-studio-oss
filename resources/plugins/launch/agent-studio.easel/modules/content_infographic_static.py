"""Original AntV reference template with safe DSL data and working SVG export."""
import base64
import hashlib
import html
import json
from pathlib import Path

REFERENCE = Path(__file__).with_name('vendor') / 'skills/infographic/references/antv-templates.md'


def build_html(syntax, title, width, height):
    if not syntax.strip().startswith('infographic ') or '\n' not in syntax.strip():
        raise ValueError('Use the original AntV infographic DSL with a template and data block')
    template = REFERENCE.read_text().split('```html\n', 1)[1].split('\n```', 1)[0]
    syntax_json = json.dumps(syntax, ensure_ascii=False).replace('<', '\\u003c').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
    template = template.replace('{标题}', html.escape(title)).replace('`{syntax}`', 'syntax')
    template = template.replace('<script>\n', '<script>\n  const syntax = ' + syntax_json + ';\n', 1)
    events = """
  const button = document.getElementById('export-svg');
  infographic.on('rendered', () => { document.documentElement.dataset.infographicState = 'rendered'; button.disabled = false; });
  infographic.on('error', (error) => { document.documentElement.dataset.infographicState = 'error'; document.getElementById('status').textContent = String(error); });
  button.addEventListener('click', async () => {
    try {
      const link = document.createElement('a');
      link.href = await infographic.toDataURL({ type: 'svg', embedResources: true });
      link.download = 'infographic.svg'; link.click();
    } catch (error) { document.getElementById('status').textContent = String(error); }
  });
"""
    template = template.replace('  document.fonts?', events + '  document.fonts?', 1)
    template = template.replace('<body>', '<body><button id="export-svg" disabled>导出 SVG</button><span id="status" role="status"></span>', 1)
    inline = template.split('<script>')[1].split('</script>')[0]
    integrity = base64.b64encode(hashlib.sha256(inline.encode()).digest()).decode()
    csp = "default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-" + integrity + "' https://unpkg.com; style-src 'unsafe-inline' https:; connect-src https:; img-src data: blob: https:; font-src data: https:;"
    style = '<style>html,body{margin:0;width:100%;height:100%;min-height:' + str(height) + 'px}#export-svg{position:fixed;top:12px;right:12px;z-index:2}#status{position:fixed;bottom:8px;left:8px}</style>'
    return template.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + html.escape(csp, quote=True) + '">' + style, 1)


def render_svg(document, output, width, height):
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                page = browser.new_page(viewport={'width': width, 'height': height})
                page.goto(document.as_uri(), wait_until='networkidle', timeout=30000)
                page.wait_for_function("['rendered','error'].includes(document.documentElement.dataset.infographicState)", timeout=30000)
                if page.locator('html').get_attribute('data-infographic-state') != 'rendered':
                    raise ValueError('AntV rejected the infographic DSL: ' + page.locator('#status').inner_text())
                url = page.evaluate("infographic.toDataURL({type:'svg',embedResources:true})")
                from urllib.parse import unquote
                header, content = url.split(',', 1)
                svg = base64.b64decode(content) if ';base64' in header else unquote(content).encode('utf-8')
                if b'<svg' not in svg:
                    raise ValueError('AntV did not return an SVG')
                output.write_bytes(svg)
            finally:
                browser.close()
    except ImportError as error:
        raise ValueError('SVG rendering requires the configured Python playwright and existing Chromium; no export was published') from error
    except Exception as error:
        raise ValueError('SVG rendering failed (existing Chromium/AntV CDN/valid DSL required); no export was published: ' + str(error)[:700]) from error
