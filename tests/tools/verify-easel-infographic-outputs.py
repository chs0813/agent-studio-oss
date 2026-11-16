"""Actual SVG button download and GIF frame fidelity using the producer runtime."""
import argparse
import hashlib
import json
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--workspace', required=True)
parser.add_argument('--evidence-dir', required=True)
args = parser.parse_args()
workspace = Path(args.workspace).resolve()
evidence = Path(args.evidence_dir).resolve()
evidence.mkdir(parents=True, exist_ok=True)
outputs = workspace / 'outputs/信息图验收'
document = outputs / 'infographic.html'
digest = hashlib.sha256(document.read_bytes()).hexdigest()
requests = []
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    try:
        page = browser.new_page(viewport={'width':1200, 'height':800}, accept_downloads=True)
        page.on('request', lambda request: requests.append(request.url) if request.url.startswith('https://') else None)
        page.goto(document.as_uri(), wait_until='networkidle', timeout=30000)
        page.wait_for_function("document.documentElement.dataset.infographicState === 'rendered'")
        labels = page.locator('#container').text_content()
        for label in ['内容生产流程','调研','明确受众','创作','完整内容','复盘','实际数据']:
            assert label in labels, label
        with page.expect_download() as download:
            page.get_by_role('button', name='导出 SVG').click()
        download.value.save_as(evidence / 'downloaded-infographic.svg')
        svg = (evidence / 'downloaded-infographic.svg').read_text()
        assert '<svg' in svg and all(label in svg for label in ['内容生产流程','调研','创作','复盘'])
        page.screenshot(path=str(evidence / 'static-infographic.png'))
    finally:
        browser.close()
assert hashlib.sha256(document.read_bytes()).hexdigest() == digest
animations = []
for path in sorted(outputs.glob('*.gif')):
    with Image.open(path) as image:
        assert image.width == 900 and image.n_frames >= 2
        frames = []
        for index in [0, image.n_frames // 2, image.n_frames - 1]:
            image.seek(index)
            frames.append(image.convert('RGB'))
        assert frames[0].tobytes() != frames[-1].tobytes(), path
        sheet = Image.new('RGB', (image.width * 3, image.height), 'white')
        for i, frame in enumerate(frames):
            sheet.paste(frame, (i * image.width, 0))
        sheet.save(evidence / (path.stem + '-frames.png'))
        total_duration = 0
        for index in range(image.n_frames):
            image.seek(index)
            total_duration += image.info.get('duration', 0)
        animations.append({'file':path.name,'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),
            'width':image.width,'height':image.height,'frames':image.n_frames,'durationMs':total_duration,'loop':image.info['loop'],'firstLastDiffer':True})
assert len(animations) == 5, animations
(evidence / 'infographic-browser-receipt.json').write_text(json.dumps({'status':'passed','htmlSha256':digest,
    'actualSvgDownload':True,'chineseLabelsVerified':True,'htmlUnchanged':True,'publicRequests':requests,'animations':animations},ensure_ascii=False,indent=2)+'\n')
print(json.dumps({'status':'passed','actualSvgDownload':True,'animations':len(animations)}))
