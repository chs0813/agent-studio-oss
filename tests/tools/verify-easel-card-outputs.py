"""Verify actual native cards against the original renderer and audit, then render a sheet."""
import argparse
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

from PIL import Image, ImageDraw

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'


def verify(workspace, output):
    output.mkdir(parents=True, exist_ok=True)
    results = json.loads((workspace / 'module-result.json').read_text())['exports']
    assert len(results) == 6
    analyze = runpy.run_path(str(MODULES / 'vendor/skills/card-design/scripts/card_audit.py'))['analyze']
    observations, previews = [], []
    for index, variant in [(0, 'quote'), (1, 'xiaohongshu'), (4, 'poster')]:
        value = results[index]['value']
        width, height = {'quote': (1600, 900), 'xiaohongshu': (1080, 1440), 'poster': (1080, 1920)}[variant]
        folder = output / variant
        folder.mkdir(exist_ok=True)
        command = [os.environ.get('ORCA_MEDIA_PYTHON', sys.executable), str(MODULES / 'vendor/shared/scripts/render_card.py'), '--html', str(workspace / value['inputPath']), '--width', str(width), '--height', str(height)]
        command += ['--full-page', '--out', str(folder / (variant + '.png'))] if variant != 'xiaohongshu' else ['--all', '.card', '--out-dir', str(folder), '--prefix', 'card']
        response = subprocess.run(command, text=True, capture_output=True, timeout=60)
        assert response.returncode == 0, response.stderr
        for artifact, report in zip([a for a in value['artifacts'] if a['mediaType'] == 'image/png'], value['audits']):
            path = workspace / artifact['path']
            with Image.open(path) as actual, Image.open(folder / path.name) as original:
                assert actual.size == original.size == (width * 2, height * 2)
                assert actual.convert('RGBA').tobytes() == original.convert('RGBA').tobytes()
                thumb = actual.convert('RGB')
                thumb.thumbnail((640, 600))
                previews.append((path.name, thumb.copy()))
            original_audit = json.loads(json.dumps(analyze(str(path))))
            assert {k: v for k, v in report.items() if k != 'file'} == {k: v for k, v in original_audit.items() if k != 'file'}
            observations.append({'path': artifact['path'], 'width': width * 2, 'height': height * 2, 'originalPixelsMatch': True, 'originalAuditMatches': True})
    assert len(observations) == 5
    assert results[3]['value']['status'] == 'rejected' and results[3]['value']['artifacts'] == []
    assert not (workspace / 'outputs/卡片验收/rejected').exists()
    assert results[5]['value']['status'] == 'rejected' and results[5]['value']['artifacts'] == []
    assert not (workspace / 'outputs/海报验收/rejected').exists()
    sheet = Image.new('RGB', (1280, 1950), 'white')
    draw = ImageDraw.Draw(sheet)
    for index, (name, preview) in enumerate(previews):
        x, y = index % 2 * 640, index // 2 * 650
        draw.text((x + 16, y + 12), name, fill='black')
        sheet.paste(preview, (x + (640 - preview.width) // 2, y + 40))
    sheet.save(output / 'native-cards.png')
    proof = {'status': 'passed', 'originalPixelMatches': 5, 'originalAuditMatches': 5, 'rejectedHasNoPublication': True, 'observations': observations}
    (output / 'verification.json').write_text(json.dumps(proof, ensure_ascii=False, indent=2))
    print(json.dumps({'status': 'passed', 'originalPixelMatches': 5, 'originalAuditMatches': 5}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('workspace', type=Path)
    parser.add_argument('output', type=Path)
    arguments = parser.parse_args()
    verify(arguments.workspace.resolve(), arguments.output.resolve())
