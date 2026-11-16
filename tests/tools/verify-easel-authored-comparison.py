"""Verify actual authored data, profile policy, original pixels and visible browser layout."""
import argparse
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

from PIL import Image

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
ALLOWED = {'rgb(250, 250, 248)', 'rgb(10, 10, 10)', 'rgb(115, 115, 115)', 'rgb(216, 216, 212)', 'rgb(0, 47, 167)', 'rgb(240, 240, 238)', 'rgb(212, 212, 210)', 'rgb(255, 255, 255)'}


def compact(text):
    return ''.join(text.split())


def verify(workspace, output):
    output.mkdir(parents=True, exist_ok=True)
    data = json.loads((workspace / 'comparison-source.json').read_text())
    value = json.loads((workspace / 'module-result.json').read_text())['exports'][-1]['value']
    assert value['status'] == 'passed' and value['size'] == 'weibo' and value['style'] == 'swiss'
    html = workspace / value['inputPath']
    python = os.environ.get('ORCA_MEDIA_PYTHON', sys.executable)
    metadata = output / 'visible-style.json'
    inspect = [python, str(Path(__file__).with_name('inspect-easel-card-html.py')), str(metadata), '--workspace', str(workspace), '--html', str(html), '--width', '1080', '--height', '1080', '--full-page', '--out', str(output / 'inspected.png')]
    subprocess.run(inspect, check=True, capture_output=True, timeout=60)
    report = json.loads(metadata.read_text())
    assert len(report['tables']) == 1, 'One visible comparison table required'
    table = report['tables'][0]
    assert len(table) == 8 and len(table[0]) == 5
    headers = [compact(s) for s in table[0][1:]]
    expected = [compact(s) for s in data['items']]
    assert set(headers) == set(expected) and len(set(headers)) == 4
    positions = [expected.index(s) for s in headers]
    actual = {compact(row[0]): [compact(s) for s in row[1:]] for row in table[1:]}
    assert len(actual) == 7
    for dimension in data['dimensions']:
        assert actual[compact(dimension['name'])] == [compact(dimension['values'][i]) for i in positions]
    assert '轻行选物实验室' in report['visibleText']
    assert '用户提供' in report['visibleText'] and '虚构' in report['visibleText']
    assert report['width'] == 1080 and report['height'] == 1080
    assert report['headings'] and 100 <= int(report['headings'][0]['weight']) <= 300
    assert 'Noto Sans CJK SC' in report['headings'][0]['family']
    assert report['headings'][0]['alignment'] in {'left', 'start'}
    assert 12 in report['grids'], 'Actual twelve-column grid required'
    assert set(report['palette']).issubset(ALLOWED), 'Visible palette differs from original Swiss policy'
    assert 'rgb(0, 47, 167)' in report['palette']
    for name in ['rounded', 'shadows', 'gradients', 'overflow']:
        assert report[name] == [], f'Unexpected visible {name}: {report[name]}'
    original = output / 'original.png'
    subprocess.run([python, str(MODULES / 'vendor/shared/scripts/render_card.py'), '--html', str(html), '--width', '1080', '--height', '1080', '--full-page', '--out', str(original)], check=True, capture_output=True, timeout=60)
    pngs = [a for a in value['artifacts'] if a['mediaType'] == 'image/png']
    assert len(pngs) == 1
    png = workspace / pngs[0]['path']
    with Image.open(png) as image, Image.open(original) as expected_image, Image.open(output / 'inspected.png') as inspected:
        assert image.size == (2160, 2160)
        pixels = image.convert('RGBA').tobytes()
        assert pixels == expected_image.convert('RGBA').tobytes() == inspected.convert('RGBA').tobytes()
        assert image.convert('RGB').getpixel((0, 0)) == (250, 250, 248)
    analyze = runpy.run_path(str(MODULES / 'vendor/skills/card-design/scripts/card_audit.py'))['analyze']
    original_audit = json.loads(json.dumps(analyze(str(png))))
    assert {k: v for k, v in value['audits'][0].items() if k != 'file'} == {k: v for k, v in original_audit.items() if k != 'file'}
    proof = {'status': 'passed', 'authoredProducts': 4, 'authoredDimensions': 7, 'providedValuesVerified': 28, 'profileBrandVisible': True, 'profilePlatform': 'weibo', 'originalSwissComputedPolicy': True, 'originalPixelsMatch': True, 'originalAuditMatches': True, 'sourceHtml': value['inputPath']}
    (output / 'verification.json').write_text(json.dumps(proof, ensure_ascii=False, indent=2))
    print(json.dumps(proof, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('workspace', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.workspace.resolve(), args.output.resolve())
