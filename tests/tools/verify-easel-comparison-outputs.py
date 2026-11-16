"""Compare actual native comparison cards to original pixels and density audit."""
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
    assert len(results) == 5
    analyze = runpy.run_path(str(MODULES / 'vendor/skills/card-design/scripts/card_audit.py'))['analyze']
    sizes = [('weibo', 1080), ('xiaohongshu', 1440), ('wechat', 1920), ('auto', 2160)]
    proof = []
    sheet = Image.new('RGB', (1280, 1300), 'white')
    draw = ImageDraw.Draw(sheet)
    for index, (size, height) in enumerate(sizes):
        value = results[index]['value']
        assert value['status'] == 'passed' and value['size'] == size
        original = output / (size + '.png')
        command = [os.environ.get('ORCA_MEDIA_PYTHON', sys.executable), str(MODULES / 'vendor/shared/scripts/render_card.py'), '--html', str(workspace / value['inputPath']), '--width', '1080', '--height', str(1440 if size == 'auto' else height), '--full-page', '--out', str(original)]
        subprocess.run(command, check=True, capture_output=True, timeout=60)
        artifacts = [a for a in value['artifacts'] if a['mediaType'] == 'image/png']
        assert len(artifacts) == 1
        png = workspace / artifacts[0]['path']
        with Image.open(png) as actual, Image.open(original) as expected:
            assert actual.size == (2160, height * 2)
            assert actual.convert('RGBA').tobytes() == expected.convert('RGBA').tobytes()
            thumb = actual.convert('RGB')
            thumb.thumbnail((600, 600))
            x, y = index % 2 * 640, index // 2 * 650
            draw.text((x + 20, y + 12), size, fill='black')
            sheet.paste(thumb, (x + (640 - thumb.width) // 2, y + 40))
        original_audit = json.loads(json.dumps(analyze(str(png))))
        assert {k: v for k, v in value['audits'][0].items() if k != 'file'} == {k: v for k, v in original_audit.items() if k != 'file'}
        proof.append({'size': size, 'width': 2160, 'height': height * 2, 'originalPixelsMatch': True, 'originalAuditMatches': True})
    assert results[4]['value']['status'] == 'rejected' and results[4]['value']['artifacts'] == []
    assert not (workspace / 'outputs/对比验收/sparse').exists()
    sheet.save(output / 'native-comparisons.png')
    result = {'status': 'passed', 'originalPixelMatches': 4, 'originalAuditMatches': 4, 'rejectedHasNoPublication': True, 'observations': proof}
    (output / 'verification.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps({'status': 'passed', 'originalPixelMatches': 4, 'originalAuditMatches': 4}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('workspace', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.workspace.resolve(), args.output.resolve())
