"""Inspect the exported acceptance outline using its configured Python/Chromium."""
import argparse
import hashlib
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def verify(source, evidence):
    evidence.mkdir(parents=True, exist_ok=True)
    before = source.read_bytes()
    requests = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            page = browser.new_page(viewport={'width': 1600, 'height': 1000})
            page.on('request', lambda request: requests.append(request.url))
            page.goto(source.as_uri(), wait_until='networkidle', timeout=30000)
            svg = page.locator('svg.markmap')
            nodes = svg.locator('g.markmap-node')
            expect(nodes).to_have_count(10, timeout=20000)
            text = svg.text_content()
            labels = ['内容策略', '选题', '热点', '痛点', '形式', '图文', '视频', '渠道', '小红书', '抖音']
            assert all(label in text for label in labels), 'Original outline labels missing'
            page.evaluate('document.fonts.ready')
            page.wait_for_timeout(1200)  # Same layout settling interval as original renderer.
            page.screenshot(path=str(evidence / 'mindmap-interactive-expanded.png'))
            view = svg.locator(':scope > g').first
            transform = view.get_attribute('transform')
            assert transform, 'Markmap zoom view missing'
            svg.hover()
            page.mouse.wheel(0, -100)
            expect(view).not_to_have_attribute('transform', transform)
            zoomed = view.get_attribute('transform')
            branch = nodes.filter(has_text='选题').locator('circle')
            branch.click()
            expect(nodes).to_have_count(8)
            page.wait_for_timeout(1200)
            page.screenshot(path=str(evidence / 'mindmap-interactive-collapsed.png'))
            branch.click()
            expect(nodes).to_have_count(10)
            page.wait_for_timeout(1200)
            page.screenshot(path=str(evidence / 'mindmap-interactive-reopened.png'))
        finally:
            browser.close()
    assert source.read_bytes() == before, 'Browser verification changed exported HTML'
    result = {'status': 'passed', 'sourceSha256': hashlib.sha256(before).hexdigest(),
              'labels': labels, 'expandedNodes': 10, 'collapsedNodes': 8, 'reopenedNodes': 10,
              'zoomBefore': transform, 'zoomAfter': zoomed, 'requests': requests,
              'chromium': 'Existing configured execution-host Python Playwright; headless',
              'exportUnchanged': True}
    (evidence / 'mindmap-browser-receipt.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'status': result['status'], 'nodes': result['expandedNodes'],
                      'collapsedNodes': result['collapsedNodes'], 'zoomChanged': transform != zoomed}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--html', required=True)
    parser.add_argument('--evidence-dir', required=True)
    args = parser.parse_args()
    verify(Path(args.html).resolve(), Path(args.evidence_dir).resolve())
