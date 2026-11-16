"""Real local segmentation and fresh-process receipt verification; no Agent/provider dispatch."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time

from PIL import Image, ImageChops

BRIDGE = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def call(workspace, label, request, measure=False):
    qa = workspace / 'qa'
    qa.mkdir(exist_ok=True)
    command = [sys.executable, '-B', str(BRIDGE), '--workspace', str(workspace)]
    if measure and sys.platform == 'darwin':
        command = ['/usr/bin/time', '-l', '-o', str(qa / (label + '.resources.txt')), *command]
    started = time.monotonic()
    with (qa / (label + '.json')).open('w') as out, (qa / (label + '.stderr.txt')).open('w') as err:
        child = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=out, stderr=err, text=True)
        try:
            child.communicate(json.dumps(request), timeout=660)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
            raise
    (qa / (label + '.execution.json')).write_text(json.dumps({
        'request': request, 'exitCode': child.returncode, 'seconds': time.monotonic() - started}, indent=2))
    assert child.returncode == 0, (qa / (label + '.stderr.txt')).read_text()[-1200:]
    return json.loads((qa / (label + '.json')).read_text())['value']


def verify(workspace):
    qa = workspace / 'qa'
    names = ['transparent', 'solid', 'scene', 'jpeg-fallback']
    listing = call(workspace, 'cold-list', {'operation': 'production.list'})
    assert listing['total'] == len(names)
    with Image.open(workspace / 'outputs/transparent.png') as cut:
        assert cut.size == (512, 512)
        alpha = cut.convert('RGBA').getchannel('A')
        histogram = alpha.histogram()
        assert histogram[0] > 0 and histogram[255] > 0
        assert sum(histogram[200:]) > 512 * 512 * .1
        assert sum(histogram[:55]) > 512 * 512 * .1
        white = Image.new('RGBA', cut.size, 'white')
        white.alpha_composite(cut.convert('RGBA'))
        with Image.open(workspace / 'outputs/solid.png') as solid:
            assert ImageChops.difference(white.convert('RGB'), solid.convert('RGB')).getbbox() is None
        with Image.open(workspace / 'inputs/background.png') as original_background:
            scene = original_background.convert('RGBA')
            factor = max(cut.width / scene.width, cut.height / scene.height)
            scene = scene.resize((int(scene.width * factor), int(scene.height * factor)))
            left, top = (scene.width - cut.width) // 2, (scene.height - cut.height) // 2
            scene = scene.crop((left, top, left + cut.width, top + cut.height))
            scene.alpha_composite(cut.convert('RGBA'))
        with Image.open(workspace / 'outputs/scene.png') as actual:
            assert ImageChops.difference(scene, actual.convert('RGBA')).getbbox() is None
    for name in names:
        result = json.loads((qa / (name + '.json')).read_text())['value']
        assert result['model'] == 'u2netp' and result['modelCache']['cached']
        assert result['sourceAuthority'] == 'shared/scripts/remove_bg.py'
        assert result['backend']['capability'] == 'image.remove-bg'
        assert result['backend']['sourceHashes']['shared/scripts/remove_bg.py'] == digest(
            BRIDGE.parent / 'vendor/shared/scripts/remove_bg.py')
        for path, expected in result['inputHashes'].items():
            assert digest(workspace / path) == expected
        for artifact in result['artifacts']:
            path = workspace / artifact['path']
            assert path.stat().st_size == artifact['bytes']
            assert 'sha256:' + digest(path) == artifact['sha256']
        record = call(workspace, 'cold-' + name, {'operation': 'production.get',
                      'id': Path(result['recordPath']).stem})['record']
        assert record['value'] == result and record['operation'] == 'image.remove-bg'
    fallback = json.loads((qa / 'jpeg-fallback.json').read_text())['value']
    assert fallback['outputInfo']['backgroundMode'] == 'automatic-white'
    assert fallback['outputInfo']['alphaExtrema'] == [255, 255]
    assert 'jpg' in fallback['diagnostics']
    (qa / 'verified.json').write_text(json.dumps({'status': 'passed', 'records': len(names),
        'sourceUnchanged': True, 'semanticMaskNonEmpty': True, 'compositionMatchesMask': True,
        'coldReadUsesNewProcesses': True, 'model': 'u2netp'}, indent=2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--workspace', required=True, type=Path)
    parser.add_argument('--verify-only', action='store_true')
    args = parser.parse_args()
    workspace = args.workspace.resolve(strict=True)
    if not args.verify_only:
        assert (workspace / 'preflight-before.json').is_file(), 'Record host assessment before model download'
        check = call(workspace, 'check-before', {'operation': 'image.remove-bg', 'mode': 'check',
                                              'model': 'u2netp'}, True)
        assert check['runtimeReady'] and not check['artifacts'] and 'recordPath' not in check
        assert call(workspace, 'list-before', {'operation': 'production.list'})['total'] == 0
        variants = [('transparent', '.png', {'kind': 'transparent'}),
                    ('solid', '.png', {'kind': 'color', 'color': '0xffffff'}),
                    ('scene', '.png', {'kind': 'image', 'imagePath': 'inputs/background.png'}),
                    ('jpeg-fallback', '.jpg', {'kind': 'transparent'})]
        for name, suffix, background in variants:
            call(workspace, name, {'operation': 'image.remove-bg', 'mode': 'remove', 'model': 'u2netp',
                 'inputPath': 'inputs/astronaut.png', 'outputPath': 'outputs/' + name + suffix,
                 'background': background, 'topic': '真实照片主体分割 · ' + name}, True)
    verify(workspace)
    print('Real remove-bg and independent receipt reads passed: ' + str(workspace))


if __name__ == '__main__':
    main()
