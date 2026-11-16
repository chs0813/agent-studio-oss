"""Inspect actual offline report pages and original DPR2 long PNG."""
import argparse
import asyncio
import base64
import hashlib
import io
import json
from pathlib import Path

from PIL import Image
from playwright.async_api import async_playwright


async def verify(workspace, output):
    output.mkdir(parents=True, exist_ok=True)
    observations = []
    async with async_playwright() as api:
        browser = await api.chromium.launch(headless=True)
        page = await browser.new_page(viewport={'width': 1080, 'height': 1440}, device_scale_factor=2)
        requests = []
        page.on('request', lambda request: requests.append(request.url))
        for extension in ['csv', 'json', 'xlsx']:
            path = workspace / 'outputs/数据报告验收' / (extension + '.html')
            await page.goto(path.as_uri(), wait_until='load')
            await page.evaluate('document.fonts.ready')
            assert await page.locator('h1').inner_text() == '真实销售报告'
            assert await page.locator('.kpi-val').all_text_contents() == ['60', '600']
            assert await page.locator('tbody tr').count() == 3
            assert await page.locator('tbody tr').nth(2).locator('td').all_text_contents() == ['2026-10-03', '30', '300', '华东']
            assert await page.locator('li').all_text_contents() == ['销量合计60', '金额合计600', '华东销量40']
            charts = await page.locator('.chart img').evaluate_all('(images) => images.map(image => ({source: image.src, width: image.naturalWidth, height: image.naturalHeight, complete: image.complete}))')
            assert len(charts) == 3
            for index, chart in enumerate(charts):
                assert chart['complete'] and chart['width'] > 0 and chart['height'] > 0
                assert chart['source'].startswith('data:image/png;base64,')
                body = base64.b64decode(chart['source'].split(',', 1)[1])
                (output / f'{extension}-chart-{index + 1}.png').write_bytes(body)
                chart.pop('source')
                chart['sha256'] = hashlib.sha256(body).hexdigest()
            await page.screenshot(path=str(output / (extension + '-offline.png')), full_page=True)
            observations.append({'format': extension, 'charts': charts, 'rows': 3, 'kpis': [60, 600]})
        assert not any(url.startswith(('http:', 'https:')) for url in requests)
        await browser.close()
    image_path = workspace / 'outputs/数据报告验收/csv.png'
    body = image_path.read_bytes()
    with Image.open(io.BytesIO(body)) as image:
        assert image.width == 2160 and image.height > 1440
        image.thumbnail((1080, 3000))
        image.save(output / 'long-png-preview.png')
    result = {'status': 'passed', 'externalNetworkRequests': 0, 'pages': observations,
              'longPngSha256': hashlib.sha256(body).hexdigest(), 'originalPngSize': list(Image.open(io.BytesIO(body)).size)}
    (output / 'visual-verification.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps({'status': 'passed', 'pages': len(observations), 'externalNetworkRequests': 0, 'pngSize': result['originalPngSize']}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('workspace', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    asyncio.run(verify(args.workspace.resolve(), args.output.resolve()))
