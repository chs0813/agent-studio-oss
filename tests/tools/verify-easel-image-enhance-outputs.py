"""Compare actual native enhancement exports against the unchanged original."""
import argparse
import contextlib
import hashlib
import io
import json
from pathlib import Path
import runpy
import tempfile
from types import SimpleNamespace

from PIL import Image

MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'


def verify(workspace, output):
    output.mkdir(parents=True, exist_ok=True)
    original = runpy.run_path(str(MODULES / 'vendor/shared/scripts/img_enhance.py'))
    requests = json.loads((workspace / 'enhance-input.json').read_text())['requests']
    results = json.loads((workspace / 'module-result.json').read_text())['exports']
    assert len(results) == len(requests) == 5
    observations = []
    previews = []
    with Image.open(workspace / 'input.png') as source:
        previews.append(('原图', source.convert('RGB').copy()))
    with tempfile.TemporaryDirectory() as folder:
        for index, (request, result) in enumerate(zip(requests, results)):
            actual_path = workspace / result['path']
            reference_path = Path(folder) / actual_path.name
            fields = {name: request.get(name) for name in ['sharpen', 'contrast', 'saturation']}
            fields.update({name: request.get(name, False) for name in ['auto', 'autocontrast', 'denoise']})
            fields.update(input=str(workspace / 'input.png'), output=str(reference_path), scale=request.get('scale', 2))
            with contextlib.redirect_stdout(io.StringIO()):
                assert original['cmd_enhance'](SimpleNamespace(**fields)) == 0
            with Image.open(actual_path) as actual, Image.open(reference_path) as expected:
                assert actual.size == expected.size == (result['width'], result['height'])
                assert actual.convert('RGB').tobytes() == expected.convert('RGB').tobytes()
                previews.append((actual_path.stem, actual.convert('RGB').copy()))
                observations.append({'path': result['path'], 'size': list(actual.size),
                                     'decodedPixelsMatchOriginal': True,
                                     'sha256': hashlib.sha256(actual_path.read_bytes()).hexdigest(),
                                     'denoiseApplied': result['enhancement']['denoiseApplied']})
    # A compact source/export sheet for visual inspection; labels stay in the JSON.
    sheet = Image.new('RGB', (960, 640), '#f6f7f9')
    for index, (_, image) in enumerate(previews):
        image.thumbnail((300, 300))
        x, y = (index % 3) * 320, (index // 3) * 320
        sheet.paste(image, (x + (320 - image.width) // 2, y + (320 - image.height) // 2))
    sheet.save(output / 'source-and-exports.png')
    report = {'status': 'passed', 'exports': observations, 'sheetOrder': [name for name, _ in previews]}
    (output / 'pixel-verification.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps({'status': 'passed', 'originalPixelMatches': len(observations)}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('workspace', type=Path)
    parser.add_argument('output', type=Path)
    arguments = parser.parse_args()
    verify(arguments.workspace.resolve(), arguments.output.resolve())
